import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  FileCheck2,
  FileInput,
  FilePlus2,
  HelpCircle,
  KeyRound,
  Layers,
  Scale,
  WifiOff,
} from 'lucide-react';
import {
  AmendmentInput,
  ConsolidationSession,
  DismissedAlertRecord,
  FinalRevisionRecord,
  LegislativeNode,
  LlmConfig,
  PropositionMetadata,
  QualityReport,
  TurnSnapshot,
} from './core/ast/types';
import {
  cloneAst,
  parseLegislativeText,
  resetParserIdCounter,
} from './core/ast/parser';
import { serializeAst } from './core/ast/serializer';
import { generateQualityReport } from './core/auditor/lc95Auditor';
import { clearSessionOffline, loadSessionOffline, saveSessionOffline } from './io/storage';
import { IntakeView } from './components/IntakeView';
import { TurnWorkbench } from './components/TurnWorkbench';
import { QualityReportView } from './components/QualityReportView';
import { LlmSettingsModal } from './components/LlmSettingsModal';
import { OnboardingModal } from './components/onboarding/OnboardingModal';
import {
  markOnboardingCompleted,
  OnboardingStep,
  shouldAutoOpenOnboarding,
} from './components/onboarding/onboardingSteps';
import {
  buildOnboardingDemoData,
  OnboardingDemoData,
  OnboardingDemoStage,
} from './components/onboarding/onboardingDemo';
import { APP_VERSION } from './version';

type AppStep = 'intake' | 'turns' | 'report';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

function detectIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    nav.standalone === true ||
    document.referrer.startsWith('android-app://')
  );
}

const DEFAULT_LLM_CONFIG: LlmConfig = {
  enabled: false,
  provider: 'gemini',
  model: 'gemini-2.5-flash',
};

