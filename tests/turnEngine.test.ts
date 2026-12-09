import { describe, expect, it, beforeEach } from 'vitest';
import {
  flattenAst,
  parseLegislativeText,
  resetParserIdCounter,
} from '../src/core/ast/parser';
import { serializeAst } from '../src/core/ast/serializer';
import { interpretAmendmentDeterministic } from '../src/core/interpreter/deterministicInterpreter';
import { executeTurn } from '../src/core/engine/turnEngine';
import { generateQualityReport } from '../src/core/auditor/lc95Auditor';
import {
  SAMPLE_AMENDMENTS,
  SAMPLE_AMENDING_BILL,
  SAMPLE_NEW_LAW,
} from './fixtures/sampleBills';

describe('Motor de Turnos, Interpretador Determinístico e Art. 12', () => {
  beforeEach(() => {
    resetParserIdCounter();
  });

  it('executa 4 emendas em turnos sequenciais com 0 palavras externas no certificado final', async () => {
    let ast = parseLegislativeText(SAMPLE_NEW_LAW);
    const turns = [];

    for (let i = 0; i < SAMPLE_AMENDMENTS.length; i++) {
      const amend = SAMPLE_AMENDMENTS[i];
      const interp = interpretAmendmentDeterministic(amend.rawText, ast);
      expect(interp.operations.length).toBeGreaterThan(0);

      const res = await executeTurn({
        turnNumber: i + 1,
        amendment: amend,
        currentAst: ast,
        operations: interp.operations,
        interpreterMode: 'deterministic',
      });

      expect(res.ok).toBe(true);
      expect(res.snapshot).toBeDefined();
      turns.push(res.snapshot!);
      ast = res.snapshot!.astAfter;
    }

    const finalText = serializeAst(ast);
    expect(finalText).toContain('divulgação em formatos abertos, acessíveis e legíveis por máquina;');
    expect(finalText).toContain('sessenta dias');
    expect(finalText).toContain('§ 3º O relatório anual ficará disponível em portal público de livre acesso.');
    expect(finalText).not.toContain('sanções administrativas cabíveis');

    const report = await generateQualityReport({
      initialText: SAMPLE_NEW_LAW,
      finalAst: ast,
      turns,
    });

    expect(report.certificate.passed).toBe(true);
    expect(report.certificate.externalWordsCount).toBe(0);
    // Art. 4º foi suprimido sem renumerar Art. 5º -> auditor deve sinalizar quebra de sequência
    expect(report.findings.some((f) => f.ruleId === 'LC95-ART10-SEQ-ARTIGO')).toBe(true);
  });

  it('bloqueia supressão direta e renumeração dentro de bloco alterador (Art. 12, III, "b" e "c")', async () => {
    const ast = parseLegislativeText(SAMPLE_AMENDING_BILL);
    const altArt = flattenAst(ast).find((n) => n.inAmendmentBlock && n.type === 'artigo');
    expect(altArt).toBeDefined();

    const delRes = await executeTurn({
      turnNumber: 1,
      amendment: { id: 'e1', label: 'E1', rawText: 'Suprima-se o art. 11.' },
      currentAst: ast,
      operations: [
        {
          id: 'op_del',
          type: 'delete_node',
          targetNodeId: altArt!.id,
          proposedBy: 'manual',
        },
      ],
      interpreterMode: 'manual',
    });
    expect(delRes.ok).toBe(false);
    expect(delRes.error).toContain('art. 12');

    const renumRes = await executeTurn({
      turnNumber: 1,
      amendment: { id: 'e2', label: 'E2', rawText: 'Renumere-se.' },
      currentAst: ast,
      operations: [
        {
          id: 'op_renum',
          type: 'renumber_siblings',
          targetNodeId: altArt!.id,
          proposedBy: 'manual',
        },
      ],
      interpreterMode: 'manual',
    });
    expect(renumRes.ok).toBe(false);
    expect(renumRes.error).toContain('art. 12, III, "b"');
  });

  it('permite marcar emenda conflitante como prejudicada preservando o hash da AST', async () => {
    const ast = parseLegislativeText(SAMPLE_NEW_LAW);
    const res = await executeTurn({
      turnNumber: 1,
      amendment: { id: 'e_prej', label: 'Emenda Conflitante', rawText: 'Altere-se o art. 99.' },
      currentAst: ast,
      operations: [
        {
          id: 'op_prej',
          type: 'mark_prejudicada',
          reason: 'Dispositivo-alvo suprimido em turno anterior.',
          proposedBy: 'manual',
        },
      ],
      interpreterMode: 'manual',
    });
    expect(res.ok).toBe(true);
    expect(res.snapshot?.status).toBe('prejudicada');
    expect(res.snapshot?.hashBefore).toBe(res.snapshot?.hashAfter);
  });
});
