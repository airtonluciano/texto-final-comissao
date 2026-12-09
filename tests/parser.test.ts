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
});
