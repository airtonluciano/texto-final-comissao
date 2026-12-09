import { describe, expect, it } from 'vitest';
import { parseLegislativeText } from '../src/core/ast/parser';
import { generateQualityReport } from '../src/core/auditor/lc95Auditor';
import { SAMPLE_AMENDING_BILL, SAMPLE_NEW_LAW } from './fixtures/sampleBills';

describe('Auditor Determinístico LC nº 95/1998 (3 Camadas)', () => {
  it('concede nota alta (A) a uma proposição íntegra e conforme à LC 95/1998', async () => {
    const ast = parseLegislativeText(SAMPLE_NEW_LAW);
    const report = await generateQualityReport({
      initialText: SAMPLE_NEW_LAW,
      finalAst: ast,
      turns: [],
    });

    expect(report.certificate.passed).toBe(true);
    expect(report.summary.errors).toBe(0);
    expect(report.findings.some((f) => f.ruleId === 'LC95-ART11-IIE-SIGLA')).toBe(false);
    expect(report.score).toBe(100);
    expect(report.grade).toBe('A');
  });

  it('valida proposição alteradora de lei vigente (Art. 12) com vacância padrão do Art. 8º, § 2º', async () => {
    const ast = parseLegislativeText(SAMPLE_AMENDING_BILL);
    const report = await generateQualityReport({
      initialText: SAMPLE_AMENDING_BILL,
      finalAst: ast,
      turns: [],
    });

    expect(report.certificate.passed).toBe(true);
    expect(report.summary.errors).toBe(0);
    expect(report.findings.some((f) => f.ruleId === 'LC95-ART12-IIID-NR' && f.severity === 'ok')).toBe(
      true
    );
  });

  it('detecta múltiplos vícios formais da LC 95/1998 (revogação genérica, § 1º isolado, remissão vaga/quebrada, sigla, percentual)', async () => {
    const badBill = `Projeto de Lei nº 7, de 2026

Art. 2º Aplica-se multa de 15% ao órgão XYZ conforme o artigo anterior e o art. 99 desta Lei.
§ 1º Parágrafo isolado sem parágrafo único.

Art. 10º Revogam-se as disposições em contrário.`;

    const ast = parseLegislativeText(badBill);
    const report = await generateQualityReport({
      initialText: badBill,
      finalAst: ast,
      turns: [],
    });

    const ruleIds = new Set(report.findings.map((f) => f.ruleId));
    expect(ruleIds.has('LC95-ART4-EPIGRAFE-CAIXA')).toBe(true);
    expect(ruleIds.has('LC95-ART5-EMENTA')).toBe(true);
    expect(ruleIds.has('LC95-ART6-PREAMBULO')).toBe(true);
    expect(ruleIds.has('LC95-ART7-ART1')).toBe(true);
    expect(ruleIds.has('LC95-ART10-III-PARAGRAFO-UNICO')).toBe(true);
    expect(ruleIds.has('LC95-ART10-I-CARDINAL')).toBe(true);
    expect(ruleIds.has('LC95-ART8-VIGENCIA')).toBe(true);
    expect(ruleIds.has('LC95-ART9-REVOGACAO-GENERICA')).toBe(true);
    expect(ruleIds.has('LC95-ART11-IIG-REMISSAO-VAGA')).toBe(true);
    expect(ruleIds.has('LC95-ART11-REMISSAO-QUEBRADA')).toBe(true);
    expect(ruleIds.has('LC95-ART11-IIE-SIGLA')).toBe(true);
    expect(ruleIds.has('LC95-ART11-IIF-PERCENTUAL')).toBe(true);
    expect(report.summary.errors).toBeGreaterThanOrEqual(5);
  });
});