export const App: React.FC = () => {
  const [step, setStep] = useState<AppStep>('intake');
  const [title, setTitle] = useState('');
  const [initialText, setInitialText] = useState('');
  const [initialAstOverride, setInitialAstOverride] = useState<LegislativeNode[] | null>(null);
  const [propositionMeta, setPropositionMeta] = useState<PropositionMetadata | undefined>(undefined);
  const [amendments, setAmendments] = useState<AmendmentInput[]>([]);
  const [session, setSession] = useState<ConsolidationSession | null>(null);
  const [allowedRenumberedLabels, setAllowedRenumberedLabels] = useState<string[]>([]);
  const [report, setReport] = useState<QualityReport | null>(null);

  // Estado da API Key: SOMENTE EM MEMÓRIA RAM por padrão
  const [llmConfig, setLlmConfig] = useState<LlmConfig>(DEFAULT_LLM_CONFIG);
  const [apiKeyInMemory, setApiKeyInMemory] = useState<string>('');
  const [showLlmModal, setShowLlmModal] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState<boolean>(() => shouldAutoOpenOnboarding());
  const [onboardingDemo, setOnboardingDemo] = useState<OnboardingDemoData | null>(null);
  const [activeOnboardingStage, setActiveOnboardingStage] =
    useState<OnboardingDemoStage>('intake');

  useEffect(() => {
    if (!showOnboarding || onboardingDemo) return;
    let cancelled = false;
    void buildOnboardingDemoData()
      .then((demo) => {
        if (!cancelled) {
          setOnboardingDemo(demo);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showOnboarding, onboardingDemo]);

  const handleOnboardingStepChange = useCallback((nextStep: OnboardingStep) => {
    setActiveOnboardingStage(nextStep.demoStage);
  }, []);

  const handleCloseOnboarding = useCallback((dontShowAgain: boolean) => {
    if (dontShowAgain) {
      markOnboardingCompleted();
    }
    setShowOnboarding(false);
  }, []);

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isAppInstalled, setIsAppInstalled] = useState<boolean>(detectIsStandalone);
  const [installPromptEvent, setInstallPromptEvent] =
    useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPromptEvent(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setIsAppInstalled(true);
      setInstallPromptEvent(null);
    };
    const standaloneQuery = window.matchMedia('(display-mode: standalone)');
    const onDisplayModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setIsAppInstalled(true);
        setInstallPromptEvent(null);
      }
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onAppInstalled);
    standaloneQuery.addEventListener('change', onDisplayModeChange);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onAppInstalled);
      standaloneQuery.removeEventListener('change', onDisplayModeChange);
    };
  }, []);

  const handleInstallApp = async () => {
    if (!installPromptEvent) return;
    await installPromptEvent.prompt();
    const choice = await installPromptEvent.userChoice;
    if (choice.outcome === 'accepted') {
      setIsAppInstalled(true);
    }
    setInstallPromptEvent(null);
  };

  // Restaura última sessão salva offline no IndexedDB (sem chaves de API)
  useEffect(() => {
    (async () => {
      const saved = await loadSessionOffline();
      if (saved) {
        setSession(saved);
        setTitle(saved.title);
        setInitialText(saved.initialText);
        setPropositionMeta(saved.propositionMeta);
        setInitialAstOverride(null);
        setAmendments(saved.amendments);
      }
    })();
  }, []);

  const handleChangeInitialText = (nextText: string) => {
    setInitialText(nextText);
    setInitialAstOverride(null);
    if (!nextText.trim()) {
      setPropositionMeta(undefined);
    }
  };

  const handleImportStructuredInitial = (
    nodes: LegislativeNode[],
    serializedText: string,
    meta: PropositionMetadata,
    suggestedTitle: string,
  ) => {
    setInitialAstOverride(nodes);
    setInitialText(serializedText);
    setPropositionMeta(meta);
    if (!title.trim() && suggestedTitle) {
      setTitle(suggestedTitle);
    }
  };

  // Autosave offline sempre que a sessão mudar
  useEffect(() => {
    if (session) {
      saveSessionOffline(session);
    }
  }, [session]);

  // Recalcula integralmente o relatório determinístico das 3 camadas ao abrir ou revisar o texto final
  useEffect(() => {
    if (step !== 'report' || !session) return;
    let cancelled = false;
    (async () => {
      const postTurnsAst =
        session.postTurnsAst ??
        (session.turns.length > 0
          ? session.turns[session.turns.length - 1].astAfter
          : session.initialAst);
      const q = await generateQualityReport({
        initialText: session.initialText,
        finalAst: session.currentAst,
        turns: session.turns,
        allowedRenumberedLabels,
        postTurnsAst,
        finalRevisions: session.finalRevisions ?? [],
        dismissedAlerts: session.dismissedAlerts ?? [],
      });
      if (!cancelled) setReport(q);
    })();
    return () => {
      cancelled = true;
    };
  }, [step, session, allowedRenumberedLabels]);

  const handleStartConsolidation = () => {
    resetParserIdCounter();
    const initialAst =
      initialAstOverride && serializeAst(initialAstOverride) === initialText
        ? cloneAst(initialAstOverride)
        : parseLegislativeText(initialText);
    const now = new Date().toISOString();
    const newSession: ConsolidationSession = {
      version: '1.0.0',
      id: `sess_${Date.now()}`,
      title: title.trim() || 'Proposição Legislativa',
      createdAt: now,
      updatedAt: now,
      initialText,
      initialAst,
      propositionMeta,
      amendments,
      turns: [],
      postTurnsAst: cloneAst(initialAst),
      finalRevisions: [],
      dismissedAlerts: [],
      currentAst: cloneAst(initialAst),
    };
    setSession(newSession);
    setAllowedRenumberedLabels([]);
    setStep(amendments.length > 0 ? 'turns' : 'report');
  };

  const handleCommitTurn = (snapshot: TurnSnapshot, renumberedLabels: string[]) => {
    if (!session) return;
    const updated: ConsolidationSession = {
      ...session,
      updatedAt: new Date().toISOString(),
      turns: [...session.turns, snapshot],
      postTurnsAst: cloneAst(snapshot.astAfter),
      finalRevisions: [],
      dismissedAlerts: [],
      currentAst: snapshot.astAfter,
    };
    setSession(updated);
    if (renumberedLabels.length > 0) {
      setAllowedRenumberedLabels((prev) => [...prev, ...renumberedLabels]);
    }
  };

  const handleRollbackToTurn = (turnIndex: number) => {
    if (!session) return;
    const keptTurns = session.turns.slice(0, turnIndex);
    const restoredAst =
      keptTurns.length > 0
        ? keptTurns[keptTurns.length - 1].astAfter
        : session.initialAst;
    setSession({
      ...session,
      updatedAt: new Date().toISOString(),
      turns: keptTurns,
      postTurnsAst: cloneAst(restoredAst),
      finalRevisions: [],
      dismissedAlerts: [],
      currentAst: restoredAst,
    });
  };

  const handleUpdateAmendment = (
    amendmentId: string,
    updates: { label: string; rawText: string; clearStructured?: boolean }
  ) => {
    const applyUpdate = (list: AmendmentInput[]): AmendmentInput[] =>
      list.map((am) =>
        am.id === amendmentId
          ? {
              ...am,
              label: updates.label,
              rawText: updates.rawText,
              structured: updates.clearStructured ? undefined : am.structured,
            }
          : am
      );

    setAmendments((prev) => applyUpdate(prev));
    setSession((prev) =>
      prev
        ? {
            ...prev,
            updatedAt: new Date().toISOString(),
            amendments: applyUpdate(prev.amendments),
          }
        : prev
    );
  };

  const handleApplyFinalRevision = (nextAst: LegislativeNode[], record: FinalRevisionRecord) => {
    if (!session) return;
    const basePostTurns =
      session.postTurnsAst ??
      (session.turns.length > 0
        ? session.turns[session.turns.length - 1].astAfter
        : session.initialAst);
    setSession({
      ...session,
      updatedAt: new Date().toISOString(),
      postTurnsAst: basePostTurns,
      finalRevisions: [...(session.finalRevisions ?? []), record],
      currentAst: nextAst,
    });
  };

  const handleUndoLastFinalRevision = () => {
    if (!session || !(session.finalRevisions?.length)) return;
    const revs = session.finalRevisions;
    const last = revs[revs.length - 1];
    setSession({
      ...session,
      updatedAt: new Date().toISOString(),
      finalRevisions: revs.slice(0, -1),
      currentAst: cloneAst(last.astBefore),
    });
  };

  const handleRevertAllFinalRevisions = () => {
    if (!session) return;
    const basePostTurns =
      session.postTurnsAst ??
      (session.turns.length > 0
        ? session.turns[session.turns.length - 1].astAfter
        : session.initialAst);
    setSession({
      ...session,
      updatedAt: new Date().toISOString(),
      finalRevisions: [],
      currentAst: cloneAst(basePostTurns),
    });
  };

  const handleDismissAlert = (record: DismissedAlertRecord) => {
    if (!session) return;
    const existing = session.dismissedAlerts ?? [];
    if (existing.some((d) => d.findingKey === record.findingKey)) return;
    setSession({
      ...session,
      updatedAt: new Date().toISOString(),
      dismissedAlerts: [...existing, record],
    });
  };

  const handleRestoreDismissedAlert = (findingKey: string) => {
    if (!session) return;
    setSession({
      ...session,
      updatedAt: new Date().toISOString(),
      dismissedAlerts: (session.dismissedAlerts ?? []).filter(
        (d) => d.findingKey !== findingKey
      ),
    });
  };

  const handleImportSessionJson = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ConsolidationSession;
      if (!parsed.initialText || !Array.isArray(parsed.currentAst)) {
        throw new Error('Arquivo JSON de sessão inválido.');
      }
      if (!parsed.postTurnsAst) {
        parsed.postTurnsAst =
          parsed.turns && parsed.turns.length > 0
            ? parsed.turns[parsed.turns.length - 1].astAfter
            : parsed.initialAst;
      }
      setSession(parsed);
      setTitle(parsed.title);
      setInitialText(parsed.initialText);
      setPropositionMeta(parsed.propositionMeta);
      setInitialAstOverride(null);
      setAmendments(parsed.amendments ?? []);
      setStep('turns');
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Erro ao importar sessão.');
    }
  };

  const handleClearApiKey = () => {
    setApiKeyInMemory('');
    setLlmConfig((prev) => ({ ...prev, enabled: false }));
  };

  const handleNewProject = () => {
    const hasContent = Boolean(
      initialText.trim() || amendments.length > 0 || session
    );
    if (
      hasContent &&
      !window.confirm(
        'Deseja limpar o projeto atual (texto inicial, emendas e turnos) e iniciar uma nova consolidação? Sua configuração de LLM em memória será mantida.'
      )
    ) {
      return;
    }
    void clearSessionOffline();
    setTitle('');
    setInitialText('');
    setInitialAstOverride(null);
    setPropositionMeta(undefined);
    setAmendments([]);
    setSession(null);
    setReport(null);
    setAllowedRenumberedLabels([]);
    setStep('intake');
  };

  const isTourDemoActive = showOnboarding && onboardingDemo !== null;
  const demoStep: AppStep =
    activeOnboardingStage === 'intake'
      ? 'intake'
      : activeOnboardingStage === 'turns_t1' || activeOnboardingStage === 'turns_t2'
        ? 'turns'
        : 'report';
  const demoSession: ConsolidationSession | null = !onboardingDemo
    ? null
    : activeOnboardingStage === 'turns_t1' || activeOnboardingStage === 'intake'
      ? onboardingDemo.turnsSessionT1
      : activeOnboardingStage === 'turns_t2'
        ? onboardingDemo.turnsSessionT2
        : onboardingDemo.finalSession;

  const displayStep = isTourDemoActive ? demoStep : step;
  const displaySession = isTourDemoActive ? demoSession : session;
  const noop = () => {};

  return (
    <div className="app-shell">
      <div className="app-header-sticky">
        <header className="topbar">
          <div className="brand" data-onboarding="brand">
            <Scale size={26} />
            <div>
              <div className="brand-title-row">
                <h1>Construtor de Texto Final</h1>
                <span className="app-version" title={`Versão ${APP_VERSION}`}>
                  v{APP_VERSION}
                </span>
              </div>
              <small>Criação da minuta do texto final para as comissões</small>
            </div>
          </div>

          <div className="topbar-actions" data-onboarding="topbar-actions">
            {!isOnline && (
              <span className="pill warn">
                <WifiOff size={13} /> Modo Offline Ativo
              </span>
            )}

            {!isAppInstalled && installPromptEvent && (
              <button
                type="button"
                className="btn btn-ghost-light btn-sm"
                onClick={handleInstallApp}
                title="Instalar o Construtor de Texto Final como aplicativo"
              >
                <Download size={14} /> Clique para instalar como app
              </button>
            )}

            {llmConfig.enabled && apiKeyInMemory ? (
              <span className="pill ok">
                <KeyRound size={13} /> BYOK: {llmConfig.model} (RAM)
              </span>
            ) : (
              <span className="pill">Motor 100% Determinístico</span>
            )}

            <button
              type="button"
              className="btn btn-ghost-light btn-sm"
              data-onboarding="btn-llm"
              onClick={() => setShowLlmModal(true)}
            >
              <KeyRound size={14} /> Configurar LLM (BYOK)
            </button>

            <button
              type="button"
              className="btn btn-ghost-light btn-sm"
              onClick={() => {
                setActiveOnboardingStage('intake');
                setShowOnboarding(true);
              }}
              title="Rever tour guiado de primeiro uso"
              aria-label="Ajuda e rever tour"
            >
              <HelpCircle size={14} /> Ajuda
            </button>
          </div>
        </header>

        <nav className="stepper" aria-label="Etapas da Consolidação">
          <button
            type="button"
            className={`step-btn ${displayStep === 'intake' ? 'active' : ''}`}
            data-onboarding="step-intake"
            onClick={() => {
              if (!isTourDemoActive) setStep('intake');
            }}
          >
            <FileInput size={15} /> 1. Texto Inicial &amp; Emendas
          </button>
          <button
            type="button"
            className={`step-btn ${displayStep === 'turns' ? 'active' : ''}`}
            data-onboarding="step-turns"
            disabled={!displaySession}
            onClick={() => {
              if (!isTourDemoActive) setStep('turns');
            }}
          >
            <Layers size={15} /> 2. Mesa de Turnos{' '}
            {displaySession
              ? `(${displaySession.turns.length}/${displaySession.amendments.length})`
              : ''}
          </button>
          <button
            type="button"
            className={`step-btn ${displayStep === 'report' ? 'active' : ''}`}
            data-onboarding="step-report"
            disabled={!displaySession}
            onClick={() => {
              if (!isTourDemoActive) setStep('report');
            }}
          >
            <FileCheck2 size={15} /> 3. Texto Final &amp; Qualidade
          </button>

          <button
            type="button"
            className="btn btn-sm"
            data-onboarding="btn-new-project"
            style={{ marginLeft: 'auto' }}
            onClick={() => {
              if (!isTourDemoActive) handleNewProject();
            }}
            title="Limpar proposição e emendas atuais para iniciar um novo projeto"
          >
            <FilePlus2 size={14} /> Novo Projeto
          </button>
        </nav>
      </div>

      <main className="main-content">
        {isTourDemoActive && onboardingDemo ? (
          <>
            <div className="onboarding-demo-banner">
              <span>
                <strong>Demonstração interativa do guia:</strong> exibindo simulação com o{' '}
                <em>PL fictício nº 123, de 2026</em> (seu projeto real permanece intacto).
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => handleCloseOnboarding(false)}
              >
                Sair da demonstração
              </button>
            </div>

            <div className="onboarding-demo-stage" aria-hidden="true">
              {activeOnboardingStage === 'intake' && (
                <IntakeView
                  key="demo-intake"
                  title={onboardingDemo.title}
                  initialText={onboardingDemo.initialText}
                  amendments={onboardingDemo.amendments}
                  onChangeTitle={noop}
                  onChangeInitialText={noop}
                  onImportStructuredInitial={noop}
                  onChangeAmendments={noop}
                  onImportSessionJson={noop}
                  onStartConsolidation={noop}
                />
              )}

              {(activeOnboardingStage === 'turns_t1' ||
                activeOnboardingStage === 'turns_t2') && (
                <TurnWorkbench
                  key={`demo-${activeOnboardingStage}`}
                  currentAst={
                    activeOnboardingStage === 'turns_t1'
                      ? onboardingDemo.turnsSessionT1.currentAst
                      : onboardingDemo.turnsSessionT2.currentAst
                  }
                  amendments={onboardingDemo.amendments}
                  turns={
                    activeOnboardingStage === 'turns_t1'
                      ? onboardingDemo.turnsSessionT1.turns
                      : onboardingDemo.turnsSessionT2.turns
                  }
                  llmConfig={DEFAULT_LLM_CONFIG}
                  apiKey=""
                  onCommitTurn={noop}
                  onRollbackToTurn={noop}
                  onFinishToReport={noop}
                />
              )}

              {(activeOnboardingStage === 'report_text' ||
                activeOnboardingStage === 'report_audit' ||
                activeOnboardingStage === 'report_export') && (
                <QualityReportView
                  key={`demo-${activeOnboardingStage}`}
                  session={onboardingDemo.finalSession}
                  report={onboardingDemo.finalReport}
                  initialSeverityFilter={
                    activeOnboardingStage === 'report_audit' ? 'issues' : 'all'
                  }
                  onApplyFinalRevision={noop}
                  onUndoLastFinalRevision={noop}
                  onRevertAllFinalRevisions={noop}
                  onDismissAlert={noop}
                  onRestoreDismissedAlert={noop}
                />
              )}
            </div>
          </>
        ) : (
          <>
            {step === 'intake' && (
              <IntakeView
                title={title}
                initialText={initialText}
                propositionMeta={propositionMeta}
                amendments={amendments}
                onChangeTitle={setTitle}
                onChangeInitialText={handleChangeInitialText}
                onImportStructuredInitial={handleImportStructuredInitial}
                onChangeAmendments={setAmendments}
                onImportSessionJson={handleImportSessionJson}
                onStartConsolidation={handleStartConsolidation}
              />
            )}

            {step === 'turns' && session && (
              <TurnWorkbench
                currentAst={session.currentAst}
                amendments={session.amendments}
                turns={session.turns}
                llmConfig={llmConfig}
                apiKey={apiKeyInMemory}
                onCommitTurn={handleCommitTurn}
                onRollbackToTurn={handleRollbackToTurn}
                onUpdateAmendment={handleUpdateAmendment}
                onFinishToReport={() => setStep('report')}
              />
            )}

            {step === 'report' && session && (
              <QualityReportView
                session={session}
                report={report}
                onApplyFinalRevision={handleApplyFinalRevision}
                onUndoLastFinalRevision={handleUndoLastFinalRevision}
                onRevertAllFinalRevisions={handleRevertAllFinalRevisions}
                onDismissAlert={handleDismissAlert}
                onRestoreDismissedAlert={handleRestoreDismissedAlert}
              />
            )}
          </>
        )}
      </main>

      {showLlmModal && (
        <LlmSettingsModal
          config={llmConfig}
          activeApiKey={apiKeyInMemory}
          onSaveConfig={(cfg, key) => {
            setLlmConfig(cfg);
            setApiKeyInMemory(key);
          }}
          onClearKey={handleClearApiKey}
          onClose={() => setShowLlmModal(false)}
        />
      )}

      <OnboardingModal
        isOpen={showOnboarding}
        onClose={handleCloseOnboarding}
        onStepChange={handleOnboardingStepChange}
        onOpenLlmSettings={() => {
          setShowOnboarding(false);
          setShowLlmModal(true);
        }}
      />
    </div>
  );
};

export default App;
