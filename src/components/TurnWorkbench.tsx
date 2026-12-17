import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Check,
  CheckCircle2,
  Cpu,
  History,
  ListOrdered,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  AffectedReference,
  AmendmentInput,
  ASTOperation,
  LegislativeNode,
  LlmConfig,
  NodeDiff,
  OperationType,
  TurnSnapshot,
} from '../core/ast/types';
import { flattenAst } from '../core/ast/parser';
import { verifyOperationsVerbatim } from '../core/verbatim/verbatimLock';
import { interpretAmendmentDeterministic } from '../core/interpreter/deterministicInterpreter';
import { interpretStructuredEtaAmendment } from '../core/interpreter/structuredEtaInterpreter';
import { interpretAmendmentWithLlm } from '../core/interpreter/llmInterpreter';
import { executeTurn } from '../core/engine/turnEngine';

const OPERATION_TYPE_LABELS: Record<OperationType, string> = {
  replace_node: 'Nova redação',
  replace_substring: 'Substituir trecho',
  insert_after: 'Inserir após',
  insert_before: 'Inserir antes',
  insert_first_child: 'Inserir como filho',
  delete_node: 'Suprimir',
  renumber_siblings: 'Renumerar',
  adjust_reference: 'Ajustar remissão',
  mark_prejudicada: 'Prejudicada',
};

const DIFF_ACTION_LABELS: Record<NodeDiff['action'], string> = {
  added: 'Adicionado',
  removed: 'Suprimido',
  modified: 'Alterado',
  renumbered: 'Renumerado',
};

const TURN_STATUS_LABELS: Record<TurnSnapshot['status'], string> = {
  applied: 'Aplicado',
  prejudicada: 'Prejudicada',
  skipped: 'Ignorado',
};

const INTERPRETER_MODE_LABELS: Record<
  'deterministic' | 'lexml_structured' | 'llm_byok' | 'manual',
  string
> = {
  deterministic: 'determinístico',
  lexml_structured: 'LexML estruturado',
  llm_byok: 'LLM',
  manual: 'manual',
};

interface Props {
  currentAst: LegislativeNode[];
  amendments: AmendmentInput[];
  turns: TurnSnapshot[];
  llmConfig: LlmConfig;
  apiKey: string;
  onCommitTurn: (snapshot: TurnSnapshot, renumberedLabels: string[]) => void;
  onRollbackToTurn: (turnIndex: number) => void;
  onUpdateAmendment?: (
    amendmentId: string,
    updates: { label: string; rawText: string; clearStructured?: boolean }
  ) => void;
  onFinishToReport: () => void;
}

