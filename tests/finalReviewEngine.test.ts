import { describe, expect, it } from 'vitest';
import { cloneAst, parseLegislativeText } from '../src/core/ast/parser';
import { serializeAst } from '../src/core/ast/serializer';
import {
  applyManualNodeEdit,
  applyMechanicalFix,
  proposeMechanicalFix,
} from '../src/core/auditor/finalReviewEngine';
import { generateQualityReport } from '../src/core/auditor/lc95Auditor';

describe('Revisão Final Assistida, Correções Mecânicas e Cadeia de 3 Hashes', () => {
  it('aplica correção mecânica 1-clique na epígrafe (maiúsculas) com 0 palavras externas e reauditoria limpa', async () => {
    const initialText = `Projeto de Lei Nº 2.511, DE 2019

Dispõe sobre o Parque Nacional.

O CONGRESSO NACIONAL decreta:

Art. 1º Fica criado o Parque Nacional.

Art. 2º Esta Lei entra em vigor na data de sua publicação.`;

    const postTurnsAst = parseLegislativeText(initialText);
    const reportBefore = await generateQualityReport({
      initialText,
      finalAst: postTurnsAst,
      turns: [],
      postTurnsAst,
    });

    const epigFinding = reportBefore.findings.find(
      (f) => f.ruleId === 'LC95-ART4-EPIGRAFE-CAIXA'
    );
    expect(epigFinding).toBeDefined();

    const proposal = proposeMechanicalFix(postTurnsAst, epigFinding!);
    expect(proposal).not.toBeNull();
    expect(proposal?.afterText).toBe('PROJETO DE LEI Nº 2.511, DE 2019');

    const { nextAst, record } = applyMechanicalFix(postTurnsAst, proposal!);
    const reportAfter = await generateQualityReport({
      initialText,
      finalAst: nextAst,
      turns: [],
      postTurnsAst,
      finalRevisions: [record],
    });

    expect(
      reportAfter.findings.some((f) => f.ruleId === 'LC95-ART4-EPIGRAFE-CAIXA')
    ).toBe(false);
    expect(reportAfter.certificate.passed).toBe(true);
    expect(reportAfter.certificate.externalWordsCount).toBe(0);
    expect(reportAfter.certificate.status).toBe('verbatim_with_mechanical_fixes');
    expect(reportAfter.score).toBe(100);
  });

  it('corrige automaticamente duas "(NR)" no mesmo artigo alterador (Art. 12, III, "d") mantendo apenas uma ao final', async () => {
    const initialText = `PROJETO DE LEI Nº 108, DE 2026

Altera a Lei nº 12.527, de 18 de novembro de 2011.

O CONGRESSO NACIONAL decreta:

Art. 1º A Lei nº 12.527, de 18 de novembro de 2011, passa a vigorar com as seguintes alterações:
"Art. 11. O órgão deverá conceder acesso imediato à informação. (NR)
§ 1º O prazo de resposta será de dez dias. (NR)"

Art. 2º Esta Lei entra em vigor na data de sua publicação.`;

    const ast = parseLegislativeText(initialText);
    const reportBefore = await generateQualityReport({
      initialText,
      finalAst: ast,
      turns: [],
      postTurnsAst: ast,
    });

    const dupNrFinding = reportBefore.findings.find(
      (f) => f.ruleId === 'LC95-ART12-IIID-NR-DUPLICADO'
    );
    expect(dupNrFinding).toBeDefined();

    const proposal = proposeMechanicalFix(ast, dupNrFinding!);
    expect(proposal).not.toBeNull();
    expect(proposal?.afterText.match(/\(NR\)/g)).toHaveLength(1);
    expect(proposal?.afterText).toContain(
      '"Art. 11. O órgão deverá conceder acesso imediato à informação.\n§ 1º O prazo de resposta será de dez dias. (NR)"'
    );

    const { nextAst, record } = applyMechanicalFix(ast, proposal!);
    const reportAfter = await generateQualityReport({
      initialText,
      finalAst: nextAst,
      turns: [],
      postTurnsAst: ast,
      finalRevisions: [record],
    });

    expect(
      reportAfter.findings.some((f) => f.ruleId === 'LC95-ART12-IIID-NR-DUPLICADO')
    ).toBe(false);
    expect(
      reportAfter.findings.some((f) => f.ruleId === 'LC95-ART12-IIID-NR' && f.severity === 'ok')
    ).toBe(true);
    expect(reportAfter.certificate.passed).toBe(true);
    expect(reportAfter.summary.errors).toBe(0);
    expect(reportAfter.score).toBe(100);
  });

  it('audita edição manual de Redação Final (sigla UTM), preserva hash Pós-Turnos Verbatim e permite desfazer', async () => {
    const initialText = `PROJETO DE LEI Nº 2.511, DE 2019

Dispõe sobre o Parque Nacional de Santa Isabel.

O CONGRESSO NACIONAL decreta:

Art. 1º Os limites serão medidos no sistema UTM de coordenadas.

Art. 2º Esta Lei entra em vigor na data de sua publicação.`;

    const postTurnsAst = parseLegislativeText(initialText);
    const reportBefore = await generateQualityReport({
      initialText,
      finalAst: postTurnsAst,
      turns: [],
      postTurnsAst,
    });

    const siglaFinding = reportBefore.findings.find(
      (f) => f.ruleId === 'LC95-ART11-IIE-SIGLA'
    );
    expect(siglaFinding).toBeDefined();
    expect(reportBefore.score).toBe(96);

    const { nextAst, record } = applyManualNodeEdit({
      currentAst: postTurnsAst,
      nodeId: siglaFinding!.nodeId!,
      newText:
        'Os limites serão medidos no sistema Universal Transversa de Mercator (UTM) de coordenadas.',
      baseAllowedText: initialText,
      finding: siglaFinding!,
    });

    const reportAfter = await generateQualityReport({
      initialText,
      finalAst: nextAst,
      turns: [],
      postTurnsAst,
      finalRevisions: [record],
    });

    expect(reportAfter.findings.some((f) => f.ruleId === 'LC95-ART11-IIE-SIGLA')).toBe(false);
    expect(reportAfter.score).toBe(100);
    expect(reportAfter.certificate.passed).toBe(true);
    expect(reportAfter.certificate.postTurnsPassed).toBe(true);
    expect(reportAfter.certificate.postTurnsExternalWordsCount).toBe(0);
    expect(reportAfter.certificate.finalTextHash).not.toBe(
      reportAfter.certificate.postTurnsTextHash
    );
    expect(reportAfter.certificate.status).toBe('manual_final_revision');
    expect(reportAfter.certificate.manualRevisions).toHaveLength(1);
    expect(reportAfter.certificate.manualExternalTokens).toEqual(
      expect.arrayContaining(['Universal', 'Transversa', 'Mercator'])
    );

    // Desfazendo a revisão manual -> volta exatamente ao hash Pós-Turnos e strict_verbatim
    const restoredAst = cloneAst(record.astBefore);
    expect(serializeAst(restoredAst)).toBe(serializeAst(postTurnsAst));

    const reportRestored = await generateQualityReport({
      initialText,
      finalAst: restoredAst,
      turns: [],
      postTurnsAst,
      finalRevisions: [],
    });
    expect(reportRestored.certificate.finalTextHash).toBe(
      reportRestored.certificate.postTurnsTextHash
    );
    expect(reportRestored.certificate.status).toBe('strict_verbatim');
  });
});
