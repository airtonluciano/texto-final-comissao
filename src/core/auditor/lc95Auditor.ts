import {
  AuditFinding,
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

/**
 * Executa a Auditoria Completa em 3 Camadas (100% determinística) conforme a LC nº 95/1998:
 * 1) Conformidade Estrutural Obrigatória (Arts. 3º–10º e 12º)
 * 2) Alertas Formais e de Remissão (Art. 11, incluindo remissões deslocadas por renumeração)
 * 3) Certificado de Integridade Verbatim (0 palavras externas + ajustes de técnica legislativa aprovados + SHA-256)
 */
export async function generateQualityReport(params: {
  initialText: string;
  finalAst: LegislativeNode[];
  turns: TurnSnapshot[];
  allowedRenumberedLabels?: string[];
}): Promise<QualityReport> {
  const { initialText, finalAst, turns, allowedRenumberedLabels = [] } = params;

  const finalText = serializeAst(finalAst);
  const structuralFindings = runStructuralAudit(finalAst);
  const draftingFindings = runDraftingAudit(finalAst);

  const appliedTurns = turns.filter((t) => t.status === 'applied');
  const prejudicadas = turns.filter((t) => t.status === 'prejudicada');
  const skipped = turns.filter((t) => t.status === 'skipped');

  // Coleta automática de rótulos renumerados e ajustes de remissão aprovados pelo operador nos turnos
  const allReferenceAdjustments: ReferenceAdjustmentRecord[] = [];
  const allTechnicalTokens: string[] = [...allowedRenumberedLabels];

  for (const turn of appliedTurns) {
    for (const d of turn.diffs) {
      if (d.action === 'renumbered' && d.nodeLabel) {
        allTechnicalTokens.push(d.nodeLabel);
      }
    }
    for (const adj of turn.referenceAdjustments ?? []) {
      allReferenceAdjustments.push(adj);
      allTechnicalTokens.push(adj.toText);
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
      });
    }
  }

  // Camada 3: Certificado de Integridade Verbatim
  const provenance = auditGlobalTokenProvenance(
    finalText,
    initialText,
    appliedTurns.map((t) => t.amendmentRawText),
    allTechnicalTokens
  );

  const [initialTextHash, finalTextHash, amendmentHashes] = await Promise.all([
    sha256Hex(initialText),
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

  const certificate: VerbatimCertificate = {
    passed: provenance.externalWordsCount === 0,
    externalWordsCount: provenance.externalWordsCount,
    externalTokens: provenance.externalTokens,
    totalWordsFinal: provenance.totalWordsFinal,
    initialTextHash,
    finalTextHash,
    amendmentHashes,
    referenceAdjustments: allReferenceAdjustments,
    turnsApplied: appliedTurns.length,
    turnsPrejudicadas: prejudicadas.length,
    turnsSkipped: skipped.length,
    generatedAt: new Date().toISOString(),
  };

  const adjSuffix =
    allReferenceAdjustments.length > 0
      ? ` (com ${allReferenceAdjustments.length} ajuste(s) de remissão em técnica legislativa explicitamente aprovado(s) pelo operador)`
      : '';

  const verbatimFindings: AuditFinding[] = [
    certificate.passed
      ? {
          ruleId: 'VERBATIM-ZERO-EXTERNO',
          layer: 'verbatim_integrity',
          severity: 'ok',
          lc95Reference: 'Integridade Verbatim',
          message: `Certificado Verbatim aprovado: 0 palavras externas entre os ${certificate.totalWordsFinal} termos do texto final${adjSuffix}.`,
        }
      : {
          ruleId: 'VERBATIM-VIOLACAO-EXTERNO',
          layer: 'verbatim_integrity',
          severity: 'error',
          lc95Reference: 'Integridade Verbatim',
          message: `VIOLAÇÃO VERBATIM: detectados ${certificate.externalWordsCount} termo(s) não rastreados ao texto inicial ou às emendas (${certificate.externalTokens.slice(0, 10).join(', ')}).`,
        },
  ];

  const findings = [
    ...verbatimFindings,
    ...structuralFindings,
    ...draftingFindings,
    ...displacedRefFindings,
  ];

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
