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

  it('Ponto 1: inclui art. 3º com incisos em linhas próprias e renumera atual art. 3º para art. 4º (offline e LLM achatado)', async () => {
    const pl2511 = `PROJETO DE LEI Nº 2.511, DE 2019

Dispõe sobre o Parque Nacional de Santa Isabel.

O CONGRESSO NACIONAL decreta:

Art. 1º A Reserva Biológica de Santa Isabel, criada pelo Decreto nº 96.999, de 20 de outubro de 1988, localizada nos municípios de Pirambu e Pacatuba, no litoral do Estado de Sergipe, abrangendo terrenos de marinha e acrescidos, passa a ter os seus limites estabelecidos pelo memorial descritivo a seguir... ...até atingir o ponto 1 deste perímetro, perfazendo uma área aproximada de 5.199 ha (cinco mil cento e noventa e nove hectares).
Parágrafo único. O subsolo não integra os limites descritos no caput deste artigo.

Art. 2º A gestão da unidade observará a legislação ambiental vigente.

Art. 3º Esta Lei entra em vigor na data de sua publicação.`;

    const emendaPonto1 = {
      id: 'emenda-ccj-p1',
      label: 'EMENDA Nº - CCJ (Art. 3º)',
      rawText: `                       EMENDA Nº    - CCJ
Inclua-se no Projeto de Lei nº 2.511, de 2019, o seguinte art. 3º, renumerando-se o atual art. 3º como art. 4º:
“Art. 3º O Parque Nacional de Santa Isabel tem como objetivos:
I – a proteção de áreas de desova de tartarugas-marinhas das espécies Caretta caretta, Eretmochelys imbricata, Chelonia mydas e Lepidochelys olivacea;
II – a proteção de ambientes que desempenham importantes serviços ecossistêmicos;
III – o desenvolvimento de atividades de educação e interpretação ambiental, de recreação em contato com a natureza e de turismo ecológico.”`,
    };

    // 1A. Modo determinístico offline
    const astOffline = parseLegislativeText(pl2511);
    const interp = interpretAmendmentDeterministic(emendaPonto1.rawText, astOffline);
    expect(interp.requiresManualReview).toBe(false);
    expect(interp.operations.map((o) => o.type)).toEqual(['insert_before', 'renumber_siblings']);

    const execOffline = await executeTurn({
      turnNumber: 1,
      amendment: emendaPonto1,
      currentAst: astOffline,
      operations: interp.operations,
      interpreterMode: 'deterministic',
    });
    expect(execOffline.ok).toBe(true);

    const finalOffline = serializeAst(execOffline.snapshot!.astAfter);
    const lines = finalOffline.split('\n');
    expect(lines).toContain('Art. 3º O Parque Nacional de Santa Isabel tem como objetivos:');
    expect(lines.some((l) => l.startsWith('I – a proteção de áreas de desova'))).toBe(true);
    expect(lines.some((l) => l.startsWith('II – a proteção de ambientes'))).toBe(true);
    expect(lines.some((l) => l.startsWith('III – o desenvolvimento de atividades'))).toBe(true);
    expect(lines).toContain('Art. 4º Esta Lei entra em vigor na data de sua publicação.');

    const art3Node = flattenAst(execOffline.snapshot!.astAfter).find(
      (n) => n.type === 'artigo' && n.ordinalNumber === 3
    );
    expect(art3Node?.children.filter((c) => c.type === 'inciso')).toHaveLength(3);

    const report = await generateQualityReport({
      initialText: pl2511,
      finalAst: execOffline.snapshot!.astAfter,
      turns: [execOffline.snapshot!],
      allowedRenumberedLabels: execOffline.renumberedLabels,
    });
    expect(report.certificate.passed).toBe(true);
    expect(report.certificate.externalWordsCount).toBe(0);

    // 1B. Simulação de LLM devolvendo newText achatado em 1 única linha
    resetParserIdCounter();
    const astLlm = parseLegislativeText(pl2511);
    const art3Target = flattenAst(astLlm).find((n) => n.normalizedKey === 'art.3')!;
    const flatOneLine =
      'Art. 3º O Parque Nacional de Santa Isabel tem como objetivos: I – a proteção de áreas de desova de tartarugas-marinhas das espécies Caretta caretta, Eretmochelys imbricata, Chelonia mydas e Lepidochelys olivacea; II – a proteção de ambientes que desempenham importantes serviços ecossistêmicos; III – o desenvolvimento de atividades de educação e interpretação ambiental, de recreação em contato com a natureza e de turismo ecológico.';

    const execLlm = await executeTurn({
      turnNumber: 1,
      amendment: emendaPonto1,
      currentAst: astLlm,
      operations: [
        {
          id: 'op_llm_flat_1',
          type: 'insert_before',
          targetNodeId: art3Target.id,
          newText: flatOneLine,
          proposedBy: 'llm_byok',
        },
        {
          id: 'op_llm_flat_2',
          type: 'renumber_siblings',
          targetNodeId: art3Target.id,
          proposedBy: 'llm_byok',
        },
      ],
      interpreterMode: 'llm_byok',
    });
    expect(execLlm.ok).toBe(true);
    const finalLlmLines = serializeAst(execLlm.snapshot!.astAfter).split('\n');
    expect(finalLlmLines).toContain('Art. 3º O Parque Nacional de Santa Isabel tem como objetivos:');
    expect(finalLlmLines.some((l) => l.startsWith('I – a proteção de áreas de desova'))).toBe(true);
    expect(finalLlmLines.some((l) => l.startsWith('II – a proteção de ambientes'))).toBe(true);
    expect(finalLlmLines.some((l) => l.startsWith('III – o desenvolvimento de atividades'))).toBe(true);
    expect(finalLlmLines).toContain('Art. 4º Esta Lei entra em vigor na data de sua publicação.');
  });

  it('Ponto 2: remove linha pontilhada de manutenção (.....) em norma nova, mantém reticências inline e preserva Parágrafo único', async () => {
    const plCaputParUnico = `PROJETO DE LEI Nº 2.511, DE 2019

Altera a categoria da Reserva Biológica de Santa Isabel.

O CONGRESSO NACIONAL decreta:

Art. 1º A Reserva Biológica de Santa Isabel, criada pelo Decreto nº 96.999, de 20 de outubro de 1988, localizada nos municípios de Pirambu e Pacatuba, no litoral do Estado de Sergipe, abrangendo terrenos de marinha e acrescidos, passa a ter os seus limites estabelecidos pelo memorial descritivo a seguir... ...até atingir o ponto 1 deste perímetro, perfazendo uma área aproximada de 5.199 ha (cinco mil cento e noventa e nove hectares).
Parágrafo único. O subsolo não integra os limites descritos no caput deste artigo.

Art. 2º Esta Lei entra em vigor na data de sua publicação.`;

    const emendaPonto2 = {
      id: 'emenda-ccj-p2',
      label: 'EMENDA Nº - CCJ (Art. 1º caput)',
      rawText: `EMENDA Nº    - CCJ
Dê-se ao caput do art. 1º do Projeto de Lei nº 2.511, de 2019, a seguinte redação:
“Art. 1º A Reserva Biológica de Santa Isabel, criada pelo Decreto nº 96.999, de 20 de outubro de 1988, fica recategorizada como Parque Nacional, denominado Parque Nacional de Santa Isabel, e passa a ter seus limites estabelecidos pelo memorial descritivo a seguir... ...até o ponto 1, inicial deste memorial descritivo, perfazendo uma área aproximada de 5.302 hectares (cinco mil trezentos e dois hectares), calculada no Sistema de Projeção Cartográfico Albers Equal Area Conic.
..................................................................................................”`,
    };

    // 2A. Modo determinístico offline
    const astOffline = parseLegislativeText(plCaputParUnico);
    const interp = interpretAmendmentDeterministic(emendaPonto2.rawText, astOffline);
    expect(interp.requiresManualReview).toBe(false);
    expect(interp.operations).toHaveLength(1);

    const execOffline = await executeTurn({
      turnNumber: 1,
      amendment: emendaPonto2,
      currentAst: astOffline,
      operations: interp.operations,
      interpreterMode: 'deterministic',
    });
    expect(execOffline.ok).toBe(true);

    const finalOffline = serializeAst(execOffline.snapshot!.astAfter);
    expect(finalOffline).not.toContain('.....');
    expect(finalOffline).toContain('memorial descritivo a seguir... ...até o ponto 1');
    expect(finalOffline).toContain('Albers Equal Area Conic.');
    expect(finalOffline).toContain(
      'Parágrafo único. O subsolo não integra os limites descritos no caput deste artigo.'
    );

    const report = await generateQualityReport({
      initialText: plCaputParUnico,
      finalAst: execOffline.snapshot!.astAfter,
      turns: [execOffline.snapshot!],
    });
    expect(report.certificate.passed).toBe(true);
    expect(report.certificate.externalWordsCount).toBe(0);
    expect(report.findings.some((f) => f.ruleId === 'LC95-OMISSAO-EM-NORMA-NOVA')).toBe(false);

    // 2B. Simulação de LLM incluindo a linha pontilhada em newText
    resetParserIdCounter();
    const astLlm = parseLegislativeText(plCaputParUnico);
    const art1Target = flattenAst(astLlm).find((n) => n.normalizedKey === 'art.1')!;
    const execLlm = await executeTurn({
      turnNumber: 1,
      amendment: emendaPonto2,
      currentAst: astLlm,
      operations: [
        {
          id: 'op_llm_dots',
          type: 'replace_node',
          targetNodeId: art1Target.id,
          newText: `Art. 1º A Reserva Biológica de Santa Isabel, criada pelo Decreto nº 96.999, de 20 de outubro de 1988, fica recategorizada como Parque Nacional, denominado Parque Nacional de Santa Isabel, e passa a ter seus limites estabelecidos pelo memorial descritivo a seguir... ...até o ponto 1, inicial deste memorial descritivo, perfazendo uma área aproximada de 5.302 hectares (cinco mil trezentos e dois hectares), calculada no Sistema de Projeção Cartográfico Albers Equal Area Conic.
..................................................................................................`,
          proposedBy: 'llm_byok',
        },
      ],
      interpreterMode: 'llm_byok',
    });
    expect(execLlm.ok).toBe(true);
    const finalLlm = serializeAst(execLlm.snapshot!.astAfter);
    expect(finalLlm).not.toContain('.....');
    expect(finalLlm).toContain('memorial descritivo a seguir... ...até o ponto 1');
    expect(finalLlm).toContain(
      'Parágrafo único. O subsolo não integra os limites descritos no caput deste artigo.'
    );
  });

  it('identifica remissões afetadas por renumeração, alerta sem alterar automaticamente e permite aprovação individual auditada', async () => {
    const billWithRef = `PROJETO DE LEI Nº 90, DE 2026

Institui diretrizes ambientais.

O CONGRESSO NACIONAL decreta:

Art. 1º Esta Lei institui diretrizes ambientais.

Art. 2º A fiscalização compete ao órgão ambiental.

Art. 3º O plano de manejo será publicado em cento e oitenta dias.

Art. 4º O descumprimento do prazo previsto no art. 3º sujeita o responsável a advertência.

Art. 5º Esta Lei entra em vigor na data de sua publicação.`;

    const emenda = {
      id: 'em-renum-ref',
      label: 'EMENDA Nº 1 - CCJ',
      rawText: `EMENDA Nº 1 - CCJ
Inclua-se no Projeto de Lei nº 90, de 2026, o seguinte art. 3º, renumerando-se os demais:
“Art. 3º O conselho consultivo terá composição paritária.”`,
    };

    // Cenário A: sem aprovar o ajuste de remissão -> texto NÃO muda automaticamente, alerta no turno e no relatório final
    const astA = parseLegislativeText(billWithRef);
    const interpA = interpretAmendmentDeterministic(emenda.rawText, astA);
    const resA = await executeTurn({
      turnNumber: 1,
      amendment: emenda,
      currentAst: astA,
      operations: interpA.operations,
      interpreterMode: 'deterministic',
    });

    expect(resA.ok).toBe(true);
    const snapA = resA.snapshot!;
    expect(snapA.affectedReferences.some((r) => r.reason === 'renumbered')).toBe(true);
    const refArt3 = snapA.affectedReferences.find(
      (r) => r.reason === 'renumbered' && r.matchedText === 'art. 3º'
    );
    expect(refArt3).toBeDefined();
    expect(refArt3?.suggestedText).toBe('art. 4º');
    expect(refArt3?.oldTargetLabel).toBe('Art. 3º');
    expect(refArt3?.newTargetLabel).toBe('Art. 4º');

    // Todos os subsequentes foram renumerados (Art. 4º, Art. 5º, Art. 6º)
    const textA = serializeAst(snapA.astAfter);
    expect(textA).toContain('Art. 4º O plano de manejo será publicado em cento e oitenta dias.');
    expect(textA).toContain(
      'Art. 5º O descumprimento do prazo previsto no art. 3º sujeita o responsável a advertência.'
    );
    expect(textA).toContain('Art. 6º Esta Lei entra em vigor na data de sua publicação.');

    const reportA = await generateQualityReport({
      initialText: billWithRef,
      finalAst: snapA.astAfter,
      turns: [snapA],
    });
    expect(reportA.findings.some((f) => f.ruleId === 'LC95-ART11-REMISSAO-DESLOCADA')).toBe(true);
    expect(reportA.certificate.passed).toBe(true);
    expect(reportA.certificate.referenceAdjustments).toHaveLength(0);

    // Cenário B: operador aprova individualmente o ajuste ("art. 3º" -> "art. 4º")
    resetParserIdCounter();
    const astB = parseLegislativeText(billWithRef);
    const interpB = interpretAmendmentDeterministic(emenda.rawText, astB);
    const resBPreview = await executeTurn({
      turnNumber: 1,
      amendment: emenda,
      currentAst: astB,
      operations: interpB.operations,
      interpreterMode: 'deterministic',
    });
    const refToApprove = resBPreview.snapshot!.affectedReferences.find(
      (r) => r.reason === 'renumbered' && r.matchedText === 'art. 3º'
    )!;

    const resB = await executeTurn({
      turnNumber: 1,
      amendment: emenda,
      currentAst: astB,
      operations: [
        ...interpB.operations,
        {
          id: 'op_approve_ref_1',
          type: 'adjust_reference',
          targetNodeId: refToApprove.sourceNodeId,
          targetSubstring: refToApprove.matchedText,
          replacementSubstring: refToApprove.suggestedText,
          approvedReferenceAdjustment: true,
          proposedBy: 'manual',
          reason: 'Ajuste de remissão aprovado pelo operador.',
        },
      ],
      interpreterMode: 'deterministic',
    });

    expect(resB.ok).toBe(true);
    const snapB = resB.snapshot!;
    const textB = serializeAst(snapB.astAfter);
    expect(textB).toContain(
      'Art. 5º O descumprimento do prazo previsto no art. 4º sujeita o responsável a advertência.'
    );
    expect(snapB.referenceAdjustments).toHaveLength(1);
    expect(snapB.referenceAdjustments?.[0].fromText).toBe('art. 3º');
    expect(snapB.referenceAdjustments?.[0].toText).toBe('art. 4º');

    const reportB = await generateQualityReport({
      initialText: billWithRef,
      finalAst: snapB.astAfter,
      turns: [snapB],
    });
    expect(reportB.findings.some((f) => f.ruleId === 'LC95-ART11-REMISSAO-DESLOCADA')).toBe(false);
    expect(reportB.certificate.passed).toBe(true);
    expect(reportB.certificate.externalWordsCount).toBe(0);
    expect(reportB.certificate.referenceAdjustments).toHaveLength(1);
  });

  it('não duplica rótulo (§ 4º ou Art. 3º) quando insert_after/insert_before recebe newLabel e newText iniciando pelo mesmo rótulo', async () => {
    const billWithAlt = `PROJETO DE LEI Nº 3.272, DE 2024

Altera a Lei nº 10.826, de 22 de dezembro de 2003.

O CONGRESSO NACIONAL decreta:

Art. 1º A Lei nº 10.826, de 22 de dezembro de 2003, passa a vigorar com as seguintes alterações:
"Art. 10. O porte de arma de fogo de uso permitido será autorizado pela Polícia Federal.
§ 3º Aplicam-se as restrições previstas em regulamento. (NR)"

Art. 2º Esta Lei entra em vigor na data de sua publicação.`;

    const emenda = {
      id: 'em-par4',
      label: 'Emenda 1',
      rawText: `Insira-se o seguinte § 4º no art. 10 da Lei nº 10.826, de 22 de dezembro de 2003, na forma do art. 1º do Projeto de Lei nº 3.272, de 2024:
“Art. 10. ...................................................................
§ 4º Revogada a medida protetiva de urgência, cessará a autorização excepcional de porte de arma de fogo prevista neste artigo, permanecendo assegurado o exercício da posse da arma de fogo nos termos desta Lei.” (NR)`,
    };

    const ast = parseLegislativeText(billWithAlt);
    const par3 = flattenAst(ast).find((n) => n.normalizedKey === 'art.1.alt.art.10.par.3')!;
    expect(par3).toBeDefined();

    const res = await executeTurn({
      turnNumber: 1,
      amendment: emenda,
      currentAst: ast,
      operations: [
        {
          id: 'op_llm_par4',
          type: 'insert_after',
          targetNodeId: par3.id,
          newLabel: '§ 4º',
          newText:
            '§ 4º Revogada a medida protetiva de urgência, cessará a autorização excepcional de porte de arma de fogo prevista neste artigo, permanecendo assegurado o exercício da posse da arma de fogo nos termos desta Lei.',
          proposedBy: 'llm_byok',
        },
      ],
      interpreterMode: 'llm_byok',
    });

    expect(res.ok).toBe(true);
    const finalText = serializeAst(res.snapshot!.astAfter);
    expect(finalText).toContain('§ 4º Revogada a medida protetiva de urgência');
    expect(finalText).not.toContain('§ 4º § 4º');

    // Também testa com newLabel "Art. 3º" e newText iniciando por "Art. 3º"
    resetParserIdCounter();
    const ast2 = parseLegislativeText(billWithAlt);
    const art2 = flattenAst(ast2).find((n) => n.normalizedKey === 'art.2')!;
    const emendaArt3 = {
      id: 'em-art3',
      label: 'Emenda Art 3',
      rawText: 'Insira-se o seguinte art. 3º:\nArt. 3º Disposição adicional.',
    };
    const res2 = await executeTurn({
      turnNumber: 1,
      amendment: emendaArt3,
      currentAst: ast2,
      operations: [
        {
          id: 'op_llm_art3',
          type: 'insert_before',
          targetNodeId: art2.id,
          newLabel: 'Art. 3º',
          newText: 'Art. 3º Disposição adicional.',
          proposedBy: 'llm_byok',
        },
      ],
      interpreterMode: 'llm_byok',
    });
    expect(res2.ok).toBe(true);
    const final2 = serializeAst(res2.snapshot!.astAfter);
    expect(final2).toContain('Art. 3º Disposição adicional.');
    expect(final2).not.toContain('Art. 3º Art. 3º');
  });

  it('PL 3.272/2024: move aspas e "(NR)" do § 3º para o novo § 4º e reconhece Art. 2º como vigência sem exigir (NR)', async () => {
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

    const emenda1 = {
      id: 'amend_1796845492630_1',
      label: 'Emenda 1',
      rawText: `Insira-se o seguinte § 4º no art. 10 da Lei nº 10.826, de 22 de dezembro de 2003, na forma do art. 1º do Projeto de Lei nº 3.272, de 2024:
“Art. 10. ...........................................................................
...........................................................................................
§ 4º Revogada a medida protetiva de urgência, cessará a autorização excepcional de porte de arma de fogo prevista neste artigo, permanecendo assegurado o exercício da posse da arma de fogo nos termos desta Lei.” (NR)`,
    };

    const ast = parseLegislativeText(pl3272);
    const par3 = flattenAst(ast).find((n) => n.normalizedKey === 'art.1.alt.art.10.par.3')!;
    expect(par3).toBeDefined();

    const res = await executeTurn({
      turnNumber: 1,
      amendment: emenda1,
      currentAst: ast,
      operations: [
        {
          id: 'op_llm_1_1',
          type: 'insert_after',
          targetNodeId: par3.id,
          newLabel: '§ 4º',
          newText:
            '§ 4º Revogada a medida protetiva de urgência, cessará a autorização excepcional de porte de arma de fogo prevista neste artigo, permanecendo assegurado o exercício da posse da arma de fogo nos termos desta Lei.',
          proposedBy: 'llm_byok',
        },
      ],
      interpreterMode: 'llm_byok',
    });

    expect(res.ok).toBe(true);
    const snap = res.snapshot!;
    const finalText = serializeAst(snap.astAfter);

    expect(finalText).toContain('ressalvando-se a idade mínima de 18 anos.');
    expect(finalText).not.toContain('ressalvando-se a idade mínima de 18 anos.” (NR)');
    expect(finalText).toContain('nos termos desta Lei.” (NR)');
    expect(finalText).not.toContain('§ 4º § 4º');

    const report = await generateQualityReport({
      initialText: pl3272,
      finalAst: snap.astAfter,
      turns: [snap],
    });

    expect(report.summary.errors).toBe(0);
    expect(report.findings.some((f) => f.ruleId === 'LC95-ART8-VIGENCIA' && f.severity === 'ok')).toBe(true);
    expect(report.findings.some((f) => f.ruleId === 'LC95-ART12-FECHAMENTO-POSICAO')).toBe(false);
    expect(report.findings.some((f) => f.nodeLabel === 'Art. 2º' && f.ruleId.includes('NR'))).toBe(false);
    expect(report.certificate.passed).toBe(true);
    expect(report.certificate.externalWordsCount).toBe(0);
    expect(report.certificate.status).toBe('strict_verbatim');
  });

  it('interpreta e executa no modo offline "Suprimam-se os arts. 3º e 4º ..., renumerando-se o artigo subsequente" (PL 1.799/2025)', async () => {
    const pl1799 = `PROJETO DE LEI Nº 1.799, DE 2025

Dispõe sobre medidas de incentivo à pesquisa científica regional.

O CONGRESSO NACIONAL decreta:

Art. 1º Esta Lei estabelece diretrizes de apoio à pesquisa científica.

Art. 2º Os órgãos competentes observarão os prazos previstos no art. 5º desta Lei.

Art. 3º Fica instituído o fundo setorial provisório de custeio.

Art. 4º O regulamento disporá sobre a gestão do fundo de que trata o art. 3º desta Lei.

Art. 5º Esta Lei entra em vigor na data de sua publicação.`;

    const emendaCasCe = {
      id: 'emenda-cas-ce-1',
      label: 'Emenda nº 1 - CAS/CE',
      rawText: `Emenda nº 1 - CAS/CE
Suprimam-se os arts. 3º e 4º do PL nº 1.799, de 2025, renumerando-se o artigo subsequente.`,
    };

    const ast = parseLegislativeText(pl1799);
    const interp = interpretAmendmentDeterministic(emendaCasCe.rawText, ast);
    expect(interp.requiresManualReview).toBe(false);
    expect(interp.operations.map((o) => o.type)).toEqual([
      'delete_node',
      'delete_node',
      'renumber_siblings',
    ]);

    const res = await executeTurn({
      turnNumber: 1,
      amendment: emendaCasCe,
      currentAst: ast,
      operations: interp.operations,
      interpreterMode: 'deterministic',
    });

    expect(res.ok).toBe(true);
    const snap = res.snapshot!;
    const finalText = serializeAst(snap.astAfter);

    expect(finalText).not.toContain('fundo setorial provisório');
    expect(finalText).not.toContain('gestão do fundo');
    expect(finalText).toContain('Art. 3º Esta Lei entra em vigor na data de sua publicação.');

    // Remissão originada no Art. 4º (também excluído no mesmo turno) não deve poluir os alertas,
    // mantendo apenas a remissão remanescente no Art. 2º ao antigo art. 5º renumerado para art. 3º.
    expect(snap.affectedReferences.some((r) => r.referencedKey === 'art.3')).toBe(false);
    expect(
      snap.affectedReferences.some(
        (r) =>
          r.reason === 'renumbered' &&
          r.referencedKey === 'art.5' &&
          r.suggestedText === 'art. 3º'
      )
    ).toBe(true);

    const report = await generateQualityReport({
      initialText: pl1799,
      finalAst: snap.astAfter,
      turns: [snap],
      allowedRenumberedLabels: res.renumberedLabels,
    });
    expect(
      report.findings.some((f) => f.ruleId === 'LC95-ART10-SEQ-ARTIGO' && f.severity === 'ok')
    ).toBe(true);
    expect(
      report.findings.some((f) => f.ruleId === 'LC95-ART10-SEQ-ARTIGO' && f.severity !== 'ok')
    ).toBe(false);
    expect(report.certificate.passed).toBe(true);
    expect(report.certificate.externalWordsCount).toBe(0);
  });

  it('interpreta no modo offline intervalos, parágrafos/incisos/alíneas no plural, justificação anexa e aborta se faltar alvo', async () => {
    const bill = `PROJETO DE LEI Nº 1.799, DE 2025

Dispõe sobre normas procedimentais.

O CONGRESSO NACIONAL decreta:

Art. 1º O processo observará:
I – transparência;
II – celeridade;
III – eficiência, compreendendo:
a) registro digital;
b) intimação eletrônica;
c) arquivamento público.
§ 1º Primeiro parágrafo.
§ 2º Segundo parágrafo.
§ 3º Terceiro parágrafo.

Art. 2º Segunda regra.

Art. 3º Terceira regra.

Art. 4º Quarta regra.

Art. 5º Esta Lei entra em vigor na data de sua publicação.`;

    const ast = parseLegislativeText(bill);

    // 1) Intervalo de artigos com renumeração ("arts. 2º a 4º")
    const rangeInterp = interpretAmendmentDeterministic(
      'Suprimam-se os arts. 2º a 4º do PL nº 1.799, de 2025, renumerando-se os demais.',
      ast
    );
    expect(rangeInterp.requiresManualReview).toBe(false);
    expect(rangeInterp.operations.map((o) => o.type)).toEqual([
      'delete_node',
      'delete_node',
      'delete_node',
      'renumber_siblings',
    ]);
    const rangeExec = await executeTurn({
      turnNumber: 1,
      amendment: {
        id: 'e-range',
        label: 'Intervalo',
        rawText: 'Suprimam-se os arts. 2º a 4º do PL nº 1.799, de 2025, renumerando-se os demais.',
      },
      currentAst: ast,
      operations: rangeInterp.operations,
      interpreterMode: 'deterministic',
    });
    expect(rangeExec.ok).toBe(true);
    expect(serializeAst(rangeExec.snapshot!.astAfter)).toContain(
      'Art. 2º Esta Lei entra em vigor na data de sua publicação.'
    );

    // 2) Parágrafos no plural convertendo § 3º remanescente em Parágrafo único.
    const parInterp = interpretAmendmentDeterministic(
      'Suprimam-se os §§ 1º e 2º do art. 1º, renumerando-se o § 3º como parágrafo único.',
      ast
    );
    expect(parInterp.requiresManualReview).toBe(false);
    expect(parInterp.operations.map((o) => o.type)).toEqual([
      'delete_node',
      'delete_node',
      'renumber_siblings',
    ]);
    const parExec = await executeTurn({
      turnNumber: 1,
      amendment: {
        id: 'e-par',
        label: 'Parágrafos',
        rawText: 'Suprimam-se os §§ 1º e 2º do art. 1º, renumerando-se o § 3º como parágrafo único.',
      },
      currentAst: ast,
      operations: parInterp.operations,
      interpreterMode: 'deterministic',
    });
    expect(parExec.ok).toBe(true);
    expect(serializeAst(parExec.snapshot!.astAfter)).toContain('Parágrafo único. Terceiro parágrafo.');

    // 3) Incisos no plural com renumeração do inciso III -> I
    const incInterp = interpretAmendmentDeterministic(
      'Suprimam-se os incisos I e II do art. 1º, renumerando-se o inciso subsequente.',
      ast
    );
    expect(incInterp.requiresManualReview).toBe(false);
    expect(incInterp.operations.map((o) => o.type)).toEqual([
      'delete_node',
      'delete_node',
      'renumber_siblings',
    ]);
    const incExec = await executeTurn({
      turnNumber: 1,
      amendment: {
        id: 'e-inc',
        label: 'Incisos',
        rawText: 'Suprimam-se os incisos I e II do art. 1º, renumerando-se o inciso subsequente.',
      },
      currentAst: ast,
      operations: incInterp.operations,
      interpreterMode: 'deterministic',
    });
    expect(incExec.ok).toBe(true);
    expect(serializeAst(incExec.snapshot!.astAfter)).toContain('I – eficiência, compreendendo:');

    // 4) Alíneas no plural ("a" e "b" do inciso III do art. 1º)
    const aliInterp = interpretAmendmentDeterministic(
      'Suprimam-se as alíneas "a" e "b" do inciso III do art. 1º.',
      ast
    );
    expect(aliInterp.requiresManualReview).toBe(false);
    expect(aliInterp.operations.map((o) => o.targetDescription)).toEqual(['a)', 'b)']);

    // 5) Referências repetidas + JUSTIFICAÇÃO: anexa não quebra a supressão
    const withJustInterp = interpretAmendmentDeterministic(
      `Suprimam-se o art. 3º e o art. 4º.\n\nJUSTIFICAÇÃO:\nO art. 2º e o art. 5º permanecem íntegros.`,
      ast
    );
    expect(withJustInterp.requiresManualReview).toBe(false);
    expect(withJustInterp.operations.map((o) => o.targetDescription)).toEqual([
      'Art. 3º',
      'Art. 4º',
    ]);

    // 6) Alvo parcialmente inexistente -> não gera supressão parcial
    const partialMissing = interpretAmendmentDeterministic(
      'Suprimam-se os arts. 3º e 99º do PL nº 1.799, de 2025.',
      ast
    );
    expect(partialMissing.requiresManualReview).toBe(true);
    expect(partialMissing.operations).toHaveLength(0);
  });

  it('interpreta exclusão e substituição de expressão em ordem invertida sem apagar o dispositivo inteiro e limpa vírgula órfã', async () => {
    const plEmenta = `PROJETO DE LEI Nº 1.799, DE 2025

Institui o Dia Nacional de Valorização e Reconhecimento do Serviço Social do Comércio (Sesc) e do Serviço Nacional de Aprendizagem Comercial (Senac), e dá outras providências.

O CONGRESSO NACIONAL decreta:

Art. 1º Esta Lei institui o fundo provisório do Dia Nacional.

Art. 2º Aplica-se prazo provisório.
§ 1º Regra geral.
§ 2º O órgão responderá no prazo de trinta dias.

Art. 3º Fica o regulamento responsável pelo prazo de trinta dias.

Art. 4º Esta Lei entra em vigor na data de sua publicação.`;

    const ast = parseLegislativeText(plEmenta);

    // Caso exato da Emenda nº 2 - CE
    const emenda2 = {
      id: 'emenda-ce-2',
      label: 'Emenda nº 2 - CE',
      rawText:
        'Exclua-se da ementa do Projeto de Lei nº 1.799, de 2025, a expressão “e dá outras providências”.',
    };
    const interp = interpretAmendmentDeterministic(emenda2.rawText, ast);
    expect(interp.requiresManualReview).toBe(false);
    expect(interp.operations).toHaveLength(1);
    expect(interp.operations[0].type).toBe('replace_substring');
    expect(interp.operations[0].targetSubstring).toBe('e dá outras providências');
    expect(interp.operations[0].replacementSubstring).toBe('');

    const exec = await executeTurn({
      turnNumber: 1,
      amendment: emenda2,
      currentAst: ast,
      operations: interp.operations,
      interpreterMode: 'deterministic',
    });
    expect(exec.ok).toBe(true);
    const serialized = serializeAst(exec.snapshot!.astAfter);
    expect(serialized).toContain(
      'Institui o Dia Nacional de Valorização e Reconhecimento do Serviço Social do Comércio (Sesc) e do Serviço Nacional de Aprendizagem Comercial (Senac).'
    );
    expect(serialized).not.toContain(',.');
    expect(serialized).not.toContain('e dá outras providências');

    const report = await generateQualityReport({
      initialText: plEmenta,
      finalAst: exec.snapshot!.astAfter,
      turns: [exec.snapshot!],
    });
    expect(report.certificate.passed).toBe(true);
    expect(report.certificate.externalWordsCount).toBe(0);

    // Substituição em ordem invertida com "pela expressão"
    const subInv = interpretAmendmentDeterministic(
      'Substitua-se, no § 2º do art. 2º do PL nº 1.799, de 2025, a expressão "trinta dias" pela expressão "sessenta dias".',
      ast
    );
    expect(subInv.requiresManualReview).toBe(false);
    expect(subInv.operations).toHaveLength(1);
    expect(subInv.operations[0].type).toBe('replace_substring');
    expect(subInv.operations[0].targetDescription).toBe('§ 2º');
    expect(subInv.operations[0].targetSubstring).toBe('trinta dias');
    expect(subInv.operations[0].replacementSubstring).toBe('sessenta dias');

    // Exclusão em múltiplos alvos coordenados ("da ementa e do art. 1º")
    const multiExpr = interpretAmendmentDeterministic(
      'Exclua-se da ementa e do art. 1º a expressão "Nacional".',
      ast
    );
    expect(multiExpr.requiresManualReview).toBe(false);
    expect(multiExpr.operations.map((o) => o.targetDescription)).toEqual(['Ementa', 'Art. 1º']);
    expect(multiExpr.operations.every((o) => o.type === 'replace_substring')).toBe(true);

    // Blindagem da Regra 3: se um comando citar expressão com aspas e não casar na Regra 2,
    // nunca deve virar delete_node do dispositivo inteiro.
    const malformedExpr = interpretAmendmentDeterministic(
      'Exclua-se do art. 99º a expressão "não existe".',
      ast
    );
    expect(malformedExpr.requiresManualReview).toBe(true);
    expect(malformedExpr.operations).toHaveLength(0);

    // Simulação do caso vindo via LLM em que targetSubstring englobou espaço + ponto final (" e dá outras providências.")
    const ementaNode = flattenAst(ast).find((n) => n.type === 'ementa')!;
    const llmPeriodExec = await executeTurn({
      turnNumber: 1,
      amendment: emenda2,
      currentAst: ast,
      operations: [
        {
          id: 'op_llm_ementa_period',
          type: 'replace_substring',
          targetNodeId: ementaNode.id,
          targetSubstring: ' e dá outras providências.',
          replacementSubstring: '',
          proposedBy: 'llm_byok',
        },
      ],
      interpreterMode: 'llm_byok',
    });
    expect(llmPeriodExec.ok).toBe(true);
    const llmSerialized = serializeAst(llmPeriodExec.snapshot!.astAfter);
    expect(llmSerialized).toContain(
      'Institui o Dia Nacional de Valorização e Reconhecimento do Serviço Social do Comércio (Sesc) e do Serviço Nacional de Aprendizagem Comercial (Senac).'
    );
    expect(llmSerialized).not.toContain('(Senac),');
    expect(llmSerialized).not.toContain('..');

    // Suprimir frase inteira após ponto não deve duplicar o ponto final
    const twoSentenceAst = parseLegislativeText(`PROJETO DE LEI Nº 1, DE 2026

Ementa teste.

O CONGRESSO NACIONAL decreta:

Art. 1º Fica criado o fundo. O prazo é dez dias.

Art. 2º Esta Lei entra em vigor na data de sua publicação.`);
    const art1Two = flattenAst(twoSentenceAst).find((n) => n.normalizedKey === 'art.1')!;
    const twoSentenceExec = await executeTurn({
      turnNumber: 1,
      amendment: {
        id: 'e-sent',
        label: 'E-sent',
        rawText: 'Suprima-se do art. 1º a frase "O prazo é dez dias.".',
      },
      currentAst: twoSentenceAst,
      operations: [
        {
          id: 'op_sent_del',
          type: 'replace_substring',
          targetNodeId: art1Two.id,
          targetSubstring: ' O prazo é dez dias.',
          replacementSubstring: '',
          proposedBy: 'llm_byok',
        },
      ],
      interpreterMode: 'llm_byok',
    });
    expect(twoSentenceExec.ok).toBe(true);
    expect(serializeAst(twoSentenceExec.snapshot!.astAfter)).toContain(
      'Art. 1º Fica criado o fundo.\n'
    );
    expect(serializeAst(twoSentenceExec.snapshot!.astAfter)).not.toContain('..');
  });

  it('PL 3.630/2025: interpreta 100% offline acréscimos fora de ordem em bloco alterador com envelope pontilhado (V depois IV -> III, IV, V)', async () => {
    const pl3630 = `PROJETO DE LEI Nº 3.630, DE 2025

Altera a Lei nº 13.709, de 14 de agosto de 2018 (Lei Geral de Proteção de Dados Pessoais).

O CONGRESSO NACIONAL decreta:

Art. 1º Esta Lei altera a Lei nº 13.709, de 14 de agosto de 2018.

Art. 2º O art. 7º da Lei nº 13.709, de 14 de agosto de 2018, passa a vigorar com as seguintes alterações:
“Art. 7º ..................................................................................
...........................................................................................
§ 8º O tratamento de dados pessoais de crianças e adolescentes observará:
I – a verificação etária proporcional;
II – a proibição de perfilamento comportamental;
III – a transparência em linguagem acessível;
..........................................................................................” (NR)

Art. 3º Esta Lei entra em vigor na data de sua publicação.`;

    const subemenda1 = {
      id: 'sub_1_pl3630',
      label: 'Subemenda 1',
      rawText: `Acrescente-se ao § 8º do art. 7º da Lei no 13.709, de 14 de agosto de 2018, proposto pelo art. 2º do Projeto de Lei no 3.630, de 2025, o seguinte inciso V:
“Art. 7º .............................................................
.....................................................................
§ 8º ................................................................
.....................................................................
V – não exponha, em nenhuma hipótese, dados pessoais, inclusive por meio de imagens e áudios, de crianças e adolescentes.
....................................................................”
(NR)`,
    };

    const subemenda2 = {
      id: 'sub_2_pl3630',
      label: 'Subemenda 2',
      rawText: `Acrescente-se ao § 8º do art. 7º da Lei nº 13.709, de 14 de agosto de 2018, proposto pelo art. 2º do Projeto de Lei nº 3.630, de 2025, o seguinte inciso IV:
“Art. 7º .............................................................
§ 8º ................................................................
IV – o consentimento específico e em destaque de ao menos um dos pais ou do responsável legal;
....................................................................” (NR)`,
    };

    let ast = parseLegislativeText(pl3630);

    // Turno 1: insere inciso V após III (sem precisar de IA)
    const interp1 = interpretAmendmentDeterministic(subemenda1.rawText, ast);
    expect(interp1.requiresManualReview).toBe(false);
    expect(interp1.operations).toHaveLength(1);
    expect(interp1.operations[0].type).toBe('insert_after');
    expect(interp1.operations[0].newNodeType).toBe('inciso');

    const res1 = await executeTurn({
      turnNumber: 1,
      amendment: subemenda1,
      currentAst: ast,
      operations: interp1.operations,
      interpreterMode: 'deterministic',
    });
    expect(res1.ok).toBe(true);
    ast = res1.snapshot!.astAfter;

    const textAfter1 = serializeAst(ast);
    const idx3_t1 = textAfter1.indexOf('III – a transparência em linguagem acessível;');
    const idx5_t1 = textAfter1.indexOf('V – não exponha, em nenhuma hipótese, dados pessoais');
    expect(idx3_t1).toBeGreaterThan(-1);
    expect(idx5_t1).toBeGreaterThan(idx3_t1);
    expect(textAfter1.match(/\(NR\)/g)).toHaveLength(1);

    // Turno 2: insere inciso IV entre III e V por ordem ordinal
    const interp2 = interpretAmendmentDeterministic(subemenda2.rawText, ast);
    expect(interp2.requiresManualReview).toBe(false);
    expect(interp2.operations).toHaveLength(1);
    expect(interp2.operations[0].type).toBe('insert_after');

    const res2 = await executeTurn({
      turnNumber: 2,
      amendment: subemenda2,
      currentAst: ast,
      operations: interp2.operations,
      interpreterMode: 'deterministic',
    });
    expect(res2.ok).toBe(true);
    ast = res2.snapshot!.astAfter;

    const finalText = serializeAst(ast);
    const idxIII = finalText.indexOf('III – a transparência em linguagem acessível;');
    const idxIV = finalText.indexOf('IV – o consentimento específico e em destaque');
    const idxV = finalText.indexOf('V – não exponha, em nenhuma hipótese, dados pessoais');
    expect(idxIII).toBeGreaterThan(-1);
    expect(idxIV).toBeGreaterThan(idxIII);
    expect(idxV).toBeGreaterThan(idxIV);
    expect(finalText.match(/\(NR\)/g)).toHaveLength(1);

    const report = await generateQualityReport({
      initialText: pl3630,
      finalAst: ast,
      turns: [res1.snapshot!, res2.snapshot!],
    });
    expect(report.certificate.passed).toBe(true);
    expect(report.certificate.externalWordsCount).toBe(0);
    expect(report.findings.some((f) => f.ruleId === 'LC95-ART10-SEQ-INCISO')).toBe(false);
  });

  it('PL 3.272/2024 (Ordem B): interpreta 100% offline "Insira-se o seguinte § 4º no art. 10... na forma do art. 1º..."', async () => {
    const pl3272 = `PROJETO DE LEI Nº 3.272, DE 2024
Altera a Lei nº 10.826, de 22 de dezembro de 2003.
O CONGRESSO NACIONAL decreta:
Art. 1º A Lei nº 10.826, de 22 de dezembro de 2003, passa a vigorar com as seguintes alterações:
“Art. 10. ............................................................................
I – demonstrar a sua efetiva necessidade;
§ 3º Aplicam-se as restrições regulamentares.” (NR)
Art. 2º Esta Lei entra em vigor na data de sua publicação.`;

    const emenda = {
      id: 'pl3272_det',
      label: 'Emenda 1',
      rawText: `Insira-se o seguinte § 4º no art. 10 da Lei nº 10.826, de 22 de dezembro de 2003, na forma do art. 1º do Projeto de Lei nº 3.272, de 2024:
“Art. 10. ...........................................................................
...........................................................................................
§ 4º Revogada a medida protetiva de urgência, cessará a autorização excepcional de porte de arma de fogo.” (NR)`,
    };

    const ast = parseLegislativeText(pl3272);
    const interp = interpretAmendmentDeterministic(emenda.rawText, ast);
    expect(interp.requiresManualReview).toBe(false);
    expect(interp.operations).toHaveLength(1);
    expect(interp.operations[0].type).toBe('insert_after');
    expect(interp.operations[0].newNodeType).toBe('paragrafo');

    const res = await executeTurn({
      turnNumber: 1,
      amendment: emenda,
      currentAst: ast,
      operations: interp.operations,
      interpreterMode: 'deterministic',
    });
    expect(res.ok).toBe(true);
    const finalText = serializeAst(res.snapshot!.astAfter);
    expect(finalText).toContain('§ 3º Aplicam-se as restrições regulamentares.');
    expect(finalText).not.toContain('Aplicam-se as restrições regulamentares.” (NR)');
    expect(finalText).toContain('cessará a autorização excepcional de porte de arma de fogo.” (NR)');
  });

  it('suporta insert_first_child em pai sem filhos do mesmo tipo e Dê-se em bloco alterador com envelope pontilhado', async () => {
    const bill = `PROJETO DE LEI Nº 10, DE 2026
Altera a Lei nº 9.999, de 2000.
O CONGRESSO NACIONAL decreta:
Art. 1º A Lei nº 9.999, de 2000, passa a vigorar com as seguintes alterações:
“Art. 5º .............................................................................
§ 1º O regulamento definirá os requisitos do requerimento.” (NR)
Art. 2º Esta Lei entra em vigor na data de sua publicação.`;

    const addEmptyParent = {
      id: 'add_first',
      label: 'Emenda 1',
      rawText: `Acrescente-se ao § 1º do art. 5º da Lei nº 9.999, de 2000, proposto pelo art. 1º do PL nº 10, de 2026, o seguinte inciso I:
“Art. 5º .............................................................................
§ 1º ................................................................................
I – comprovação de residência atualizada.” (NR)`,
    };

    let ast = parseLegislativeText(bill);
    const interpAdd = interpretAmendmentDeterministic(addEmptyParent.rawText, ast);
    expect(interpAdd.requiresManualReview).toBe(false);
    expect(interpAdd.operations[0].type).toBe('insert_first_child');

    const resAdd = await executeTurn({
      turnNumber: 1,
      amendment: addEmptyParent,
      currentAst: ast,
      operations: interpAdd.operations,
      interpreterMode: 'deterministic',
    });
    expect(resAdd.ok).toBe(true);
    ast = resAdd.snapshot!.astAfter;
    const afterAdd = serializeAst(ast);
    expect(afterAdd).toContain('§ 1º O regulamento definirá os requisitos do requerimento.');
    expect(afterAdd).toContain('I – comprovação de residência atualizada.” (NR)');
    expect(afterAdd).not.toContain('requerimento.” (NR)');

    const modEnvelope = {
      id: 'mod_env',
      label: 'Emenda 2',
      rawText: `Dê-se ao inciso I do § 1º do art. 5º da Lei nº 9.999, de 2000, alterado pelo art. 1º do PL nº 10, de 2026, a seguinte redação:
“Art. 5º .............................................................................
§ 1º ................................................................................
I – comprovação de residência atualizada por documento idôneo.” (NR)`,
    };

    const interpMod = interpretAmendmentDeterministic(modEnvelope.rawText, ast);
    expect(interpMod.requiresManualReview).toBe(false);
    expect(interpMod.operations[0].type).toBe('replace_node');

    const resMod = await executeTurn({
      turnNumber: 2,
      amendment: modEnvelope,
      currentAst: ast,
      operations: interpMod.operations,
      interpreterMode: 'deterministic',
    });
    expect(resMod.ok).toBe(true);
    const afterMod = serializeAst(resMod.snapshot!.astAfter);
    expect(afterMod).toContain('I – comprovação de residência atualizada por documento idôneo.” (NR)');
    expect(afterMod.match(/\(NR\)/g)).toHaveLength(1);
  });

  it('guardrails anti-monstro: bloqueia colisão ordinal sem renumeração e desambigua artigos hospedeiros', () => {
    const dualHostBill = `PROJETO DE LEI Nº 50, DE 2026
Altera duas leis distintas.
O CONGRESSO NACIONAL decreta:
Art. 1º A Lei nº 1.111, de 1990, passa a vigorar com a seguinte alteração:
“Art. 7º ..............................................................................
§ 1º Regra da primeira lei:
I – requisito alfa;
II – requisito beta.” (NR)
Art. 2º A Lei nº 2.222, de 2000, passa a vigorar com a seguinte alteração:
“Art. 7º ..............................................................................
§ 1º Regra da segunda lei:
I – critério gama;
II – critério delta.” (NR)
Art. 3º Esta Lei entra em vigor na data de sua publicação.`;

    const ast = parseLegislativeText(dualHostBill);

    // 1. Colisão ordinal: tentar inserir inciso II quando II já existe sem renumerando-se deve ir para revisão manual
    const collisionCmd = `Acrescente-se ao § 1º do art. 7º da Lei nº 2.222, de 2000, proposto pelo art. 2º do PL nº 50, de 2026, o seguinte inciso II:
“Art. 7º ..............................................................................
§ 1º .................................................................................
II – critério duplicado.” (NR)`;
    const collisionInterp = interpretAmendmentDeterministic(collisionCmd, ast);
    expect(collisionInterp.requiresManualReview).toBe(true);
    expect(collisionInterp.operations).toHaveLength(0);

    // 2. Desambiguação de artigo hospedeiro: "proposto pelo art. 2º" deve mirar art.2.alt.art.7, nunca art.1.alt.art.7
    const scopedCmd = `Acrescente-se ao § 1º do art. 7º da Lei nº 2.222, de 2000, proposto pelo art. 2º do PL nº 50, de 2026, o seguinte inciso III:
“Art. 7º ..............................................................................
§ 1º .................................................................................
III – critério épsilon.” (NR)`;
    const scopedInterp = interpretAmendmentDeterministic(scopedCmd, ast);
    expect(scopedInterp.requiresManualReview).toBe(false);
    expect(scopedInterp.operations).toHaveLength(1);
    const targetNode = flattenAst(ast).find((n) => n.id === scopedInterp.operations[0].targetNodeId);
    expect(targetNode?.normalizedKey).toBe('art.2.alt.art.7.par.1.inc.II');
  });

  it('desdobra alteração parcial em artigo de bloco alterador preservando caput pontilhado, incisos e parágrafos anteriores e transferindo (NR)', async () => {
    const pl1159 = `PROJETO DE LEI Nº 1.159, DE 2026
Altera as Leis nº 10.741, de 1º de outubro de 2003 (Estatuto da Pessoa Idosa), e nº 8.078, de 11 de setembro de 1990 (Código de Defesa do Consumidor), para garantir o atendimento presencial e o suporte humano.
O CONGRESSO NACIONAL decreta:
Art. 1º Esta Lei altera as Leis nº 10.741, de 1º de outubro de 2003, e nº 8.078, de 11 de setembro de 1990.
Art. 2º A Lei nº 10.741, de 1º de outubro de 2003, passa a vigorar com as seguintes alterações:
“Art. 10-A. É assegurado à pessoa idosa o direito à acessibilidade nos sistemas de comunicação e sinalização em espaços abertos ao público.”
“Art. 10-B. É assegurado à pessoa idosa o direito de solicitar atendimento presencial e suporte humano para a fruição de serviços essenciais, nos termos do § 2º do art. 6º da Lei nº 8.078, de 11 de setembro de 1990, vedada a extinção desse canal de atendimento ou sua substituição exclusiva por meios digitais ou automatizados.
Parágrafo único. As instituições responsáveis pelos serviços essenciais deverão manter profissional capacitado.”
Art. 5º A Lei nº 8.078, de 11 de setembro de 1990, passa a vigorar com as seguintes alterações:
“Art. 6º .............................................................
XIV – a disponibilização, mediante solicitação, de atendimento presencial e suporte humano na fruição de serviços essenciais.
§ 1º ....................................................................
§ 2º Consideram-se essenciais, para os fins do inciso XIV deste artigo, os serviços bancários e os serviços inerentes à sua consecução, os de saúde, os de previdência social e os de fornecimento de água e de energia elétrica, entre outros que venham a ser definidos em regulamento.” (NR)
Art. 6º Esta Lei entra em vigor após decorridos cento e oitenta dias de sua publicação.`;

    const ast0 = parseLegislativeText(pl1159);

    // Emenda 1: altera § 2º e acrescenta § 3º no art. 6º da Lei 8.078/1990 (na forma do art. 5º), com pontilhados preservando caput, XIV e § 1º
    const emenda1 = {
      id: 'subemenda-1',
      label: 'Subemenda nº 1',
      rawText: `Dê-se ao art. 6º da Lei nº 8.078, de 11 de setembro de 1990, na forma do art. 5º do projeto, a seguinte redação:
“Art. 6º ..............................................................
..........................................................................
§ 2º Consideram-se essenciais, para os fins do inciso XIV deste artigo, os serviços financeiros prestados diretamente ao consumidor por instituições autorizadas a funcionar pelo Banco Central do Brasil, os de saúde, os de previdência social e os de fornecimento de água e de energia elétrica, entre outros que venham a ser definidos em regulamento.
§ 3º O fornecedor que preste serviço essencial exclusivamente por meios digitais poderá cumprir o disposto no inciso XIV deste artigo mediante atendimento humano remoto, gratuito e apto a resolver as demandas do consumidor, desde que o consumidor disponha de alternativa de atendimento presencial para o mesmo serviço junto a outros fornecedores, conforme critérios e condições estabelecidos em regulamento.” (NR)`,
    };

    const interp1 = interpretAmendmentDeterministic(emenda1.rawText, ast0);
    expect(interp1.requiresManualReview).toBe(false);
    expect(interp1.operations).toHaveLength(2);
    expect(interp1.operations[0].type).toBe('replace_node');
    expect(interp1.operations[1].type).toBe('insert_after');

    const turn1 = await executeTurn({
      turnNumber: 1,
      amendment: emenda1,
      currentAst: ast0,
      operations: interp1.operations,
      interpreterMode: 'deterministic',
    });
    expect(turn1.ok).toBe(true);

    const textAfter1 = serializeAst(turn1.snapshot!.astAfter);
    expect(textAfter1).toContain('“Art. 6º .............................................................');
    expect(textAfter1).toContain(
      'XIV – a disponibilização, mediante solicitação, de atendimento presencial e suporte humano na fruição de serviços essenciais.'
    );
    expect(textAfter1).toContain('§ 1º ....................................................................');
    expect(textAfter1).toContain(
      '§ 2º Consideram-se essenciais, para os fins do inciso XIV deste artigo, os serviços financeiros prestados diretamente ao consumidor por instituições autorizadas a funcionar pelo Banco Central do Brasil'
    );
    expect(textAfter1).toContain(
      '§ 3º O fornecedor que preste serviço essencial exclusivamente por meios digitais poderá cumprir o disposto no inciso XIV deste artigo mediante atendimento humano remoto, gratuito e apto a resolver as demandas do consumidor, desde que o consumidor disponha de alternativa de atendimento presencial para o mesmo serviço junto a outros fornecedores, conforme critérios e condições estabelecidos em regulamento.” (NR)'
    );
    expect(textAfter1).not.toContain('Art. 6º § 2º');
    expect(textAfter1).not.toContain('regulamento.” (NR)\n§ 3º');

    // Emenda 2: altera somente o caput do art. 10-B (na forma do art. 2º), preservando o Parágrafo único intacto
    const emenda2 = {
      id: 'subemenda-2',
      label: 'Subemenda nº 2',
      rawText: `Dê-se ao caput do art. 10-B da Lei nº 10.741, de 1º de outubro de 2003, na forma do art. 2º do projeto, a seguinte redação:
“Art. 10-B. É assegurado à pessoa idosa o direito de solicitar atendimento presencial e suporte humano para a fruição de serviços essenciais, nos termos dos §§ 2º e 3º do art. 6º da Lei nº 8.078, de 11 de setembro de 1990, vedada a extinção desse canal de atendimento ou sua substituição exclusiva por meios digitais ou automatizados, ressalvado o disposto no § 3º do art. 6º da referida Lei.
................................................................................” (NR)`,
    };

    const interp2 = interpretAmendmentDeterministic(emenda2.rawText, turn1.snapshot!.astAfter);
    expect(interp2.requiresManualReview).toBe(false);
    expect(interp2.operations).toHaveLength(1);
    expect(interp2.operations[0].type).toBe('replace_node');

    const turn2 = await executeTurn({
      turnNumber: 2,
      amendment: emenda2,
      currentAst: turn1.snapshot!.astAfter,
      operations: interp2.operations,
      interpreterMode: 'deterministic',
    });
    expect(turn2.ok).toBe(true);

    const textAfter2 = serializeAst(turn2.snapshot!.astAfter);
    expect(textAfter2).toContain('ressalvado o disposto no § 3º do art. 6º da referida Lei.');
    expect(textAfter2).toContain(
      'Parágrafo único. As instituições responsáveis pelos serviços essenciais deverão manter profissional capacitado.”'
    );

    const report = await generateQualityReport({
      initialText: pl1159,
      finalAst: turn2.snapshot!.astAfter,
      turns: [turn1.snapshot!, turn2.snapshot!],
    });
    expect(report.certificate.passed).toBe(true);
    expect(report.certificate.externalWordsCount).toBe(0);
    expect(
      report.findings.some(
        (f) => f.ruleId === 'LC95-ART12-IIID-NR-AUSENTE' && /Art\. 10-[AB]/.test(f.nodeLabel ?? '')
      )
    ).toBe(false);
  });

  it('bloqueia substituição estruturalmente incompatível (ex.: substituir Art. 6º por texto iniciado em § 2º)', async () => {
    const ast = parseLegislativeText(`PROJETO DE LEI Nº 10, DE 2026
Ementa teste.
O CONGRESSO NACIONAL decreta:
Art. 1º Texto original do artigo.
Art. 2º Esta Lei entra em vigor na data de sua publicação.`);
    const art1 = flattenAst(ast).find((n) => n.normalizedKey === 'art.1')!;
    const badExec = await executeTurn({
      turnNumber: 1,
      amendment: {
        id: 'em-incompat',
        label: 'Emenda incompatível',
        rawText: '§ 2º Texto de parágrafo aplicado por engano no artigo.',
      },
      currentAst: ast,
      operations: [
        {
          id: 'op-bad',
          type: 'replace_node',
          targetNodeId: art1.id,
          newText: '§ 2º Texto de parágrafo aplicado por engano no artigo.',
          proposedBy: 'manual',
        },
      ],
      interpreterMode: 'manual',
    });
    expect(badExec.ok).toBe(false);
    expect(badExec.error).toContain('Incompatibilidade estrutural');

    // Também bloqueia múltiplos dispositivos irmãos colados em um único replace_node (ex.: LLM enviando § 2º e § 3º juntos no replace_node do § 2º)
    const astWithPars = parseLegislativeText(`PROJETO DE LEI Nº 10, DE 2026
Ementa teste.
O CONGRESSO NACIONAL decreta:
Art. 1º Texto do artigo.
§ 1º Primeiro parágrafo.
§ 2º Segundo parágrafo original.
Art. 2º Esta Lei entra em vigor na data de sua publicação.`);
    const par2 = flattenAst(astWithPars).find((n) => n.normalizedKey === 'art.1.par.2')!;
    const mergedSiblingsText =
      '§ 2º Segundo parágrafo alterado. § 3º Terceiro parágrafo colado por engano.';
    const mergedExec = await executeTurn({
      turnNumber: 1,
      amendment: {
        id: 'em-merged-siblings',
        label: 'Emenda LLM irmãos colados',
        rawText: mergedSiblingsText,
      },
      currentAst: astWithPars,
      operations: [
        {
          id: 'op-merged-siblings',
          type: 'replace_node',
          targetNodeId: par2.id,
          newText: mergedSiblingsText,
          proposedBy: 'llm_byok',
        },
      ],
      interpreterMode: 'llm_byok',
    });
    expect(mergedExec.ok).toBe(false);
    expect(mergedExec.error).toContain('Múltiplos dispositivos detectados');
  });
});
