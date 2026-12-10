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
  clampStepIndex,
  getNextStepIndex,
  getPrevStepIndex,
} from './onboardingSteps';

interface OnboardingModalProps {
  isOpen: boolean;
  initialStepIndex?: number;
  onClose: (dontShowAgain: boolean) => void;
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
      return <Scale size={22} />;
    case 'file-input':
      return <FileInput size={22} />;
    case 'layers':
      return <Layers size={22} />;
    case 'key-round':
      return <KeyRound size={22} />;
    case 'file-check':
      return <FileCheck2 size={22} />;
    case 'download':
      return <Download size={22} />;
    case 'wifi-off':
      return <WifiOff size={22} />;
  }
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  isOpen,
  initialStepIndex = 0,
  onClose,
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
    panelRef.current?.focus();
  }, [isOpen]);

  const currentStep =
    ONBOARDING_STEPS[clampStepIndex(stepIndex, ONBOARDING_STEPS.length)];
  const totalSteps = ONBOARDING_STEPS.length;
  const isFirstStep = stepIndex <= 0;
  const isLastStep = stepIndex >= totalSteps - 1;
  const progressPct = Math.round(((stepIndex + 1) / totalSteps) * 100);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined' || typeof document === 'undefined') {
      setSpotlightRect(null);
      return;
    }

    const updateSpotlight = () => {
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
      const isVisible =
        rect.width > 0 &&
        rect.height > 0 &&
        rect.bottom > 0 &&
        rect.right > 0 &&
        rect.top < window.innerHeight &&
        rect.left < window.innerWidth;

      if (!isVisible) {
        setSpotlightRect(null);
        return;
      }

      const pad = 4;
      setSpotlightRect({
        top: Math.max(2, rect.top - pad),
        left: Math.max(2, rect.left - pad),
        width: rect.width + pad * 2,
        height: rect.height + pad * 2,
      });
    };

    updateSpotlight();
    window.addEventListener('resize', updateSpotlight);
    window.addEventListener('scroll', updateSpotlight, true);
    return () => {
      window.removeEventListener('resize', updateSpotlight);
      window.removeEventListener('scroll', updateSpotlight, true);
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
        className="modal-backdrop onboarding-backdrop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-step-title"
        aria-describedby="onboarding-step-summary"
      >
        <div
          ref={panelRef}
          tabIndex={-1}
          className="modal-panel onboarding-panel"
        >
          <div className="card-header" style={{ marginBottom: '0.65rem' }}>
            <div className="row-gap" style={{ alignItems: 'center' }}>
              <span className="badge badge-info">
                Passo {stepIndex + 1} de {totalSteps}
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
                className={`onboarding-step-dot ${idx === stepIndex ? 'active' : ''}`}
                onClick={() => setStepIndex(idx)}
                aria-label={`Ir para passo ${idx + 1}: ${s.title}`}
                aria-current={idx === stepIndex ? 'step' : undefined}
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
                <CheckCircle2 size={16} className="onboarding-bullet-icon" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>

          {currentStep.tip && (
            <div className="onboarding-tip">
              <Sparkles size={15} style={{ flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
              <span>{currentStep.tip}</span>
            </div>
          )}

          {currentStep.actionId === 'open_llm_modal' && onOpenLlmSettings && (
            <div style={{ marginTop: '0.75rem' }}>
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
      </div>
    </>
  );
};
