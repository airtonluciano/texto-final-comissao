import { describe, expect, it } from 'vitest';
import { flattenAst, parseLegislativeText } from '../src/core/ast/parser';
import {
  applyMechanicalFix,
  proposeMechanicalFix,
} from '../src/core/auditor/finalReviewEngine';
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

  it('detecta linha pontilhada de omissão (.....) como ERRO quando inserida em texto de norma nova', async () => {
    const normWithDots = `PROJETO DE LEI Nº 2.511, DE 2019

Dispõe sobre o Parque Nacional.

O CONGRESSO NACIONAL decreta:

Art. 1º Texto do caput alterado.
..................................................................................................
Parágrafo único. Regra preservada.

Art. 2º Esta Lei entra em vigor na data de sua publicação.`;

    const ast = parseLegislativeText(normWithDots);
    const report = await generateQualityReport({
      initialText: normWithDots,
      finalAst: ast,
      turns: [],
    });

    expect(report.findings.some((f) => f.ruleId === 'LC95-OMISSAO-EM-NORMA-NOVA')).toBe(true);
  });

  it('preserva linha pontilhada longa (.....) dentro de bloco alterador do Art. 12 sem disparar LC95-OMISSAO-EM-NORMA-NOVA', async () => {
    const art12WithDots = `PROJETO DE LEI Nº 108, DE 2026

Altera a Lei nº 12.527, de 18 de novembro de 2011.

O CONGRESSO NACIONAL decreta:

Art. 1º A Lei nº 12.527, de 18 de novembro de 2011, passa a vigorar com as seguintes alterações:
"Art. 11. O órgão ou entidade pública deverá autorizar ou conceder o acesso imediato à informação disponível.
..................................................................................................
§ 2º (revogado) (NR)"

Art. 2º Esta Lei entra em vigor na data de sua publicação.`;

    const ast = parseLegislativeText(art12WithDots);
    const report = await generateQualityReport({
      initialText: art12WithDots,
      finalAst: ast,
      turns: [],
    });

    expect(report.findings.some((f) => f.ruleId === 'LC95-OMISSAO-EM-NORMA-NOVA')).toBe(false);
    expect(report.certificate.passed).toBe(true);
  });

  it('detecta fechamento de bloco Art. 12 (aspas e NR) em dispositivo intermediário e corrige em 1 clique', async () => {
    const brokenClosingBill = `PROJETO DE LEI Nº 3.272, DE 2024

Altera a Lei nº 10.826, de 22 de dezembro de 2003.

O CONGRESSO NACIONAL decreta:

Art. 1º A Lei nº 10.826, de 22 de dezembro de 2003, passa a vigorar com as seguintes alterações:
“Art. 10. O porte de arma será autorizado pela Polícia Federal.
§ 3º Aplicam-se as restrições regulamentares.” (NR)
§ 4º Revogada a medida protetiva, cessará a autorização.

Art. 2º Esta Lei entra em vigor na data de sua publicação.`;

    // Simula nó § 4º adicionado dentro de Art. 10 depois do § 3º que ainda mantinha ” (NR)
    const ast = parseLegislativeText(brokenClosingBill);
    // Na string crua acima, § 4º fora das aspas caiu como irmão em Art. 1º; movemos para dentro de Art. 10 para simular exatamente o defeito estrutural
    const art1 = ast.find((n) => n.normalizedKey === 'art.1')!;
    const art10 = art1.children.find((n) => n.normalizedKey === 'art.1.alt.art.10')!;
    const par4Idx = art1.children.findIndex((n) => n.type === 'paragrafo');
    if (par4Idx !== -1) {
      const [par4] = art1.children.splice(par4Idx, 1);
      par4.inAmendmentBlock = true;
      art10.children.push(par4);
    }

    const reportBefore = await generateQualityReport({
      initialText: brokenClosingBill,
      finalAst: ast,
      turns: [],
      postTurnsAst: ast,
    });

    const posFinding = reportBefore.findings.find(
      (f) => f.ruleId === 'LC95-ART12-FECHAMENTO-POSICAO'
    );
    expect(posFinding).toBeDefined();

    const proposal = proposeMechanicalFix(ast, posFinding!);
    expect(proposal).not.toBeNull();
    expect(proposal?.afterText).toContain('restrições regulamentares.\n§ 4º Revogada');
    expect(proposal?.afterText).toContain('cessará a autorização.” (NR)');

    const { nextAst, record } = applyMechanicalFix(ast, proposal!);
    const reportAfter = await generateQualityReport({
      initialText: brokenClosingBill,
      finalAst: nextAst,
      turns: [],
      postTurnsAst: ast,
      finalRevisions: [record],
    });
    expect(
      reportAfter.findings.some((f) => f.ruleId === 'LC95-ART12-FECHAMENTO-POSICAO')
    ).toBe(false);
    expect(reportAfter.summary.errors).toBe(0);
  });

  it('reconhece epígrafe normalizada sem número preservando ementa sem falso alerta de siglas e exigindo preenchimento oficial', async () => {
    const draftBill = `PROJETO DE LEI Nº, DE 2026

Institui diretrizes gerais para a política pública educacional.

O CONGRESSO NACIONAL decreta:

Art. 1º Ficam instituídas as diretrizes gerais.

Art. 2º Esta Lei entra em vigor na data de sua publicação.`;

    const ast = parseLegislativeText(draftBill);
    const flat = flattenAst(ast);
    expect(flat.filter((n) => n.type === 'texto_livre')).toHaveLength(0);
    const epigNode = flat.find((n) => n.type === 'epigrafe');
    expect(epigNode).toBeDefined();
    expect(flat.find((n) => n.type === 'ementa')).toBeDefined();

    const report = await generateQualityReport({
      initialText: draftBill,
      finalAst: ast,
      turns: [],
    });

    const epigError = report.findings.find(
      (f) => f.ruleId === 'LC95-ART4-EPIGRAFE' && f.severity === 'error'
    );
    expect(epigError).toBeDefined();
    expect(epigError?.nodeId).toBe(epigNode?.id);
    expect(report.findings.find((f) => f.ruleId === 'LC95-ART5-EMENTA')?.severity).toBe('ok');
    expect(report.findings.some((f) => f.ruleId === 'LC95-ART11-IIE-SIGLA')).toBe(false);
    expect(report.findings.some((f) => f.ruleId === 'LC95-TEXTO-NAO-ARTICULADO')).toBe(false);
  });

  it('não exige "(NR)" para artigos novos com sufixo alfabético em bloco alterador, mantendo a exigência para artigos preexistentes', async () => {
    const bill = `PROJETO DE LEI Nº 100, DE 2026

Altera a Lei nº 10.741, de 1º de outubro de 2003.

O CONGRESSO NACIONAL decreta:

Art. 1º A Lei nº 10.741, de 1º de outubro de 2003, passa a vigorar com as seguintes alterações:
“Art. 10-A. É assegurado à pessoa idosa o direito à acessibilidade.”
“Art. 21. ...........................................................
§ 1º Nova redação sem indicação de NR.”

Art. 2º Esta Lei entra em vigor na data de sua publicação.`;

    const ast = parseLegislativeText(bill);
    const report = await generateQualityReport({
      initialText: bill,
      finalAst: ast,
      turns: [],
    });

    const nrMissing = report.findings.filter((f) => f.ruleId === 'LC95-ART12-IIID-NR-AUSENTE');
    expect(nrMissing.some((f) => f.nodeLabel === 'Art. 10-A.')).toBe(false);
    expect(nrMissing.some((f) => f.nodeLabel === 'Art. 21.')).toBe(true);
  });
});
