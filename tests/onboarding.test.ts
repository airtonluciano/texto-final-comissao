import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OnboardingModal } from '../src/components/onboarding/OnboardingModal';
import {
  ONBOARDING_STEPS,
  ONBOARDING_STORAGE_KEY,
  clampStepIndex,
  getNextStepIndex,
  getPrevStepIndex,
  isOnboardingCompleted,
  markOnboardingCompleted,
  resetOnboardingCompleted,
  shouldAutoOpenOnboarding,
} from '../src/components/onboarding/onboardingSteps';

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

describe('Assistente de Primeiro Uso (Onboarding v1.2 - Fase A)', () => {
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

  it('valida limites e navegação sequencial entre os 7 passos do roteiro', () => {
    expect(ONBOARDING_STEPS).toHaveLength(7);

    const ids = new Set(ONBOARDING_STEPS.map((s) => s.id));
    expect(ids.size).toBe(7);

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

  it('renderiza OnboardingModal condicionalmente com acessibilidade, atalho BYOK e botão Concluir no fim', () => {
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
    expect(step1Html).toContain('aria-modal="true"');
    expect(step1Html).toContain('Passo 1 de 7');
    expect(step1Html).toContain('Não mostrar novamente ao abrir');
    expect(step1Html).toContain('Próximo');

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
});
