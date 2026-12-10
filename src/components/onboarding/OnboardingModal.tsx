import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileCheck2,
  FileInput,
  KeyRound,
  Layers,
  Scale,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ONBOARDING_STEPS,
  OnboardingIconKey,
  OnboardingStep,
  clampStepIndex,
  getNextStepIndex,
  getPrevStepIndex,
} from './onboardingSteps';

interface OnboardingModalProps {
  isOpen: boolean;
  initialStepIndex?: number;
  onClose: (dontShowAgain: boolean) => void;
  onStepChange?: (step: OnboardingStep, stepIndex: number) => void;
  onOpenLlmSettings?: () => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function renderStepIcon(iconKey: OnboardingIconKey): React.ReactNode {
  switch (iconKey) {
    case 'scale':
      return <Scale size={20} />;
    case 'file-input':
      return <FileInput size={20} />;
    case 'layers':
      return <Layers size={20} />;
    case 'key-round':
      return <KeyRound size={20} />;
    case 'file-check':
      return <FileCheck2 size={20} />;
    case 'download':
      return <Download size={20} />;
    case 'wifi-off':
      return <WifiOff size={20} />;
  }
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  isOpen,
  initialStepIndex = 0,
  onClose,
  onStepChange,
  onOpenLlmSettings,
}) => {
  const [stepIndex, setStepIndex] = useState<number>(() =>
    clampStepIndex(initialStepIndex, ONBOARDING_STEPS.length)
  );
  const [dontShowAgain, setDontShowAgain] = useState(false);
  const [spotlightRect, setSpotlightRect] = useState<SpotlightRect | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setStepIndex(clampStepIndex(initialStepIndex, ONBOARDING_STEPS.length));
    setDontShowAgain(false);
  }, [isOpen, initialStepIndex]);

  useEffect(() => {
    if (!isOpen) return;
    panelRef.current?.focus({ preventScroll: true });
  }, [isOpen]);

  const safeIndex = clampStepIndex(stepIndex, ONBOARDING_STEPS.length);
  const currentStep = ONBOARDING_STEPS[safeIndex];
  const totalSteps = ONBOARDING_STEPS.length;
  const isFirstStep = safeIndex <= 0;
  const isLastStep = safeIndex >= totalSteps - 1;
  const progressPct = Math.round(((safeIndex + 1) / totalSteps) * 100);

  useEffect(() => {
    if (!isOpen) return;
    onStepChange?.(currentStep, safeIndex);
  }, [isOpen, currentStep, safeIndex, onStepChange]);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined' || typeof document === 'undefined') {
      setSpotlightRect(null);
      return;
    }

    let scrolledForStep = false;
    const measureSpotlight = (allowScroll: boolean) => {
      const selector = currentStep.targetSelector;
      if (!selector) {
        setSpotlightRect(null);
        return;
      }
      const el = document.querySelector(selector);
      if (!el) {
        setSpotlightRect(null);
        return;
      }

      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        setSpotlightRect(null);
        return;
      }

      const stickyOffset = 135;
      const outOfView =
        rect.top < stickyOffset ||
        rect.bottom > window.innerHeight - 20 ||
        rect.left < 0 ||
        rect.right > window.innerWidth;

      if (allowScroll && outOfView && !scrolledForStep) {
        scrolledForStep = true;
        if (typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }

      const freshRect = el.getBoundingClientRect();
      const isVisible =
        freshRect.width > 0 &&
        freshRect.height > 0 &&
        freshRect.bottom > 0 &&
        freshRect.right > 0 &&
        freshRect.top < window.innerHeight &&
        freshRect.left < window.innerWidth;

      if (!isVisible) {
        setSpotlightRect(null);
        return;
      }

      const pad = 4;
      setSpotlightRect({
        top: Math.max(2, freshRect.top - pad),
        left: Math.max(2, freshRect.left - pad),
        width: Math.min(window.innerWidth - 4, freshRect.width + pad * 2),
        height: freshRect.height + pad * 2,
      });
    };

    const rafId = window.requestAnimationFrame(() => measureSpotlight(true));
    const timerId = window.setTimeout(() => measureSpotlight(false), 160);
    const onResizeOrScroll = () => measureSpotlight(false);

    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
    };
  }, [isOpen, currentStep]);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose(dontShowAgain);
      } else if (e.key === 'ArrowRight' && !isLastStep) {
        e.preventDefault();
        setStepIndex((prev) => getNextStepIndex(prev, totalSteps));
      } else if (e.key === 'ArrowLeft' && !isFirstStep) {
        e.preventDefault();
        setStepIndex((prev) => getPrevStepIndex(prev));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, dontShowAgain, isFirstStep, isLastStep, totalSteps, onClose]);

  if (!isOpen) {
    return null;
  }

  const dockClass =
    currentStep.dock === 'bottom-left' ? 'dock-bottom-left' : 'dock-bottom-right';

  return (
    <>
      {spotlightRect && (
        <div
          className="onboarding-spotlight-ring"
          aria-hidden="true"
          style={{
            top: `${spotlightRect.top}px`,
            left: `${spotlightRect.left}px`,
            width: `${spotlightRect.width}px`,
            height: `${spotlightRect.height}px`,
          }}
        />
      )}

      <div
        ref={panelRef}
        tabIndex={-1}
        className={`modal-panel onboarding-floating-card ${dockClass}`}
        role="dialog"
        aria-modal="false"
        aria-labelledby="onboarding-step-title"
        aria-describedby="onboarding-step-summary"
      >
        <div className="card-header" style={{ marginBottom: '0.55rem' }}>
          <div className="row-gap" style={{ alignItems: 'center' }}>
            <span className="badge badge-info">
              Passo {safeIndex + 1} de {totalSteps}
            </span>
            <span className="onboarding-badge-muted">{currentStep.badge}</span>
          </div>

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onClose(dontShowAgain)}
            aria-label="Fechar assistente de primeiro uso"
          >
            <X size={15} />
          </button>
        </div>

        <div className="onboarding-progress-track" aria-hidden="true">
          <div
            className="onboarding-progress-fill"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="onboarding-step-dots" role="tablist" aria-label="Passos do tour">
          {ONBOARDING_STEPS.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              className={`onboarding-step-dot ${idx === safeIndex ? 'active' : ''}`}
              onClick={() => setStepIndex(idx)}
              aria-label={`Ir para passo ${idx + 1}: ${s.title}`}
              aria-current={idx === safeIndex ? 'step' : undefined}
              title={`${idx + 1}. ${s.title}`}
            />
          ))}
        </div>

        <div className="onboarding-hero">
          <div className="onboarding-icon-box" aria-hidden="true">
            {renderStepIcon(currentStep.iconKey)}
          </div>
          <div>
            <h3 id="onboarding-step-title" className="onboarding-title">
              {currentStep.title}
            </h3>
            <p id="onboarding-step-summary" className="onboarding-summary">
              {currentStep.summary}
            </p>
          </div>
        </div>

        <ul className="onboarding-highlights">
          {currentStep.highlights.map((item, idx) => (
            <li key={idx}>
              <CheckCircle2 size={15} className="onboarding-bullet-icon" aria-hidden="true" />
              <span>{item}</span>
            </li>
          ))}
        </ul>

        {currentStep.tip && (
          <div className="onboarding-tip">
            <Sparkles size={14} style={{ flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
            <span>{currentStep.tip}</span>
          </div>
        )}

        {currentStep.actionId === 'open_llm_modal' && onOpenLlmSettings && (
          <div style={{ marginTop: '0.65rem' }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={onOpenLlmSettings}
            >
              <KeyRound size={14} /> {currentStep.actionLabel ?? 'Configurar LLM (BYOK)'}
            </button>
          </div>
        )}

        <div className="onboarding-footer">
          <label className="onboarding-checkbox">
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => setDontShowAgain(e.target.checked)}
            />
            <span>Não mostrar novamente ao abrir</span>
          </label>

          <div className="row-gap">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onClose(dontShowAgain)}
            >
              Pular
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={isFirstStep}
              onClick={() => setStepIndex((prev) => getPrevStepIndex(prev))}
            >
              <ChevronLeft size={15} /> Anterior
            </button>
            {isLastStep ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onClose(true)}
              >
                Concluir
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setStepIndex((prev) => getNextStepIndex(prev, totalSteps))}
              >
                Próximo <ChevronRight size={15} />
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
};
