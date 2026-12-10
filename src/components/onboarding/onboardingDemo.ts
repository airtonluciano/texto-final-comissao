import {
  AmendmentInput,
  ConsolidationSession,
  LegislativeNode,
  QualityReport,
} from '../../core/ast/types';
import {
  cloneAst,
  flattenAst,
  parseLegislativeText,
} from '../../core/ast/parser';
import { generateQualityReport } from '../../core/auditor/lc95Auditor';
import { executeTurn } from '../../core/engine/turnEngine';
import { interpretAmendmentDeterministic } from '../../core/interpreter/deterministicInterpreter';

export type OnboardingDemoStage =
  | 'intake'
  | 'turns_t1'
  | 'turns_t2'
  | 'report_text'
  | 'report_audit'
  | 'report_export';

export interface OnboardingDemoData {
  title: string;
  initialText: string;
  amendments: AmendmentInput[];
  turnsSessionT1: ConsolidationSession;
  turnsSessionT2: ConsolidationSession;
  finalSession: ConsolidationSession;
  finalReport: QualityReport;
}

const DEMO_TITLE =
  'PL nº 123, de 2026 — Política Nacional de Bibliotecas Comunitárias Digitais';

const DEMO_INITIAL_TEXT = `Projeto de Lei nº 123, de 2026

Institui a Política Nacional de Bibliotecas Comunitárias Digitais e dá outras providências.

O CONGRESSO NACIONAL decreta:

Art. 1º Fica instituída a Política Nacional de Bibliotecas Comunitárias Digitais, integrada ao SNBC, com o objetivo de ampliar o acesso à leitura e à inclusão informacional.

Art. 2º São eixos estruturantes da Política de que trata esta Lei:
I – a implantação de acervos digitais acessíveis em áreas periféricas e rurais;
II – a formação de leitores em espaços comunitários;
III – a integração tecnológica entre bibliotecas públicas e escolares.

Art. 3º As despesas decorrentes da execução desta Lei correrão à conta das dotações orçamentárias próprias.

Art. 4º Esta Lei entra em vigor na data de sua publicação.

Art. 5º Revogam-se as disposições em contrário.`;

const DEMO_AMENDMENTS: AmendmentInput[] = [
  {
    id: 'demo_amend_1',
    label: 'Emenda nº 1 - CE',
    rawText: `Dê-se ao inciso II do art. 2º do Projeto de Lei nº 123, de 2026, a seguinte redação:
"II – a capacitação continuada de bibliotecários e mediadores de leitura;"`,
  },
  {
    id: 'demo_amend_2',
    label: 'Emenda nº 2 - CE',
    rawText: `Fica assegurada a participação estudantil nos conselhos gestores locais, mediante inclusão no art. 3º do seguinte dispositivo:
"Parágrafo único. A gestão das bibliotecas comunitárias contará com representantes da comunidade escolar."`,
  },
  {
    id: 'demo_amend_3',
    label: 'Emenda nº 3 - CE',
    rawText: 'Suprima-se o inciso II do art. 2º do Projeto de Lei nº 123, de 2026.',
  },
];

let cachedDemoPromise: Promise<OnboardingDemoData> | null = null;

