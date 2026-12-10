import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OnboardingModal } from '../src/components/onboarding/OnboardingModal';
import { buildOnboardingDemoData } from '../src/components/onboarding/onboardingDemo';
import {
  ONBOARDING_STEPS,
  ONBOARDING_STORAGE_KEY,
  clampStepIndex,
  computeSpotlightGeometry,
  getNextStepIndex,
  getPrevStepIndex,
  isOnboardingCompleted,
  markOnboardingCompleted,
  resetOnboardingCompleted,
  shouldAutoOpenOnboarding,
} from '../src/components/onboarding/onboardingSteps';
import { serializeAst } from '../src/core/ast/serializer';
import { interpretAmendmentDeterministic } from '../src/core/interpreter/deterministicInterpreter';

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('Assistente de Primeiro Uso (Onboarding v1.2 - Demonstração Interativa)', () => {
  it('gerencia a flag de conclusão em storage e abre automaticamente no primeiro acesso', () => {
    expect(ONBOARDING_STORAGE_KEY).toBe('onboarding.v1.concluido');

    const storage = createMemoryStorage();
    expect(isOnboardingCompleted(storage)).toBe(false);
    expect(shouldAutoOpenOnboarding(storage)).toBe(true);

    markOnboardingCompleted(storage);
    expect(storage.getItem(ONBOARDING_STORAGE_KEY)).toBe('true');
    expect(isOnboardingCompleted(storage)).toBe(true);
    expect(shouldAutoOpenOnboarding(storage)).toBe(false);

    resetOnboardingCompleted(storage);
    expect(isOnboardingCompleted(storage)).toBe(false);
    expect(shouldAutoOpenOnboarding(storage)).toBe(true);
  });

  it('degrada com segurança quando localStorage é nulo ou lança exceção', () => {
    expect(shouldAutoOpenOnboarding(null)).toBe(true);
    expect(() => markOnboardingCompleted(null)).not.toThrow();
    expect(() => resetOnboardingCompleted(null)).not.toThrow();

    const brokenStorage = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    expect(isOnboardingCompleted(brokenStorage)).toBe(false);
    expect(shouldAutoOpenOnboarding(brokenStorage)).toBe(true);
    expect(() => markOnboardingCompleted(brokenStorage)).not.toThrow();
    expect(() => resetOnboardingCompleted(brokenStorage)).not.toThrow();
  });

  it('valida roteiro dos 7 passos com estágios ao vivo, docks e limites de navegação', () => {
    expect(ONBOARDING_STEPS).toHaveLength(7);

    const ids = new Set(ONBOARDING_STEPS.map((s) => s.id));
    expect(ids.size).toBe(7);

    const stages = new Set(ONBOARDING_STEPS.map((s) => s.demoStage));
    expect(stages.has('intake')).toBe(true);
    expect(stages.has('turns_t1')).toBe(true);
    expect(stages.has('turns_t2')).toBe(true);
    expect(stages.has('report_text')).toBe(true);
    expect(stages.has('report_audit')).toBe(true);
    expect(stages.has('report_export')).toBe(true);

    for (const s of ONBOARDING_STEPS) {
      expect(['bottom-right', 'bottom-left']).toContain(s.dock);
    }

    expect(ONBOARDING_STEPS[0].highlights.join(' ')).toContain('0 palavras externas');
    const byokStep = ONBOARDING_STEPS[3];
    expect(byokStep.actionId).toBe('open_llm_modal');
    expect(byokStep.highlights.join(' ')).toContain('RAM');
    expect(byokStep.highlights.join(' ')).toContain('PIN');

    expect(clampStepIndex(-5)).toBe(0);
    expect(clampStepIndex(99)).toBe(6);
    expect(clampStepIndex(Number.NaN)).toBe(0);

    expect(getNextStepIndex(0)).toBe(1);
    expect(getNextStepIndex(6)).toBe(6);
    expect(getPrevStepIndex(3)).toBe(2);
    expect(getPrevStepIndex(0)).toBe(0);
  });

  it('constrói demonstração fictícia ao vivo com Turno 1 determinístico, Turno 2 em modo manual, Turno 3 prejudicado e Erros/Alertas no Passo 3', async () => {
    const demo = await buildOnboardingDemoData();

    expect(demo.amendments).toHaveLength(3);
    expect(demo.turnsSessionT1.turns).toHaveLength(0);
    expect(demo.turnsSessionT2.turns).toHaveLength(1);
    expect(demo.finalSession.turns).toHaveLength(3);

    // Turno 1 aplicado deterministicamente com 0 palavras externas
    expect(demo.finalSession.turns[0].status).toBe('applied');
    expect(demo.finalSession.turns[0].interpreterMode).toBe('deterministic');

    // Emenda 2 realmente dispara modo manual no interpretador determinístico quando exibida no Turno 2
    const interp2 = interpretAmendmentDeterministic(
      demo.amendments[1].rawText,
      demo.turnsSessionT2.currentAst
    );
    expect(interp2.requiresManualReview).toBe(true);

    // Turno 3 marcado como Prejudicada
    expect(demo.finalSession.turns[2].status).toBe('prejudicada');

    // Texto final consolida ambas as alterações aplicadas
    const finalText = serializeAst(demo.finalSession.currentAst);
    expect(finalText).toContain('capacitação continuada de bibliotecários e mediadores de leitura');
    expect(finalText).toContain(
      'Parágrafo único. A gestão das bibliotecas comunitárias contará com representantes da comunidade escolar.'
    );

    // Passo 3: Verbatim íntegro + pelo menos 1 Erro (epígrafe) e 1 Alerta (sigla SNBC)
    expect(demo.finalReport.certificate.passed).toBe(true);
    expect(demo.finalReport.certificate.externalWordsCount).toBe(0);
    expect(demo.finalReport.summary.errors).toBeGreaterThanOrEqual(1);
    expect(demo.finalReport.summary.warnings).toBeGreaterThanOrEqual(1);
  });

  it('renderiza OnboardingModal flutuante com dock correspondente, atalho BYOK e botão Concluir no fim', () => {
    const closedHtml = renderToStaticMarkup(
      React.createElement(OnboardingModal, {
        isOpen: false,
        onClose: () => {},
      })
    );
    expect(closedHtml).toBe('');

    const step1Html = renderToStaticMarkup(
      React.createElement(OnboardingModal, {
        isOpen: true,
        initialStepIndex: 0,
        onClose: () => {},
      })
    );
    expect(step1Html).toContain('role="dialog"');
    expect(step1Html).toContain('onboarding-floating-card');
    expect(step1Html).toContain('dock-bottom-right');
    expect(step1Html).toContain('Passo 1 de 7');
    expect(step1Html).toContain('Não mostrar novamente ao abrir');
    expect(step1Html).toContain('Próximo');

    const step3Html = renderToStaticMarkup(
      React.createElement(OnboardingModal, {
        isOpen: true,
        initialStepIndex: 2,
        onClose: () => {},
      })
    );
    expect(step3Html).toContain('dock-bottom-left');
    expect(step3Html).toContain('Passo 3 de 7');

    const step4Html = renderToStaticMarkup(
      React.createElement(OnboardingModal, {
        isOpen: true,
        initialStepIndex: 3,
        onClose: () => {},
        onOpenLlmSettings: () => {},
      })
    );
    expect(step4Html).toContain('Passo 4 de 7');
    expect(step4Html).toContain('Configurar LLM (BYOK)');

    const lastStepHtml = renderToStaticMarkup(
      React.createElement(OnboardingModal, {
        isOpen: true,
        initialStepIndex: 6,
        onClose: () => {},
      })
    );
    expect(lastStepHtml).toContain('Passo 7 de 7');
    expect(lastStepHtml).toContain('Concluir');
  });

  it('recorta a borda de destaque abaixo do cabeçalho fixo e dentro da viewport', () => {
    // 1. Painel alto dentro de <main> (Passo 6): recorta na base e mantém zIndex 35 (< 40 do cabeçalho)
    const tallMainPanel = computeSpotlightGeometry({
      targetRect: { top: 180, left: 700, right: 1320, bottom: 1380, width: 620, height: 1200 },
      viewportWidth: 1400,
      viewportHeight: 800,
      headerBottom: 120,
      isInsideHeader: false,
    });
    expect(tallMainPanel).not.toBeNull();
    expect(tallMainPanel!.top).toBe(176);
    expect(tallMainPanel!.top + tallMainPanel!.height).toBeLessThanOrEqual(796);
    expect(tallMainPanel!.zIndex).toBe(35);

    // 2. Alvo parcialmente rolado sob o cabeçalho: nunca invade acima de headerBottom + 4
    const partiallyUnderHeader = computeSpotlightGeometry({
      targetRect: { top: -150, left: 700, right: 1320, bottom: 400, width: 620, height: 550 },
      viewportWidth: 1400,
      viewportHeight: 800,
      headerBottom: 120,
      isInsideHeader: false,
    });
    expect(partiallyUnderHeader).not.toBeNull();
    expect(partiallyUnderHeader!.top).toBe(124);
    expect(partiallyUnderHeader!.zIndex).toBe(35);

    // 3. Alvo completamente oculto sob o cabeçalho: oculta o spotlight (retorna null)
    const hiddenUnderHeader = computeSpotlightGeometry({
      targetRect: { top: -300, left: 700, right: 1320, bottom: 110, width: 620, height: 410 },
      viewportWidth: 1400,
      viewportHeight: 800,
      headerBottom: 120,
      isInsideHeader: false,
    });
    expect(hiddenUnderHeader).toBeNull();

    // 4. Alvo dentro do próprio cabeçalho fixo: mantém zIndex 45 (> 40 do cabeçalho e < 105 do cartão)
    const insideHeader = computeSpotlightGeometry({
      targetRect: { top: 12, left: 24, right: 320, bottom: 52, width: 296, height: 40 },
      viewportWidth: 1400,
      viewportHeight: 800,
      headerBottom: 120,
      isInsideHeader: true,
    });
    expect(insideHeader).not.toBeNull();
    expect(insideHeader!.top).toBe(8);
    expect(insideHeader!.zIndex).toBe(45);
  });
});
