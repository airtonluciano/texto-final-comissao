import React, { useEffect, useState } from 'react';
import {
  FileCheck2,
  FileInput,
  FilePlus2,
  KeyRound,
  Layers,
  Scale,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  AmendmentInput,
  ConsolidationSession,
  DismissedAlertRecord,
  FinalRevisionRecord,
  LegislativeNode,
  LlmConfig,
  QualityReport,
  TurnSnapshot,
} from './core/ast/types';
import {
  cloneAst,
  parseLegislativeText,
  resetParserIdCounter,
} from './core/ast/parser';
import { generateQualityReport } from './core/auditor/lc95Auditor';
import { clearSessionOffline, loadSessionOffline, saveSessionOffline } from './io/storage';
import { DemoCase } from './data/demoSamples';
import { IntakeView } from './components/IntakeView';
import { TurnWorkbench } from './components/TurnWorkbench';
import { QualityReportView } from './components/QualityReportView';
import { LlmSettingsModal } from './components/LlmSettingsModal';

type AppStep = 'intake' | 'turns' | 'report';

const DEFAULT_LLM_CONFIG: LlmConfig = {
  enabled: false,
  provider: 'gemini',
  model: 'gemini-2.5-flash',
};

export const App: React.FC = () => {
  const [step, setStep] = useState<AppStep>('intake');
  const [title, setTitle] = useState('');
  const [initialText, setInitialText] = useState('');
  const [amendments, setAmendments] = useState<AmendmentInput[]>([]);
  const [session, setSession] = useState<ConsolidationSession | null>(null);
  const [allowedRenumberedLabels, setAllowedRenumberedLabels] = useState<string[]>([]);
  const [report, setReport] = useState<QualityReport | null>(null);

  // Estado da API Key: SOMENTE EM MEMÓRIA RAM por padrão
  const [llmConfig, setLlmConfig] = useState<LlmConfig>(DEFAULT_LLM_CONFIG);
  const [apiKeyInMemory, setApiKeyInMemory] = useState<string>('');
  const [showLlmModal, setShowLlmModal] = useState(false);

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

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

  // Restaura última sessão salva offline no IndexedDB (sem chaves de API)
  useEffect(() => {
    (async () => {
      const saved = await loadSessionOffline();
      if (saved) {
        setSession(saved);
        setTitle(saved.title);
        setInitialText(saved.initialText);
        setAmendments(saved.amendments);
      }
    })();
  }, []);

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

  const handleLoadDemo = (demo: DemoCase) => {
    setTitle(demo.name);
    setInitialText(demo.initialText);
    setAmendments(demo.amendments);
    setSession(null);
    setReport(null);
    setAllowedRenumberedLabels([]);
  };

  const handleStartConsolidation = () => {
    resetParserIdCounter();
    const initialAst = parseLegislativeText(initialText);
    const now = new Date().toISOString();
    const newSession: ConsolidationSession = {
      version: '1.0.0',
      id: `sess_${Date.now()}`,
      title: title.trim() || 'Proposição Legislativa',
      createdAt: now,
      updatedAt: now,
      initialText,
      initialAst,
      amendments,
      turns: [],
      postTurnsAst: cloneAst(initialAst),
      finalRevisions: [],
      dismissedAlerts: [],
      currentAst: initialAst,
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
    setAmendments([]);
    setSession(null);
    setReport(null);
    setAllowedRenumberedLabels([]);
    setStep('intake');
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <Scale size={26} />
          <div>
            <h1>Consolidador Legislativo — LC nº 95/1998</h1>
            <small>Consolidação em turnos com Trava Verbatim · 100% Offline-First</small>
          </div>
        </div>

        <div className="topbar-actions">
          <span className={`pill ${isOnline ? 'ok' : 'warn'}`}>
            {isOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
            {isOnline ? 'PWA Pronta (Offline-First)' : 'Modo Offline Ativo'}
          </span>

          {llmConfig.enabled && apiKeyInMemory ? (
            <>
              <span className="pill ok">
                <KeyRound size={13} /> BYOK: {llmConfig.model} (RAM)
              </span>
              <button
                type="button"
                className="btn btn-ghost-light btn-sm"
                onClick={handleClearApiKey}
                title="Apagar API Key da memória imediatamente"
              >
                <Trash2 size={13} /> Limpar chave
              </button>
            </>
          ) : (
            <span className="pill">Motor 100% Determinístico</span>
          )}

          <button
            type="button"
            className="btn btn-ghost-light btn-sm"
            onClick={() => setShowLlmModal(true)}
          >
            <KeyRound size={14} /> Configurar LLM (BYOK)
          </button>
        </div>
      </header>

      <nav className="stepper" aria-label="Etapas da Consolidação">
        <button
          type="button"
          className={`step-btn ${step === 'intake' ? 'active' : ''}`}
          onClick={() => setStep('intake')}
        >
          <FileInput size={15} /> 1. Texto Inicial &amp; Emendas
        </button>
        <button
          type="button"
          className={`step-btn ${step === 'turns' ? 'active' : ''}`}
          disabled={!session}
          onClick={() => setStep('turns')}
        >
          <Layers size={15} /> 2. Mesa de Turnos{' '}
          {session ? `(${session.turns.length}/${session.amendments.length})` : ''}
        </button>
        <button
          type="button"
          className={`step-btn ${step === 'report' ? 'active' : ''}`}
          disabled={!session}
          onClick={() => setStep('report')}
        >
          <FileCheck2 size={15} /> 3. Texto Final &amp; Qualidade LC 95/98
        </button>

        <button
          type="button"
          className="btn btn-sm"
          style={{ marginLeft: 'auto' }}
          onClick={handleNewProject}
          title="Limpar proposição e emendas atuais para iniciar um novo projeto"
        >
          <FilePlus2 size={14} /> Novo Projeto
        </button>
      </nav>

      <main className="main-content">
        {step === 'intake' && (
          <IntakeView
            title={title}
            initialText={initialText}
            amendments={amendments}
            onChangeTitle={setTitle}
            onChangeInitialText={setInitialText}
            onChangeAmendments={setAmendments}
            onLoadDemo={handleLoadDemo}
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
    </div>
  );
};

export default App;
