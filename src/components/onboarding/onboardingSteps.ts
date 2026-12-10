import { OnboardingDemoStage } from './onboardingDemo';

export const ONBOARDING_STORAGE_KEY = 'onboarding.v1.concluido';

export type OnboardingIconKey =
  | 'scale'
  | 'file-input'
  | 'layers'
  | 'key-round'
  | 'file-check'
  | 'download'
  | 'wifi-off';

export type OnboardingDockPosition = 'bottom-right' | 'bottom-left';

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
  demoStage: OnboardingDemoStage;
  dock: OnboardingDockPosition;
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
      'Veja ao fundo uma simulação real com o PL nº 123, de 2026: cada emenda aprovada é aplicada em turnos sob estrita observância à LC nº 95/1998.',
    highlights: [
      'Trava Verbatim absoluta: nenhuma palavra é inventada ou alterada externamente (0 palavras externas garantidas).',
      'Fluxo completo em 3 etapas: Entrada (Passo 1) → Mesa de Turnos (Passo 2) → Texto Final & Qualidade (Passo 3).',
      'Demonstração 100% isolada em memória: seus dados reais não são alterados nem gravados.',
    ],
    tip: 'Avance pelos passos para acompanhar a tela mudar ao vivo por trás do guia. Use ← / → ou clique nos indicadores.',
    iconKey: 'scale',
    targetSelector: '[data-onboarding="brand"]',
    demoStage: 'intake',
    dock: 'bottom-right',
  },
  {
    id: 'step-1-intake',
    stepNumber: 2,
    badge: 'Passo 1 de 3',
    title: 'Texto Inicial e Fila de Emendas Aprovadas',
    summary:
      'À esquerda fica o texto inicial da proposição; à direita, a fila ordenada das 3 emendas que serão processadas uma por vez.',
    highlights: [
      'Texto inicial: cole o texto ou importe .txt, .docx (descartando tudo após JUSTIFICAÇÃO) ou pacote LexML (.zip / .zip.zip / .xml).',
      'Emendas: cole cada emenda ou importe .txt e arquivos do Editor de Emendas (ETA) em .pdf (com XML embutido) ou .xml.',
      'Também é possível retomar uma consolidação anterior importando a Sessão .json exportada.',
    ],
    tip: 'Na importação LexML (.zip/.xml) com emendas ETA em PDF/XML, o aplicativo alerta caso uma emenda aponte para outra proposição.',
    iconKey: 'file-input',
    targetSelector: '[data-onboarding="step-intake"]',
    demoStage: 'intake',
    dock: 'bottom-right',
  },
  {
    id: 'step-2-turn1-detail',
    stepNumber: 3,
    badge: 'Passo 2 — Turno 1 de 3',
    title: 'O Que Acontece em Cada Turno: Comando, Diff e Trava Verbatim',
    summary:
      'Agora a tela avançou para o Turno 1 (Emenda nº 1 - CE): observe na coluna direita a prévia automática da alteração e a validação verbatim antes de confirmar.',
    highlights: [
      '1) Leitura do comando: o motor determinístico offline identifica o alvo (inciso II do art. 2º) e propõe a operação "Nova redação".',
      '2) Trava Verbatim em tempo real: confirma que 100% do texto novo existe literalmente na emenda do turno (0 palavras externas).',
      '3) Diff palavra a palavra: mostra exatamente o que sai (em vermelho) e o que entra (em verde) antes do clique em Confirmar Turno 1.',
    ],
    iconKey: 'layers',
    targetSelector: '[data-onboarding="turn-preview-panel"]',
    demoStage: 'turns_t1',
    dock: 'bottom-left',
  },
  {
    id: 'step-2-turn2-manual-byok',
    stepNumber: 4,
    badge: 'Passo 2 — Turno 2 e Linha do Tempo',
    title: 'Histórico com Rollback, Modo Manual, Prejudicada e LLM (BYOK)',
    summary:
      'Confirmado o Turno 1 (já registrado na Linha do Tempo com hash SHA-256), o Turno 2 abre a Emenda nº 2 - CE com alerta amarelo de modo manual.',
    highlights: [
      'Alerta amarelo (modo manual): emendas fora dos padrões canônicos abrem o Mapeador Manual Assistido (100% offline e verbatim).',
      'Conector LLM opcional (BYOK): se quiser apoio para interpretar redações complexas, sua chave fica só na RAM ou cifrada por PIN (AES-GCM), nunca no .json.',
      'Emendas superadas por decisão anterior (como a Emenda nº 3 neste exemplo) podem ser marcadas como "Prejudicada", e "Desfazer daqui" faz rollback.',
    ],
    tip: 'Você pode usar todo o aplicativo sem configurar nenhuma API Key; a IA é apenas apoio opcional validado pela mesma Trava Verbatim.',
    iconKey: 'key-round',
    targetSelector: '[data-onboarding="turn-active-card"]',
    demoStage: 'turns_t2',
    dock: 'bottom-right',
    actionId: 'open_llm_modal',
    actionLabel: 'Configurar LLM (BYOK)',
  },
  {
    id: 'step-3-final-text',
    stepNumber: 5,
    badge: 'Passo 3 — Texto Final',
    title: 'Minuta Consolidada com Todas as Emendas Aplicadas',
    summary:
      'Com os 3 turnos concluídos (2 aplicadas e 1 prejudicada), a coluna esquerda exibe o texto final já integrando o novo inciso II e o Parágrafo único do art. 3º.',
    highlights: [
      'A redação do inciso II do art. 2º reflete a Emenda nº 1, e o art. 3º já recebeu o Parágrafo único da Emenda nº 2 na posição hierárquica correta.',
      'Nenhuma alteração manual silenciosa ocorreu no texto consolidado durante os turnos.',
      'Ao mesmo tempo, a coluna direita executa automaticamente a auditoria formal da LC nº 95/1998 sobre esse resultado.',
    ],
    iconKey: 'file-check',
    targetSelector: '[data-onboarding="report-final-text"]',
    demoStage: 'report_text',
    dock: 'bottom-right',
  },
  {
    id: 'step-3-audit-errors-warnings',
    stepNumber: 6,
    badge: 'Passo 3 — Erros & Alertas',
    title: 'Auditoria LC nº 95/1998, Certificado e Correções Assistidas',
    summary:
      'Repare no painel à direita filtrado em "Alertas & Erros": a auditoria encontrou 1 Erro (revogação genérica no art. 5º) e 2 Alertas (epígrafe e sigla SNBC).',
    highlights: [
      'Erro (LC 95/1998, art. 9º): "revogam-se as disposições em contrário" é vedada — pode ser resolvida diretamente com edição manual auditada.',
      'Alerta (art. 4º): "Projeto de Lei nº 123, de 2026" fora de maiúsculas oferece correção automática em 1 clique com prévia em diff; alerta da sigla "SNBC" orienta explicitação prévia.',
      'Camada 3 (Certificado Verbatim): registra 0 palavras externas pós-turnos e os 3 hashes SHA-256 (Inicial, Pós-Turnos e Final).',
    ],
    iconKey: 'file-check',
    targetSelector: '[data-onboarding="report-audit-panel"]',
    demoStage: 'report_audit',
    dock: 'bottom-left',
  },
  {
    id: 'step-3-export-and-pwa',
    stepNumber: 7,
    badge: 'Exportação & App Offline',
    title: 'Saída Limpa em Word/PDF (Arial), Autosave e PWA Offline',
    summary:
      'Depois de revisar os apontamentos, exporte a minuta final pronta para comissão — tudo funciona inclusive sem internet após instalar o aplicativo.',
    highlights: [
      'Word (.docx) e "PDF / Imprimir Texto Final" saem formatados com fonte Arial e trazem apenas o texto normativo limpo (sem os quadros de auditoria).',
      'Também é possível exportar .txt, copiar para a área de transferência ou salvar a Sessão .json completa (autosave offline ativo em IndexedDB).',
      'Use "Novo Projeto" para limpar uma consolidação encerrada, "Clique para instalar como app" quando disponível e "Ajuda" para rever este guia.',
    ],
    iconKey: 'download',
    targetSelector: '[data-onboarding="report-export-bar"]',
    demoStage: 'report_export',
    dock: 'bottom-right',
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

export interface SpotlightGeometry {
  top: number;
  left: number;
  width: number;
  height: number;
  zIndex: number;
}

export function computeSpotlightGeometry(params: {
  targetRect: {
    top: number;
    left: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  };
  viewportWidth: number;
  viewportHeight: number;
  headerBottom: number;
  isInsideHeader: boolean;
  pad?: number;
}): SpotlightGeometry | null {
  const { targetRect, viewportWidth, viewportHeight, headerBottom, isInsideHeader, pad = 4 } = params;
  if (targetRect.width <= 0 || targetRect.height <= 0) {
    return null;
  }

  const minTop = isInsideHeader ? 2 : Math.max(2, headerBottom + 4);
  const maxBottom = viewportHeight - 4;
  const minLeft = 4;
  const maxRight = viewportWidth - 4;

  const clippedTop = Math.max(minTop, targetRect.top - pad);
  const clippedBottom = Math.min(maxBottom, targetRect.bottom + pad);
  const clippedLeft = Math.max(minLeft, targetRect.left - pad);
  const clippedRight = Math.min(maxRight, targetRect.right + pad);

  const width = clippedRight - clippedLeft;
  const height = clippedBottom - clippedTop;
  if (width < 24 || height < 24) {
    return null;
  }

  return {
    top: clippedTop,
    left: clippedLeft,
    width,
    height,
    zIndex: isInsideHeader ? 45 : 35,
  };
}

