import { describe, expect, it, beforeEach } from 'vitest';
import {
  flattenAst,
  parseLegislativeText,
  resetParserIdCounter,
} from '../src/core/ast/parser';
import { serializeAst } from '../src/core/ast/serializer';
import { extractLexicalTokens } from '../src/core/verbatim/provenance';
import { SAMPLE_AMENDING_BILL, SAMPLE_NEW_LAW } from './fixtures/sampleBills';

describe('Parser & Serializer da AST Legislativa', () => {
  beforeEach(() => {
    resetParserIdCounter();
  });

  it('reconhece toda a estrutura da proposição de norma nova sem perder nenhuma palavra', () => {
    const ast = parseLegislativeText(SAMPLE_NEW_LAW);
    const flat = flattenAst(ast);

    expect(flat.some((n) => n.type === 'epigrafe')).toBe(true);
    expect(flat.some((n) => n.type === 'ementa')).toBe(true);
    expect(flat.some((n) => n.type === 'preambulo')).toBe(true);
    expect(flat.some((n) => n.type === 'capitulo')).toBe(true);
    expect(flat.filter((n) => n.type === 'artigo')).toHaveLength(5);
    expect(flat.filter((n) => n.type === 'inciso')).toHaveLength(3);
    expect(flat.filter((n) => n.type === 'paragrafo')).toHaveLength(2);
    expect(flat.some((n) => n.type === 'fecho')).toBe(true);

    // Round-trip verbatim: todos os tokens do texto original preservados na exata ordem
    const serialized = serializeAst(ast);
    expect(extractLexicalTokens(serialized)).toEqual(extractLexicalTokens(SAMPLE_NEW_LAW));
  });

  it('identifica blocos alteradores entre aspas (Art. 12 LC 95/98) com (NR), sufixo -A e (revogado)', () => {
    const ast = parseLegislativeText(SAMPLE_AMENDING_BILL);
    const flat = flattenAst(ast);

    const altArticles = flat.filter((n) => n.inAmendmentBlock && n.type === 'artigo');
    expect(altArticles).toHaveLength(2);
    expect(altArticles[0].ordinalNumber).toBe(11);
    expect(altArticles[1].ordinalNumber).toBe(11);
    expect(altArticles[1].alphaSuffix).toBe('A');
    expect(altArticles[1].hasNR).toBe(true);

    const revokedPar = flat.find((n) => n.inAmendmentBlock && n.status === 'revoked');
    expect(revokedPar).toBeDefined();
    expect(revokedPar?.label).toBe('§ 2º');

    const serialized = serializeAst(ast);
    expect(extractLexicalTokens(serialized)).toEqual(extractLexicalTokens(SAMPLE_AMENDING_BILL));
  });

  it('fecha blocos alteradores com ” (NR) no estilo Senado/Câmara mantendo Art. 2º fora do bloco (PL 3.272/2024)', () => {
    const pl3272 = `PROJETO DE LEI Nº 3.272, DE 2024
Altera a Lei nº 10.826, de 22 de dezembro de 2003 (Estatuto do Desarmamento), para autorizar o porte de arma de fogo para as mulheres sob medida protetiva de urgência.
O CONGRESSO NACIONAL decreta:
Art. 1º A Lei nº 10.826, de 22 de dezembro de 2003, passa a vigorar com as seguintes alterações:
“Art. 10. ............................................................................
............................................................................................
I – demonstrar a sua efetiva necessidade por exercício de atividade profissional de risco ou de ameaça à sua integridade física ou por ser mulher sob medida protetiva de urgência, nos termos da Lei nº 11.340, de 7 de agosto de 2006;
............................................................................................
§ 3º A autorização de porte para mulher sob medida protetiva de urgência, nos termos da Lei nº 11.340, de 7 de agosto de 2006, deverá atender aos critérios estabelecidos no regulamento, ressalvando-se a idade mínima de 18 anos.” (NR)
“Art. 28. É vedado ao menor de 25 (vinte e cinco) anos adquirir arma de fogo, ressalvados os integrantes das entidades constantes dos incisos I, II, III, V, VI, VII e X do caput do art. 6º desta Lei, e a mulher sob medida protetiva de urgência, nos termos da Lei nº 11.340, de 7 de agosto de 2006.” (NR)
Art. 2º Esta Lei entra em vigor na data de sua publicação.`;

    const ast = parseLegislativeText(pl3272);
    const flat = flattenAst(ast);

    const art10 = flat.find((n) => n.normalizedKey === 'art.1.alt.art.10');
    const par3 = flat.find((n) => n.normalizedKey === 'art.1.alt.art.10.par.3');
    const art28 = flat.find((n) => n.normalizedKey === 'art.1.alt.art.28');
    const art2 = flat.find((n) => n.normalizedKey === 'art.2');

    expect(art10?.inAmendmentBlock).toBe(true);
    expect(par3?.quoteSuffix).toBe('” (NR)');
    expect(par3?.hasNR).toBe(true);
    expect(art28?.inAmendmentBlock).toBe(true);
    expect(art28?.quoteSuffix).toBe('” (NR)');
    expect(art28?.hasNR).toBe(true);

    expect(art2).toBeDefined();
    expect(art2?.inAmendmentBlock).toBe(false);
    expect(ast.some((n) => n.id === art2?.id)).toBe(true);
  });
});