async function computeOnboardingDemoData(): Promise<OnboardingDemoData> {
  const initialAst: LegislativeNode[] = parseLegislativeText(DEMO_INITIAL_TEXT, 'demo_initial', 0);
  const now = new Date().toISOString();

  // Turno 1: comando canônico resolvido pelo interpretador determinístico offline
  const interp1 = interpretAmendmentDeterministic(DEMO_AMENDMENTS[0].rawText, initialAst);
  if (interp1.requiresManualReview || interp1.operations.length === 0) {
    throw new Error('Falha inesperada ao interpretar Turno 1 da demonstração.');
  }

  const res1 = await executeTurn({
    turnNumber: 1,
    amendment: DEMO_AMENDMENTS[0],
    currentAst: initialAst,
    operations: interp1.operations,
    interpreterMode: 'deterministic',
  });
  if (!res1.ok || !res1.snapshot) {
    throw new Error(res1.error ?? 'Falha ao executar Turno 1 da demonstração.');
  }
  const turn1Snapshot = res1.snapshot;
  const afterTurn1Ast = turn1Snapshot.astAfter;

  // Turno 2: emenda com redação livre (alerta de modo manual na Mesa de Turnos),
  // consolidada para o Passo 3 simulando o Mapeador Manual Assistido sob a Trava Verbatim
  const art3Node = flattenAst(afterTurn1Ast).find((n) => n.normalizedKey === 'art.3');
  if (!art3Node) {
    throw new Error('Art. 3º não encontrado na demonstração.');
  }

  const res2 = await executeTurn({
    turnNumber: 2,
    amendment: DEMO_AMENDMENTS[1],
    currentAst: afterTurn1Ast,
    operations: [
      {
        id: 'op_demo_manual_2',
        type: 'insert_first_child',
        targetNodeId: art3Node.id,
        targetDescription: 'Dentro de Art. 3º (Parágrafo único)',
        newNodeType: 'paragrafo',
        newText:
          'Parágrafo único. A gestão das bibliotecas comunitárias contará com representantes da comunidade escolar.',
        proposedBy: 'manual',
        confidence: 1,
        reason: 'Inclusão mapeada no Mapeador Manual Assistido.',
      },
    ],
    interpreterMode: 'manual',
    note: 'Aplicada via Mapeador Manual Assistido (100% verbatim).',
  });
  if (!res2.ok || !res2.snapshot) {
    throw new Error(res2.error ?? 'Falha ao executar Turno 2 da demonstração.');
  }
  const turn2Snapshot = res2.snapshot;
  const afterTurn2Ast = turn2Snapshot.astAfter;

  // Turno 3: emenda conflitante marcada como Prejudicada
  const res3 = await executeTurn({
    turnNumber: 3,
    amendment: DEMO_AMENDMENTS[2],
    currentAst: afterTurn2Ast,
    operations: [
      {
        id: 'op_demo_prej_3',
        type: 'mark_prejudicada',
        proposedBy: 'manual',
        reason:
          'Prejudicada pela aprovação da Emenda nº 1 - CE, que deu nova redação ao inciso II do art. 2º.',
      },
    ],
    interpreterMode: 'manual',
    note: 'Prejudicada em virtude da aprovação da Emenda nº 1 - CE.',
  });
  if (!res3.ok || !res3.snapshot) {
    throw new Error(res3.error ?? 'Falha ao executar Turno 3 da demonstração.');
  }
  const turn3Snapshot = res3.snapshot;
  const afterTurn3Ast = turn3Snapshot.astAfter;

  const turnsSessionT1: ConsolidationSession = {
    version: '1.0.0',
    id: 'demo_session_t1',
    title: DEMO_TITLE,
    createdAt: now,
    updatedAt: now,
    initialText: DEMO_INITIAL_TEXT,
    initialAst: cloneAst(initialAst),
    amendments: DEMO_AMENDMENTS,
    turns: [],
    postTurnsAst: cloneAst(initialAst),
    finalRevisions: [],
    dismissedAlerts: [],
    currentAst: cloneAst(initialAst),
  };

  const turnsSessionT2: ConsolidationSession = {
    version: '1.0.0',
    id: 'demo_session_t2',
    title: DEMO_TITLE,
    createdAt: now,
    updatedAt: now,
    initialText: DEMO_INITIAL_TEXT,
    initialAst: cloneAst(initialAst),
    amendments: DEMO_AMENDMENTS,
    turns: [turn1Snapshot],
    postTurnsAst: cloneAst(afterTurn1Ast),
    finalRevisions: [],
    dismissedAlerts: [],
    currentAst: cloneAst(afterTurn1Ast),
  };

  const allTurns = [turn1Snapshot, turn2Snapshot, turn3Snapshot];
  const finalSession: ConsolidationSession = {
    version: '1.0.0',
    id: 'demo_session_final',
    title: DEMO_TITLE,
    createdAt: now,
    updatedAt: now,
    initialText: DEMO_INITIAL_TEXT,
    initialAst: cloneAst(initialAst),
    amendments: DEMO_AMENDMENTS,
    turns: allTurns,
    postTurnsAst: cloneAst(afterTurn3Ast),
    finalRevisions: [],
    dismissedAlerts: [],
    currentAst: cloneAst(afterTurn3Ast),
  };

  const finalReport = await generateQualityReport({
    initialText: DEMO_INITIAL_TEXT,
    finalAst: afterTurn3Ast,
    turns: allTurns,
    postTurnsAst: afterTurn3Ast,
  });

  return {
    title: DEMO_TITLE,
    initialText: DEMO_INITIAL_TEXT,
    amendments: DEMO_AMENDMENTS,
    turnsSessionT1,
    turnsSessionT2,
    finalSession,
    finalReport,
  };
}

export function buildOnboardingDemoData(): Promise<OnboardingDemoData> {
  if (!cachedDemoPromise) {
    cachedDemoPromise = computeOnboardingDemoData().catch((err) => {
      cachedDemoPromise = null;
      throw err;
    });
  }
  return cachedDemoPromise;
}