export const TurnWorkbench: React.FC<Props> = ({
  currentAst,
  amendments,
  turns,
  llmConfig,
  apiKey,
  onCommitTurn,
  onRollbackToTurn,
  onUpdateAmendment,
  onFinishToReport,
}) => {
  const nextTurnIndex = turns.length;
  const activeAmendment: AmendmentInput | undefined = amendments[nextTurnIndex];
  const allDone = !activeAmendment;

  const flatNodes = useMemo(() => flattenAst(currentAst), [currentAst]);

  const [proposedOps, setProposedOps] = useState<ASTOperation[]>([]);
  const [interpreterMode, setInterpreterMode] = useState<
    'deterministic' | 'lexml_structured' | 'llm_byok' | 'manual'
  >('deterministic');
  const [explanation, setExplanation] = useState<string>('');
  const [interpreterStatus, setInterpreterStatus] = useState<'ok' | 'warn'>('ok');
  const [previewSnapshot, setPreviewSnapshot] = useState<TurnSnapshot | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [llmLoading, setLlmLoading] = useState(false);

  // Edição inline da emenda ativa no turno
  const [isEditingAmendment, setIsEditingAmendment] = useState(false);
  const [editAmendLabel, setEditAmendLabel] = useState('');
  const [editAmendText, setEditAmendText] = useState('');

  // Campos do Mapeador Manual Assistido
  const [manualOpType, setManualOpType] = useState<OperationType>('replace_node');
  const [manualTargetId, setManualTargetId] = useState<string>('');
  const [manualNewText, setManualNewText] = useState<string>('');
  const [manualTargetSub, setManualTargetSub] = useState<string>('');
  const [manualReplaceSub, setManualReplaceSub] = useState<string>('');

  // Ao mudar o turno ativo ou o texto da emenda, reinterpreta automaticamente (priorizando ETA/LexML estruturado quando disponível)
  useEffect(() => {
    setIsEditingAmendment(false);
    if (!activeAmendment) {
      setProposedOps([]);
      setPreviewSnapshot(null);
      setPreviewError(null);
      setExplanation('');
      setInterpreterStatus('ok');
      return;
    }
    const structuredRes = interpretStructuredEtaAmendment(activeAmendment, currentAst);
    if (structuredRes) {
      const recognized = structuredRes.operations.length > 0;
      setProposedOps(structuredRes.operations);
      setInterpreterMode(recognized ? 'lexml_structured' : 'manual');
      setExplanation(structuredRes.explanation);
      setInterpreterStatus(recognized ? 'ok' : 'warn');
    } else {
      const res = interpretAmendmentDeterministic(activeAmendment.rawText, currentAst);
      const recognized = res.operations.length > 0;
      setProposedOps(res.operations);
      setInterpreterMode(recognized ? 'deterministic' : 'manual');
      setExplanation(res.explanation);
      setInterpreterStatus(recognized ? 'ok' : 'warn');
    }
    setPreviewError(null);
    setManualTargetId(flatNodes[0]?.id ?? '');
    setManualNewText('');
    setManualTargetSub('');
    setManualReplaceSub('');
  }, [activeAmendment?.id, activeAmendment?.rawText, activeAmendment?.structured, currentAst]);

  // Sempre que proposedOps mudar, simula o turno para gerar pré-visualização de diff + Trava Verbatim
  useEffect(() => {
    let cancelled = false;
    if (!activeAmendment || proposedOps.length === 0) {
      setPreviewSnapshot(null);
      setPreviewError(null);
      return;
    }

    (async () => {
      const sim = await executeTurn({
        turnNumber: nextTurnIndex + 1,
        amendment: activeAmendment,
        currentAst,
        operations: proposedOps,
        interpreterMode,
      });
      if (cancelled) return;
      if (sim.ok && sim.snapshot) {
        setPreviewSnapshot(sim.snapshot);
        setPreviewError(null);
      } else {
        setPreviewSnapshot(null);
        setPreviewError(sim.error ?? 'Erro ao simular turno.');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [proposedOps, activeAmendment, currentAst, nextTurnIndex, interpreterMode]);

  const verbatimStatus = useMemo(() => {
    if (!activeAmendment || proposedOps.length === 0) return null;
    return verifyOperationsVerbatim(proposedOps, activeAmendment.rawText, currentAst);
  }, [proposedOps, activeAmendment, currentAst]);

  const handleRunLlm = async () => {
    if (!activeAmendment) return;
    setLlmLoading(true);
    setPreviewError(null);
    try {
      const res = await interpretAmendmentWithLlm(
        activeAmendment.rawText,
        currentAst,
        llmConfig,
        apiKey
      );
      const recognized = res.operations.length > 0;
      setProposedOps(res.operations);
      setInterpreterMode('llm_byok');
      setExplanation(res.explanation);
      setInterpreterStatus(recognized ? 'ok' : 'warn');
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Erro ao consultar LLM BYOK.');
    } finally {
      setLlmLoading(false);
    }
  };

  const handleAddManualOp = () => {
    if (!manualTargetId && manualOpType !== 'mark_prejudicada') return;
    const targetNode = flatNodes.find((n) => n.id === manualTargetId);
    const op: ASTOperation = {
      id: `op_manual_${Date.now()}`,
      type: manualOpType,
      targetNodeId: manualTargetId || undefined,
      targetDescription: targetNode ? targetNode.label || targetNode.type : undefined,
      newText:
        manualOpType === 'replace_node' ||
        manualOpType === 'insert_after' ||
        manualOpType === 'insert_before'
          ? manualNewText
          : undefined,
      targetSubstring: manualOpType === 'replace_substring' ? manualTargetSub : undefined,
      replacementSubstring: manualOpType === 'replace_substring' ? manualReplaceSub : undefined,
      proposedBy: 'manual',
      reason: 'Operação mapeada manualmente pelo operador.',
    };
    setProposedOps((prev) => [...prev, op]);
    setInterpreterMode('manual');
    setManualNewText('');
    setManualTargetSub('');
    setManualReplaceSub('');
  };

  const handleStartEditAmendment = () => {
    if (!activeAmendment) return;
    setEditAmendLabel(activeAmendment.label);
    setEditAmendText(activeAmendment.rawText);
    setIsEditingAmendment(true);
  };

  const handleCancelEditAmendment = () => {
    setIsEditingAmendment(false);
    setEditAmendLabel('');
    setEditAmendText('');
  };

  const handleSaveEditAmendment = () => {
    if (!activeAmendment || !onUpdateAmendment) return;
    const trimmedText = editAmendText.trim();
    if (!trimmedText) return;
    const textChanged = trimmedText !== activeAmendment.rawText.trim();
    onUpdateAmendment(activeAmendment.id, {
      label: editAmendLabel.trim() || activeAmendment.label,
      rawText: trimmedText,
      clearStructured: textChanged,
    });
    setIsEditingAmendment(false);
  };

  const handleRemoveOp = (opId: string) => {
    setProposedOps((prev) => prev.filter((o) => o.id !== opId));
  };

  const handleConfirmTurn = async () => {
    if (!activeAmendment || proposedOps.length === 0) return;
    const res = await executeTurn({
      turnNumber: nextTurnIndex + 1,
      amendment: activeAmendment,
      currentAst,
      operations: proposedOps,
      interpreterMode,
    });
    if (!res.ok || !res.snapshot) {
      setPreviewError(res.error ?? 'Falha ao efetivar turno.');
      return;
    }
    onCommitTurn(res.snapshot, res.renumberedLabels ?? []);
  };

  const handleMarkPrejudicada = async () => {
    if (!activeAmendment) return;
    const res = await executeTurn({
      turnNumber: nextTurnIndex + 1,
      amendment: activeAmendment,
      currentAst,
      operations: [
        {
          id: `op_prej_${Date.now()}`,
          type: 'mark_prejudicada',
          proposedBy: 'manual',
          reason: 'Declarada prejudicada pelo operador (conflito ou perda de objeto).',
        },
      ],
      interpreterMode: 'manual',
    });
    if (res.ok && res.snapshot) {
      onCommitTurn(res.snapshot, []);
    }
  };

  const handleOfferRenumberOwnArticles = () => {
    const firstOwnArticle = flatNodes.find((n) => n.type === 'artigo' && !n.inAmendmentBlock);
    if (!firstOwnArticle) return;
    setProposedOps((prev) => [
      ...prev,
      {
        id: `op_renum_${Date.now()}`,
        type: 'renumber_siblings',
        targetNodeId: firstOwnArticle.id,
        targetDescription: 'Renumeração sequencial dos artigos próprios da proposição',
        proposedBy: 'manual',
        reason: 'Renumeração controlada autorizada pelo operador (texto próprio).',
      },
    ]);
  };

  const findApprovedOpForRef = (ref: AffectedReference): ASTOperation | undefined =>
    proposedOps.find(
      (o) =>
        o.type === 'adjust_reference' &&
        o.targetNodeId === ref.sourceNodeId &&
        o.targetSubstring === ref.matchedText
    );

  const handleApproveReferenceAdjustment = (ref: AffectedReference) => {
    if (!ref.matchedText || !ref.suggestedText) return;
    if (findApprovedOpForRef(ref)) return;
    setProposedOps((prev) => [
      ...prev,
      {
        id: `op_adjref_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: 'adjust_reference',
        targetNodeId: ref.sourceNodeId,
        targetDescription: `${ref.sourceLabel}: "${ref.matchedText}" → "${ref.suggestedText}"`,
        targetSubstring: ref.matchedText,
        replacementSubstring: ref.suggestedText,
        approvedReferenceAdjustment: true,
        proposedBy: 'manual',
        reason: `Ajuste de remissão aprovado pelo operador: antigo ${ref.oldTargetLabel ?? ref.referencedKey} renumerado para ${ref.newTargetLabel ?? ref.suggestedText}.`,
      },
    ]);
  };

  return (
    <div className="grid-2">
      {/* Coluna Esquerda: Emenda do Turno + Mapeamento */}
      <div>
        {allDone ? (
          <div className="card">
            <div className="alert alert-ok">
              <CheckCircle2 size={20} style={{ flexShrink: 0 }} />
              <div>
                <strong>Todos os turnos foram concluídos!</strong> Todas as {amendments.length}{' '}
                emendas da fila foram processadas turno a turno com integridade verbatim.
              </div>
            </div>
            <button type="button" className="btn btn-accent" onClick={onFinishToReport}>
              Ver Texto Final e Relatório de Qualidade <ArrowRight size={16} />
            </button>
          </div>
        ) : (
          <div className="card" data-onboarding="turn-active-card" style={{ marginBottom: '1.1rem' }}>
            <div className="card-header">
              <h2>
                Turno {nextTurnIndex + 1} de {amendments.length}: {activeAmendment.label}
              </h2>
              <div className="row-gap">
                {onUpdateAmendment && !isEditingAmendment && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={handleStartEditAmendment}
                    title="Editar o comando ou texto da emenda e reinterpretar este turno"
                  >
                    <Pencil size={14} /> Editar Emenda
                  </button>
                )}
                {llmConfig.enabled && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleRunLlm}
                    disabled={llmLoading}
                  >
                    <Sparkles size={14} />{' '}
                    {llmLoading ? 'Extraindo via LLM...' : `Interpretar via ${llmConfig.model}`}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={handleMarkPrejudicada}
                  title="Registrar emenda como prejudicada sem alterar o texto"
                >
                  <Ban size={14} /> Marcar como Prejudicada
                </button>
              </div>
            </div>

            {isEditingAmendment ? (
              <div
                style={{
                  background: '#f8fafc',
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  padding: '0.8rem',
                  marginBottom: '0.85rem',
                }}
              >
                <div className="field-group" style={{ marginBottom: '0.5rem' }}>
                  <label htmlFor="turn-edit-amend-label">Identificação da Emenda</label>
                  <input
                    id="turn-edit-amend-label"
                    type="text"
                    value={editAmendLabel}
                    onChange={(e) => setEditAmendLabel(e.target.value)}
                  />
                </div>
                <div className="field-group" style={{ marginBottom: '0.55rem' }}>
                  <label htmlFor="turn-edit-amend-text">Texto Literal da Emenda</label>
                  <textarea
                    id="turn-edit-amend-text"
                    className="mono"
                    rows={8}
                    value={editAmendText}
                    onChange={(e) => setEditAmendText(e.target.value)}
                  />
                </div>
                {activeAmendment.structured && (
                  <div className="help-text" style={{ marginBottom: '0.55rem' }}>
                    Ao alterar o texto de uma emenda estruturada (ETA/LexML), o turno passará a
                    interpretar a redação editada acima.
                  </div>
                )}
                <div className="row-gap">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleSaveEditAmendment}
                    disabled={!editAmendText.trim()}
                  >
                    <Check size={14} /> Salvar e reinterpretar
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={handleCancelEditAmendment}
                  >
                    <X size={14} /> Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <div
                className="mono-box"
                style={{
                  background: '#f8fafc',
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  padding: '0.8rem',
                  whiteSpace: 'pre-wrap',
                  marginBottom: '0.85rem',
                }}
              >
                {activeAmendment.rawText}
              </div>
            )}

            {explanation && (
              <div
                className={`alert ${interpreterStatus === 'warn' ? 'alert-warn' : 'alert-ok'}`}
                style={{ marginBottom: '0.75rem' }}
              >
                {interpreterStatus === 'warn' ? (
                  <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                ) : (
                  <Cpu size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                )}
                <div>
                  <strong>Interpretador ({INTERPRETER_MODE_LABELS[interpreterMode]}):</strong> {explanation}
                </div>
              </div>
            )}

            {/* Lista de Operações Propostas */}
            <div style={{ marginBottom: '0.85rem' }}>
              <strong style={{ fontSize: '0.86rem' }}>
                Operações propostas para este turno ({proposedOps.length}):
              </strong>
              {proposedOps.length === 0 ? (
                <div className="help-text">
                  Nenhuma operação mapeada ainda. Use o Mapeador Manual Assistido abaixo (ou o
                  conector LLM BYOK) para definir a operação exata.
                </div>
              ) : (
                <div style={{ marginTop: '0.45rem' }}>
                  {proposedOps.map((op) => (
                    <div key={op.id} className="amendment-item" style={{ padding: '0.55rem 0.7rem' }}>
                      <div className="amendment-item-head" style={{ marginBottom: 0 }}>
                        <span style={{ fontSize: '0.83rem' }}>
                          <span className="badge badge-info" style={{ marginRight: 6 }}>
                            {OPERATION_TYPE_LABELS[op.type]}
                          </span>
                          <strong>{op.targetDescription || op.targetNodeId || '—'}</strong>
                        </span>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => handleRemoveOp(op.id)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                      {op.newText && (
                        <div className="help-text mono-box">Texto: "{op.newText}"</div>
                      )}
                      {op.targetSubstring && (
                        <div className="help-text mono-box">
                          "{op.targetSubstring}" → "{op.replacementSubstring ?? ''}"
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Mapeador Manual Assistido (100% offline e verbatim) */}
            <details
              open={proposedOps.length === 0}
              style={{
                background: '#f8fafc',
                border: '1px solid var(--border)',
                borderRadius: 8,
                padding: '0.7rem 0.85rem',
              }}
            >
              <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '0.86rem' }}>
                Mapeador Manual Assistido (seleção literal da emenda)
              </summary>
              <div style={{ marginTop: '0.7rem' }}>
                <div className="field-group">
                  <label>Tipo de Operação</label>
                  <select
                    value={manualOpType}
                    onChange={(e) => setManualOpType(e.target.value as OperationType)}
                  >
                    <option value="replace_node">Substituir redação do dispositivo</option>
                    <option value="replace_substring">Substituir/suprimir trecho dentro do dispositivo</option>
                    <option value="insert_after">Acrescentar dispositivo após o alvo</option>
                    <option value="insert_before">Acrescentar dispositivo antes do alvo</option>
                    <option value="delete_node">Suprimir dispositivo (apenas texto próprio)</option>
                  </select>
                </div>

                <div className="field-group">
                  <label>Dispositivo-Alvo na Proposição Atual</label>
                  <select
                    value={manualTargetId}
                    onChange={(e) => setManualTargetId(e.target.value)}
                  >
                    {flatNodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.inAmendmentBlock ? '[Art. 12] ' : ''}
                        {n.label || n.type} — {n.text.slice(0, 70)}
                      </option>
                    ))}
                  </select>
                </div>

                {(manualOpType === 'replace_node' ||
                  manualOpType === 'insert_after' ||
                  manualOpType === 'insert_before') && (
                  <div className="field-group">
                    <label>Texto Literal Copiado da Emenda (validado pela Trava Verbatim)</label>
                    <textarea
                      className="mono"
                      rows={3}
                      value={manualNewText}
                      onChange={(e) => setManualNewText(e.target.value)}
                      placeholder="Cole exatamente o trecho literal presente na emenda acima..."
                    />
                  </div>
                )}

                {manualOpType === 'replace_substring' && (
                  <>
                    <div className="field-group">
                      <label>Trecho exato a localizar no dispositivo-alvo</label>
                      <input
                        type="text"
                        value={manualTargetSub}
                        onChange={(e) => setManualTargetSub(e.target.value)}
                        placeholder='Ex.: trinta dias'
                      />
                    </div>
                    <div className="field-group">
                      <label>Trecho literal substituto da emenda (deixe vazio para suprimir)</label>
                      <input
                        type="text"
                        value={manualReplaceSub}
                        onChange={(e) => setManualReplaceSub(e.target.value)}
                        placeholder='Ex.: sessenta dias'
                      />
                    </div>
                  </>
                )}

                <div className="row-gap">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleAddManualOp}
                  >
                    <Plus size={14} /> Adicionar Operação ao Turno
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={handleOfferRenumberOwnArticles}
                    title="Renumera artigos do texto próprio (vedado em blocos Art. 12)"
                  >
                    <ListOrdered size={14} /> + Renumerar Artigos Próprios
                  </button>
                </div>
              </div>
            </details>
          </div>
        )}

        {/* Histórico de Turnos + Rollback */}
        <div className="card">
          <div className="card-header">
            <h3>
              <History size={16} /> Linha do Tempo dos Turnos ({turns.length})
            </h3>
            {turns.length > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onRollbackToTurn(0)}
                title="Voltar ao texto inicial (desfazer todos os turnos)"
              >
                <RotateCcw size={13} /> Voltar ao Texto Inicial
              </button>
            )}
          </div>
          {turns.length === 0 ? (
            <div className="help-text">Nenhum turno efetivado ainda.</div>
          ) : (
            turns.map((t, idx) => (
              <div key={`${t.turnNumber}-${t.amendmentId}`} className="timeline-item">
                <div>
                  <strong style={{ fontSize: '0.86rem' }}>
                    Turno {t.turnNumber}: {t.amendmentLabel}
                  </strong>{' '}
                  <span
                    className={`badge ${
                      t.status === 'applied' ? 'badge-ok' : 'badge-warn'
                    }`}
                  >
                    {TURN_STATUS_LABELS[t.status]}
                  </span>
                  <div className="help-text">
                    {t.diffs.length} alteração(ões)
                    {(t.referenceAdjustments?.length ?? 0) > 0
                      ? ` · ${t.referenceAdjustments!.length} ajuste(s) de remissão`
                      : ''}{' '}
                    · Hash: <code>{t.hashAfter.slice(0, 12)}</code>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onRollbackToTurn(idx)}
                  title="Desfazer a partir deste turno"
                >
                  <RotateCcw size={13} /> Desfazer daqui
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Coluna Direita: Pré-visualização Verbatim + Diff + Confirmação */}
      <div>
        <div className="card" data-onboarding="turn-preview-panel">
          <div className="card-header">
            <h3>
              <ShieldCheck size={18} /> Pré-visualização do Turno &amp; Trava Verbatim
            </h3>
            {!allDone && (
              <button
                type="button"
                className="btn btn-accent"
                disabled={!previewSnapshot || Boolean(previewError)}
                onClick={handleConfirmTurn}
              >
                <CheckCircle2 size={16} /> Confirmar Turno {nextTurnIndex + 1}
              </button>
            )}
          </div>

          {previewError && (
            <div className="alert alert-error">
              <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>Operação Bloqueada:</strong> {previewError}
              </div>
            </div>
          )}

          {verbatimStatus?.valid && !previewError && (
            <div className="alert alert-ok">
              <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>Trava Verbatim Aprovada:</strong> 100% dos trechos inseridos correspondem
                literalmente ao texto da emenda deste turno (0 palavras externas).
              </div>
            </div>
          )}

          {previewSnapshot && previewSnapshot.affectedReferences.length > 0 && (
            <div className="alert alert-warn" style={{ flexDirection: 'column', gap: '0.45rem' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem' }}>
                <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>Atenção — Remissões Internas Afetadas ({previewSnapshot.affectedReferences.length}):</strong>{' '}
                  nenhuma remissão é alterada automaticamente. Revise cada ocorrência abaixo e, caso
                  refira-se a esta proposição, aprove o ajuste individual em técnica legislativa:
                </div>
              </div>
              <ul style={{ margin: '0.2rem 0 0', paddingLeft: '1.25rem', width: '100%' }}>
                {previewSnapshot.affectedReferences.map((ref) => {
                  const approvedOp = findApprovedOpForRef(ref);
                  return (
                    <li key={ref.id} style={{ marginBottom: '0.55rem' }}>
                      <div>
                        <span
                          className={`badge ${
                            ref.reason === 'deleted' ? 'badge-error' : 'badge-warn'
                          }`}
                          style={{ marginRight: 6 }}
                        >
                          {ref.reason === 'deleted' ? 'Supressão' : 'Renumeração'}
                        </span>
                        <strong>{ref.sourceLabel}:</strong> &ldquo;{ref.excerpt}&rdquo;
                      </div>
                      {ref.reason === 'renumbered' && ref.matchedText && ref.suggestedText && (
                        <div className="row-gap" style={{ marginTop: '0.35rem' }}>
                          <span style={{ fontSize: '0.8rem' }}>
                            Antigo <strong>{ref.oldTargetLabel}</strong> →{' '}
                            <strong>{ref.newTargetLabel}</strong>
                          </span>
                          {approvedOp ? (
                            <>
                              <span className="badge badge-ok">
                                Ajuste aprovado ({ref.matchedText} → {ref.suggestedText})
                              </span>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => handleRemoveOp(approvedOp.id)}
                              >
                                Desfazer ajuste
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => handleApproveReferenceAdjustment(ref)}
                            >
                              Aprovar ajuste (&ldquo;{ref.matchedText}&rdquo; → &ldquo;{ref.suggestedText}&rdquo;)
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {previewSnapshot ? (
            <div>
              {previewSnapshot.diffs.map((d, idx) => (
                <div key={`${d.nodeId}-${idx}`} className="diff-box">
                  <div style={{ marginBottom: '0.35rem' }}>
                    <span
                      className={`badge ${
                        d.action === 'added'
                          ? 'badge-ok'
                          : d.action === 'removed'
                            ? 'badge-error'
                            : 'badge-info'
                      }`}
                    >
                      {DIFF_ACTION_LABELS[d.action]}
                    </span>{' '}
                    <strong>{d.nodeLabel}</strong>
                  </div>
                  <div style={{ fontFamily: 'Georgia, serif', lineHeight: 1.6 }}>
                    {d.wordDiff.map((chunk, cIdx) => {
                      if (chunk.kind === 'added') {
                        return (
                          <span key={cIdx} className="diff-added">
                            {chunk.text}
                          </span>
                        );
                      }
                      if (chunk.kind === 'removed') {
                        return (
                          <span key={cIdx} className="diff-removed">
                            {chunk.text}
                          </span>
                        );
                      }
                      return <span key={cIdx}>{chunk.text}</span>;
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="help-text">
              {allDone
                ? 'Todos os turnos foram efetivados. Avance para o Relatório de Qualidade.'
                : 'Aguardando operações válidas para exibir o diff palavra-a-palavra deste turno.'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
