import {
  AuditFinding,
  DismissedAlertRecord,
  FinalRevisionRecord,
  IntegrityCertificateStatus,
  LegislativeNode,
  QualityReport,
  ReferenceAdjustmentRecord,
  TurnSnapshot,
  VerbatimCertificate,
} from '../ast/types';
import { findNodeByIdOrKey } from '../ast/parser';
import { serializeAst } from '../ast/serializer';
import { auditGlobalTokenProvenance, sha256Hex } from '../verbatim/provenance';
import { findVerbatimSpan } from '../verbatim/verbatimLock';
import { runStructuralAudit } from './structuralRules';
import { runDraftingAudit } from './draftingRules';
import { buildFindingKey } from './finalReviewEngine';

/**
 * Executa a Auditoria Completa em 3 Camadas (100% determinística) conforme a LC nº 95/1998:
 * 1) Conformidade Estrutural Obrigatória (Arts. 3º–10º e 12º)
 * 2) Alertas Formais e de Remissão (Art. 11, incluindo remissões deslocadas por renumeração)
 * 3) Certificado de Integridade Verbatim com cadeia de 3 hashes SHA-256
 *    (Inicial -> Consolidado Verbatim Pós-Turnos -> Texto Final)
 */
export async function generateQualityReport(params: {
  initialText: string;
  finalAst: LegislativeNode[];
  turns: TurnSnapshot[];
  allowedRenumberedLabels?: string[];
  postTurnsAst?: LegislativeNode[];
  finalRevisions?: FinalRevisionRecord[];
  dismissedAlerts?: DismissedAlertRecord[];
}): Promise<QualityReport> {
  const {
    initialText,
    finalAst,
    turns,
    allowedRenumberedLabels = [],
    postTurnsAst,
    finalRevisions = [],
    dismissedAlerts = [],
  } = params;

  const resolvedPostTurnsAst =
    postTurnsAst ??
    (finalRevisions.length > 0
      ? finalRevisions[0].astBefore
      : turns.length > 0
        ? turns[turns.length - 1].astAfter
        : finalAst);

  const postTurnsText = serializeAst(resolvedPostTurnsAst);
  const finalText = serializeAst(finalAst);

  const structuralFindings = runStructuralAudit(finalAst);
  const draftingFindings = runDraftingAudit(finalAst);

  const appliedTurns = turns.filter((t) => t.status === 'applied');
  const prejudicadas = turns.filter((t) => t.status === 'prejudicada');
  const skipped = turns.filter((t) => t.status === 'skipped');
  const appliedTurnsTexts = appliedTurns.map((t) => t.amendmentRawText);

  // Coleta automática de rótulos renumerados e ajustes de remissão aprovados nos turnos
  const allReferenceAdjustments: ReferenceAdjustmentRecord[] = [];
  const turnTechnicalTokens: string[] = [...allowedRenumberedLabels];

  for (const turn of appliedTurns) {
    for (const d of turn.diffs) {
      if (d.action === 'renumbered' && d.nodeLabel) {
        turnTechnicalTokens.push(d.nodeLabel);
      }
    }
    for (const adj of turn.referenceAdjustments ?? []) {
      allReferenceAdjustments.push(adj);
      turnTechnicalTokens.push(adj.toText);
    }
  }

  // Detecta remissões deslocadas por renumeração que ainda NÃO foram ajustadas pelo operador
  const adjustedSet = new Set(
    allReferenceAdjustments.map((a) => `${a.sourceNodeId}|${a.fromText.toLowerCase()}`)
  );
  const displacedRefFindings: AuditFinding[] = [];
  const reportedDisplaced = new Set<string>();

  for (const turn of appliedTurns) {
    for (const ref of turn.affectedReferences) {
      if (ref.reason !== 'renumbered' || !ref.matchedText) continue;
      const key = `${ref.sourceNodeId}|${ref.matchedText.toLowerCase()}`;
      if (adjustedSet.has(key) || reportedDisplaced.has(key)) continue;

      const nodeInFinal = findNodeByIdOrKey(finalAst, ref.sourceNodeId);
      if (!nodeInFinal) continue;
      if (!findVerbatimSpan(nodeInFinal.text, ref.matchedText)) continue;

      reportedDisplaced.add(key);
      displacedRefFindings.push({
        ruleId: 'LC95-ART11-REMISSAO-DESLOCADA',
        layer: 'drafting_art11',
        severity: 'warning',
        lc95Reference: 'LC 95/1998, art. 11, II, "g"',
        nodeId: nodeInFinal.id,
        nodeLabel: nodeInFinal.label || ref.sourceLabel,
        message: `Remissão potencialmente deslocada pela renumeração no Turno ${turn.turnNumber}: em ${nodeInFinal.label || ref.sourceLabel}, o trecho "${ref.matchedText}" citava o antigo ${ref.oldTargetLabel ?? ref.referencedKey} (renumerado para ${ref.newTargetLabel ?? 'novo número'}).`,
        recommendation: ref.suggestedText
          ? `Verifique se a remissão refere-se a esta proposição; em caso positivo, ajuste "${ref.matchedText}" para "${ref.suggestedText}" (ou confirme se refere-se a diploma externo).`
          : 'Verifique se a remissão deve ser atualizada em redação final.',
        extra: {
          fromText: ref.matchedText,
          toText: ref.suggestedText,
          oldTargetLabel: ref.oldTargetLabel,
          newTargetLabel: ref.newTargetLabel,
          turnNumber: turn.turnNumber,
        },
      });
    }
  }

  // Camada 3: Verificação separada da Base Pós-Turnos e do Texto Final (3 hashes)
  const postTurnsProvenance = auditGlobalTokenProvenance(
    postTurnsText,
    initialText,
    appliedTurnsTexts,
    turnTechnicalTokens
  );
  const postTurnsPassed = postTurnsProvenance.externalWordsCount === 0;

  const mechanicalRevisions = finalRevisions.filter((r) => r.kind === 'mechanical_lc95');
  const manualRevisions = finalRevisions.filter((r) => r.kind === 'manual_content');

  const technicalTokensWithMechanical = [
    ...turnTechnicalTokens,
    ...mechanicalRevisions.flatMap((r) => [...r.introducedTokens, r.afterText]),
  ];

  const manualAuditTokens = manualRevisions.flatMap((r) => r.introducedTokens);

  const manualDiffProvenance = auditGlobalTokenProvenance(
    finalText,
    initialText,
    appliedTurnsTexts,
    technicalTokensWithMechanical
  );
  const manualExternalTokens =
    manualRevisions.length > 0 ? manualDiffProvenance.externalTokens : [];

  const finalUnexplainedProvenance = auditGlobalTokenProvenance(
    finalText,
    initialText,
    appliedTurnsTexts,
    [...technicalTokensWithMechanical, ...manualAuditTokens]
  );

  const [initialTextHash, postTurnsTextHash, finalTextHash, amendmentHashes] = await Promise.all([
    sha256Hex(initialText),
    sha256Hex(postTurnsText),
    sha256Hex(finalText),
    Promise.all(
      turns.map(async (t) => ({
        amendmentId: t.amendmentId,
        label: t.amendmentLabel,
        sha256: await sha256Hex(t.amendmentRawText),
        status: t.status,
      }))
    ),
  ]);

  const unexplainedCount = finalUnexplainedProvenance.externalWordsCount;
  const passed = postTurnsPassed && unexplainedCount === 0;

  let status: IntegrityCertificateStatus;
  if (!passed) {
    status = 'violation';
  } else if (manualRevisions.length > 0) {
    status = 'manual_final_revision';
  } else if (mechanicalRevisions.length > 0 || allReferenceAdjustments.length > 0) {
    status = 'verbatim_with_mechanical_fixes';
  } else {
    status = 'strict_verbatim';
  }

  const certificate: VerbatimCertificate = {
    status,
    passed,
    externalWordsCount: unexplainedCount,
    externalTokens: finalUnexplainedProvenance.externalTokens,
    totalWordsFinal: finalUnexplainedProvenance.totalWordsFinal,
    initialTextHash,
    postTurnsTextHash,
    postTurnsPassed,
    postTurnsExternalWordsCount: postTurnsProvenance.externalWordsCount,
    finalTextHash,
    amendmentHashes,
    referenceAdjustments: allReferenceAdjustments,
    mechanicalRevisions,
    manualRevisions,
    manualExternalTokens,
    turnsApplied: appliedTurns.length,
    turnsPrejudicadas: prejudicadas.length,
    turnsSkipped: skipped.length,
    generatedAt: new Date().toISOString(),
  };

  let verbatimFinding: AuditFinding;
  if (!passed) {
    const failedTokens = !postTurnsPassed
      ? postTurnsProvenance.externalTokens
      : finalUnexplainedProvenance.externalTokens;
    const failedCount = !postTurnsPassed
      ? postTurnsProvenance.externalWordsCount
      : unexplainedCount;
    verbatimFinding = {
      ruleId: 'VERBATIM-VIOLACAO-EXTERNO',
      layer: 'verbatim_integrity',
      severity: 'error',
      lc95Reference: 'Integridade Verbatim',
      message: `VIOLAÇÃO VERBATIM: detectados ${failedCount} termo(s) não rastreados às fontes ou revisões auditadas (${failedTokens.slice(0, 10).join(', ')}).`,
    };
  } else if (status === 'manual_final_revision') {
    verbatimFinding = {
      ruleId: 'VERBATIM-REVISAO-MANUAL-AUDITADA',
      layer: 'verbatim_integrity',
      severity: 'ok',
      lc95Reference: 'Integridade Verbatim & Redação Final',
      message: `Base pós-turnos 100% Verbatim (0 palavras externas) + ${manualRevisions.length} edição(ões) manual(is) de Redação Final auditada(s) (${manualExternalTokens.length} termo(s) novo(s) rastreado(s)).`,
    };
  } else if (status === 'verbatim_with_mechanical_fixes') {
    const mechCount = mechanicalRevisions.length + allReferenceAdjustments.length;
    verbatimFinding = {
      ruleId: 'VERBATIM-ZERO-EXTERNO',
      layer: 'verbatim_integrity',
      severity: 'ok',
      lc95Reference: 'Integridade Verbatim',
      message: `Certificado Verbatim aprovado: 0 palavras externas entre os ${certificate.totalWordsFinal} termos do texto final (com ${mechCount} ajuste(s) formal(is) de técnica legislativa LC 95/98 aprovado(s)).`,
    };
  } else {
    verbatimFinding = {
      ruleId: 'VERBATIM-ZERO-EXTERNO',
      layer: 'verbatim_integrity',
      severity: 'ok',
      lc95Reference: 'Integridade Verbatim',
      message: `Certificado Verbatim Estrito aprovado: 0 palavras externas entre os ${certificate.totalWordsFinal} termos do texto final.`,
    };
  }

  const dismissedSet = new Set(dismissedAlerts.map((d) => d.findingKey));
  const rawFindings = [
    verbatimFinding,
    ...structuralFindings,
    ...draftingFindings,
    ...displacedRefFindings,
  ].map((f) => ({
    ...f,
    findingKey: f.findingKey ?? buildFindingKey(f),
  }));

  const findings = rawFindings.filter(
    (f) => f.severity === 'ok' || !dismissedSet.has(f.findingKey!)
  );

  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;
  const passedChecks = findings.filter((f) => f.severity === 'ok').length;

  // Cálculo determinístico da nota (0..100)
  let score = 100 - errors * 12 - warnings * 4;
  if (!certificate.passed) {
    score = 0; // Qualquer violação verbatim zera a nota de aprovação
  }
  score = Math.max(0, Math.min(100, score));

  const grade: QualityReport['grade'] =
    score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F';

  return {
    score,
    grade,
    summary: { errors, warnings, passedChecks },
    findings,
    certificate,
  };
}
