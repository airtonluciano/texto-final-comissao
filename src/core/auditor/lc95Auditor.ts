import {
  AuditFinding,
  LegislativeNode,
  QualityReport,
  TurnSnapshot,
  VerbatimCertificate,
} from '../ast/types';
import { serializeAst } from '../ast/serializer';
import { auditGlobalTokenProvenance, sha256Hex } from '../verbatim/provenance';
import { runStructuralAudit } from './structuralRules';
import { runDraftingAudit } from './draftingRules';

/**
 * Executa a Auditoria Completa em 3 Camadas (100% determinística) conforme a LC nº 95/1998:
 * 1) Conformidade Estrutural Obrigatória (Arts. 3º–10º e 12º)
 * 2) Alertas Formais e de Remissão (Art. 11)
 * 3) Certificado de Integridade Verbatim (0 palavras externas + cadeia de hashes SHA-256)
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

  // Camada 3: Certificado de Integridade Verbatim
  const appliedTurns = turns.filter((t) => t.status === 'applied');
  const prejudicadas = turns.filter((t) => t.status === 'prejudicada');
  const skipped = turns.filter((t) => t.status === 'skipped');

  const provenance = auditGlobalTokenProvenance(
    finalText,
    initialText,
    appliedTurns.map((t) => t.amendmentRawText),
    allowedRenumberedLabels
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
    turnsApplied: appliedTurns.length,
    turnsPrejudicadas: prejudicadas.length,
    turnsSkipped: skipped.length,
    generatedAt: new Date().toISOString(),
  };

  const verbatimFindings: AuditFinding[] = [
    certificate.passed
      ? {
          ruleId: 'VERBATIM-ZERO-EXTERNO',
          layer: 'verbatim_integrity',
          severity: 'ok',
          lc95Reference: 'Integridade Verbatim',
          message: `Certificado Verbatim aprovado: 0 palavras externas entre os ${certificate.totalWordsFinal} termos do texto final.`,
        }
      : {
          ruleId: 'VERBATIM-VIOLACAO-EXTERNO',
          layer: 'verbatim_integrity',
          severity: 'error',
          lc95Reference: 'Integridade Verbatim',
          message: `VIOLAÇÃO VERBATIM: detectados ${certificate.externalWordsCount} termo(s) não rastreados ao texto inicial ou às emendas (${certificate.externalTokens.slice(0, 10).join(', ')}).`,
        },
  ];

  const findings = [...verbatimFindings, ...structuralFindings, ...draftingFindings];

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
