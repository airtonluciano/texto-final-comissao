export const ONBOARDING_STORAGE_KEY = 'onboarding.v1.concluido';

export type OnboardingIconKey =
  | 'scale'
  | 'file-input'
  | 'layers'
  | 'key-round'
  | 'file-check'
  | 'download'
  | 'wifi-off';

export interface OnboardingStep {
  id: string;
  stepNumber: number;
  badge: string;
  title: string;
  summary: string;
  highlights: string[];
  tip?: string;
  iconKey: OnboardingIconKey;
  targetSelector?: string;
  actionId?: 'open_llm_modal';
  actionLabel?: string;
}

export const ONBOARDING_STEPS: readonly OnboardingStep[] = [
  {
    id: 'welcome-verbatim',
    stepNumber: 1,
    badge: 'Princípio Fundamental',
    title: 'Construtor de Texto Final e Fidelidade Literal',
    summary:
      'Consolide proposições legislativas a partir de um texto inicial e de emendas aprovadas, em turnos, com estrito cumprimento à LC nº 95/1998.',
    highlights: [
      'Trava Verbatim absoluta: nenhuma palavra é inventada ou alterada externamente (0 palavras externas garantidas).',
      'Toda alteração fica registrada com proveniência, diff palavra a palavra e hashes SHA-256.',
      'Fluxo em 3 passos: Entrada → Mesa de Turnos → Texto Final & Qualidade.',
    ],
    tip: 'Use os botões do cabeçalho ou as setas do teclado (← / →) para navegar pelo tour. Pressione Esc para fechar.',
    iconKey: 'scale',
    targetSelector: '[data-onboarding="brand"]',
  },
  {
    id: 'step-1-intake',
    stepNumber: 2,
    badge: 'Passo 1 de 3',
    title: 'Texto Inicial e Emendas Aprovadas',
    summary:
      'Carregue o texto inicial da proposição e a fila de emendas aprovadas nos formatos mais usados nas comissões.',
    highlights: [
      'Texto inicial: cole o texto ou importe .txt, .docx (descartando tudo após JUSTIFICAÇÃO) ou pacote estruturado LexML (.zip / .zip.zip / .xml).',
      'Emendas: cole cada emenda ou importe .txt e arquivos do Editor de Emendas (ETA) em .pdf (com XML embutido) ou .xml.',
      'Também é possível retomar uma sessão anterior importando o arquivo .json exportado.',
    ],
    tip: 'Quando importar LexML (.zip/.xml) com emendas ETA em PDF/XML, o aplicativo valida automaticamente se a emenda corresponde à proposição inicial.',
    iconKey: 'file-input',
    targetSelector: '[data-onboarding="step-intake"]',
  },
  {
    id: 'step-2-turns',
    stepNumber: 3,
    badge: 'Passo 2 de 3',
    title: 'Mesa de Turnos: Uma Emenda por Vez',
    summary:
      'Processe as emendas sequencialmente, conferindo na hora a prévia das alterações e a Trava Verbatim antes de confirmar.',
    highlights: [
      'Cada turno mostra as operações propostas, o diff palavra a palavra e a árvore atualizada da proposição.',
      'Emendas incompatíveis ou superadas podem ser marcadas como "Prejudicada" mantendo histórico íntegro, e você pode voltar (rollback) para qualquer turno anterior.',
      'Se o interpretador offline exibir o alerta amarelo de "modo manual", significa que o padrão redacional exige mapeamento manual ou apoio opcional de IA.',
    ],
    iconKey: 'layers',
    targetSelector: '[data-onboarding="step-turns"]',
  },
  {
    id: 'byok-and-manual',
    stepNumber: 4,
    badge: 'Modo Híbrido Seguro',
    title: 'Mapeador Manual Assistido e Conector LLM (BYOK)',
    summary:
      'Para emendas com redação não canônica, escolha entre o Mapeador Manual Assistido (100% offline) ou um modelo LLM com a sua própria chave.',
    highlights: [
      'Mesmo com LLM ativado (Google Gemini, OpenAI-compatível ou Ollama local), a Trava Verbatim rejeita qualquer saída fora do texto literal da emenda.',
      'Privacidade garantida: sua API Key fica somente em memória RAM durante a aba aberta ou, se preferir, cifrada por PIN no navegador (AES-GCM 256-bit).',
      'Nenhuma chave de API jamais é salva em sessões .json ou enviada a terceiros além do provedor escolhido por você.',
    ],
    tip: 'Você pode usar todo o aplicativo sem configurar nenhuma API Key; o conector LLM é 100% opcional.',
    iconKey: 'key-round',
    targetSelector: '[data-onboarding="btn-llm"]',
    actionId: 'open_llm_modal',
    actionLabel: 'Configurar LLM (BYOK)',
  },
  {
    id: 'step-3-report',
    stepNumber: 5,
    badge: 'Passo 3 de 3',
    title: 'Auditoria Formal e Revisão Final',
    summary:
      'Ao concluir os turnos, analise a qualidade formal do texto consolidado e resolva eventuais pendências antes de exportar.',
    highlights: [
      'Verificação em 3 camadas: articulação, blocos alteradores do art. 12 ((NR), sufixo -A, proibição de renumerar norma alterada), siglas e vigência.',
      'Use o filtro "Alertas & Erros" para focar apenas no que requer atenção.',
      'Correções mecânicas têm prévia em diff; ajustes redacionais pontuais podem ser feitos via edição manual com reauditoria integral automática e certificado SHA-256.',
    ],
    iconKey: 'file-check',
    targetSelector: '[data-onboarding="step-report"]',
  },
  {
    id: 'export-and-autosave',
    stepNumber: 6,
    badge: 'Entrega Limpa',
    title: 'Exportação em Word/PDF e Salvamento Automático',
    summary:
      'Gere a minuta final pronta para distribuição e parecer, com salvamento contínuo no seu próprio navegador.',
    highlights: [
      'Exporte em Word (.docx) ou PDF/impressão com fonte Arial e formatação limpa do texto final (sem o relatório de auditoria misturado).',
      'Disponíveis também texto puro (.txt), cópia rápida e backup completo da sessão (.json).',
      'O trabalho em andamento é salvo automaticamente offline em IndexedDB; use "Novo Projeto" no topo quando quiser limpar tudo para outra proposição.',
    ],
    iconKey: 'download',
    targetSelector: '[data-onboarding="btn-new-project"]',
  },
  {
    id: 'pwa-offline',
    stepNumber: 7,
    badge: 'Uso Offline',
    title: 'Aplicativo Instalável (PWA) 100% Offline',
    summary:
      'Instale o Construtor de Texto Final no computador ou notebook para trabalhar em plenário e comissões mesmo sem conexão com a internet.',
    highlights: [
      'Quando o navegador permitir a instalação, o botão "Clique para instalar como app" aparece na barra superior.',
      'O motor determinístico, a Trava Verbatim, a importação LexML/ETA e a exportação .docx/PDF funcionam integralmente no navegador sem servidor externo.',
      'Para rever estas instruções a qualquer momento, clique em "Ajuda" no canto superior direito.',
    ],
    iconKey: 'wifi-off',
    targetSelector: '[data-onboarding="topbar-actions"]',
  },
];

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function isOnboardingCompleted(storage?: Pick<Storage, 'getItem'> | null): boolean {
  const target = storage === undefined ? getSafeLocalStorage() : storage;
  if (!target) return false;
  try {
    return target.getItem(ONBOARDING_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function shouldAutoOpenOnboarding(storage?: Pick<Storage, 'getItem'> | null): boolean {
  return !isOnboardingCompleted(storage);
}

export function markOnboardingCompleted(storage?: Pick<Storage, 'setItem'> | null): void {
  const target = storage === undefined ? getSafeLocalStorage() : storage;
  if (!target) return;
  try {
    target.setItem(ONBOARDING_STORAGE_KEY, 'true');
  } catch {
    // Ignora falha em ambientes sem permissão de armazenamento persistente
  }
}

export function resetOnboardingCompleted(storage?: Pick<Storage, 'removeItem'> | null): void {
  const target = storage === undefined ? getSafeLocalStorage() : storage;
  if (!target) return;
  try {
    target.removeItem(ONBOARDING_STORAGE_KEY);
  } catch {
    // Ignora falha em ambientes sem permissão de armazenamento persistente
  }
}

export function clampStepIndex(index: number, total: number = ONBOARDING_STEPS.length): number {
  if (total <= 0 || Number.isNaN(index)) return 0;
  return Math.max(0, Math.min(Math.floor(index), total - 1));
}

export function getNextStepIndex(
  currentIndex: number,
  total: number = ONBOARDING_STEPS.length
): number {
  return clampStepIndex(currentIndex + 1, total);
}

export function getPrevStepIndex(currentIndex: number): number {
  return clampStepIndex(currentIndex - 1);
}
