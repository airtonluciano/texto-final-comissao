import { describe, expect, it } from 'vitest';
import { parseLegislativeText } from '../src/core/ast/parser';
import { verifyOperationsVerbatim } from '../src/core/verbatim/verbatimLock';
import { ASTOperation } from '../src/core/ast/types';
import { SAMPLE_NEW_LAW } from './fixtures/sampleBills';

describe('Trava Verbatim — Testes Adversariais de Zero Alucinação', () => {
  const ast = parseLegislativeText(SAMPLE_NEW_LAW);
  const amendmentText =
    'Dê-se ao art. 1º a seguinte redação:\n"Esta Lei institui o Programa Municipal de Dados Abertos."';

  it('aprova texto idêntico ao da emenda (mesmo com quebra de linha ou espaço extra)', () => {
    const ops: ASTOperation[] = [
      {
        id: 'op1',
        type: 'replace_node',
        targetNodeId: 'art.1',
        newText: 'Esta Lei   institui o Programa\nMunicipal de Dados Abertos.',
        proposedBy: 'llm_byok',
      },
    ];
    const res = verifyOperationsVerbatim(ops, amendmentText, ast);
    expect(res.valid).toBe(true);
    expect(res.violations).toHaveLength(0);
  });

  it('BLOQUEIA se o LLM inserir uma única palavra externa ("públicos")', () => {
    const ops: ASTOperation[] = [
      {
        id: 'op_hallucination',
        type: 'replace_node',
        targetNodeId: 'art.1',
        newText: 'Esta Lei institui o Programa Municipal de Dados Abertos públicos.',
        proposedBy: 'llm_byok',
      },
    ];
    const res = verifyOperationsVerbatim(ops, amendmentText, ast);
    expect(res.valid).toBe(false);
    expect(res.violations).toHaveLength(1);
    expect(res.violations[0].field).toBe('newText');
  });

  it('BLOQUEIA se o LLM alterar uma única vírgula ou ponto final', () => {
    const ops: ASTOperation[] = [
      {
        id: 'op_punct',
        type: 'replace_node',
        targetNodeId: 'art.1',
        newText: 'Esta Lei institui o Programa Municipal de Dados Abertos;',
        proposedBy: 'llm_byok',
      },
    ];
    const res = verifyOperationsVerbatim(ops, amendmentText, ast);
    expect(res.valid).toBe(false);
  });

  it('BLOQUEIA se o LLM tentar corrigir capitalização sem constar na emenda', () => {
    const ops: ASTOperation[] = [
      {
        id: 'op_case',
        type: 'replace_node',
        targetNodeId: 'art.1',
        newText: 'Esta lei institui o Programa Municipal de Dados Abertos.',
        proposedBy: 'llm_byok',
      },
    ];
    const res = verifyOperationsVerbatim(ops, amendmentText, ast);
    expect(res.valid).toBe(false);
  });

  it('BLOQUEIA substituição parcial cujo trecho original não exista no dispositivo-alvo', () => {
    const ops: ASTOperation[] = [
      {
        id: 'op_bad_target',
        type: 'replace_substring',
        targetNodeId: 'art.1',
        targetSubstring: 'trecho inexistente',
        replacementSubstring: 'Dados Abertos',
        proposedBy: 'llm_byok',
      },
    ];
    const res = verifyOperationsVerbatim(ops, amendmentText, ast);
    expect(res.valid).toBe(false);
    expect(res.violations[0].field).toBe('targetSubstring');
  });
});
