import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Check,
  CheckCircle2,
  FileUp,
  FolderOpen,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  AmendmentInput,
  LegislativeNode,
  PropositionMetadata,
} from '../core/ast/types';
import { readTextOrDocxFile, stripNonSubstantiveBillTail } from '../io/docxImport';
import {
  checkPropositionCompatibility,
  importLexmlInitialPackage,
} from '../io/lexmlImport';
import { importEtaAmendmentFile } from '../io/etaAmendmentImport';

interface Props {
  title: string;
  initialText: string;
  propositionMeta?: PropositionMetadata;
  amendments: AmendmentInput[];
  onChangeTitle: (title: string) => void;
  onChangeInitialText: (text: string) => void;
  onImportStructuredInitial: (
    nodes: LegislativeNode[],
    serializedText: string,
    meta: PropositionMetadata,
    suggestedTitle: string
  ) => void;
  onChangeAmendments: (amendments: AmendmentInput[]) => void;
  onImportSessionJson: (file: File) => void;
  onStartConsolidation: () => void;
}

export const IntakeView: React.FC<Props> = ({
  title,
  initialText,
  propositionMeta,
  amendments,
  onChangeTitle,
  onChangeInitialText,
  onImportStructuredInitial,
  onChangeAmendments,
  onImportSessionJson,
  onStartConsolidation,
}) => {
  const [newAmendLabel, setNewAmendLabel] = useState('');
  const [newAmendText, setNewAmendText] = useState('');
  const [editingAmendId, setEditingAmendId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const [editingText, setEditingText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [compatWarnings, setCompatWarnings] = useState<string[]>([]);

  const initialFileRef = useRef<HTMLInputElement>(null);
  const amendFileRef = useRef<HTMLInputElement>(null);
  const sessionFileRef = useRef<HTMLInputElement>(null);

  const recomputeCompatWarnings = (
    meta: PropositionMetadata | undefined,
    text: string,
    list: AmendmentInput[]
  ) => {
    const warnings: string[] = [];
    for (const am of list) {
      if (!am.structured) continue;
      const msg = checkPropositionCompatibility(meta, text, am.structured);
      if (msg) warnings.push(`${am.label}: ${msg}`);
    }
    setCompatWarnings(warnings);
  };

  const handleImportInitial = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportNotice(null);
    const lower = file.name.toLowerCase();
    try {
      if (lower.endsWith('.zip') || lower.endsWith('.xml')) {
        const res = await importLexmlInitialPackage(file);
        onImportStructuredInitial(res.nodes, res.serializedText, res.meta, res.suggestedTitle);
        setImportNotice(
          `Pacote LexML importado com ${res.nodes.length} bloco(s)/artigo(s) estruturados${res.meta.hasPlaceholderEpigrafe ? ' (minuta ainda não numerada — preencha número e ano na epígrafe)' : ''}.`
        );
        recomputeCompatWarnings(res.meta, res.serializedText, amendments);
      } else {
        const content = await readTextOrDocxFile(file);
        const cleaned = stripNonSubstantiveBillTail(content);
        onChangeInitialText(cleaned.text);
        if (cleaned.discardedHeading) {
          setImportNotice(
            `Trecho não substantivo descartado na importação a partir de "${cleaned.discardedHeading}" (${cleaned.discardedLinesCount} linha(s) removida(s)).`
          );
        }
        if (!title.trim()) {
          onChangeTitle(file.name.replace(/\.(docx|txt|md)$/i, ''));
        }
        recomputeCompatWarnings(undefined, cleaned.text, amendments);
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Erro ao ler arquivo.');
    } finally {
      e.target.value = '';
    }
  };

  const handleImportAmendmentFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setImportError(null);
    const nextList = [...amendments];
    try {
      for (const file of files) {
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.pdf') || lower.endsWith('.xml')) {
          const parsed = await importEtaAmendmentFile(file);
          nextList.push(parsed);
        } else {
          const content = await readTextOrDocxFile(file);
          const nextNum = nextList.length + 1;
          nextList.push({
            id: `amend_${Date.now()}_${nextNum}`,
            label: file.name.replace(/\.(docx|txt|md)$/i, '') || `Emenda nº ${nextNum}`,
            rawText: content,
          });
        }
      }
      onChangeAmendments(nextList);
      recomputeCompatWarnings(propositionMeta, initialText, nextList);
    } catch (err) {
      if (nextList.length > amendments.length) {
        onChangeAmendments(nextList);
        recomputeCompatWarnings(propositionMeta, initialText, nextList);
      }
      setImportError(err instanceof Error ? err.message : 'Erro ao importar emenda.');
    } finally {
      e.target.value = '';
    }
  };

  const handleAddAmendment = () => {
    const text = newAmendText.trim();
    if (!text) return;
    const nextNum = amendments.length + 1;
    const nextList = [
      ...amendments,
      {
        id: `amend_${Date.now()}_${nextNum}`,
        label: newAmendLabel.trim() || `Emenda nº ${nextNum}`,
        rawText: text,
      },
    ];
    onChangeAmendments(nextList);
    setNewAmendLabel('');
    setNewAmendText('');
  };

  const moveAmendment = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= amendments.length) return;
    const copy = [...amendments];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    onChangeAmendments(copy);
  };

  const removeAmendment = (id: string) => {
    if (editingAmendId === id) {
      setEditingAmendId(null);
      setEditingLabel('');
      setEditingText('');
    }
    const nextList = amendments.filter((a) => a.id !== id);
    onChangeAmendments(nextList);
    recomputeCompatWarnings(propositionMeta, initialText, nextList);
  };

  const startEditAmendment = (am: AmendmentInput) => {
    setEditingAmendId(am.id);
    setEditingLabel(am.label);
    setEditingText(am.rawText);
  };

  const cancelEditAmendment = () => {
    setEditingAmendId(null);
    setEditingLabel('');
    setEditingText('');
  };

  const saveEditAmendment = (id: string) => {
    const trimmedText = editingText.trim();
    if (!trimmedText) return;
    const nextList = amendments.map((am, idx) => {
      if (am.id !== id) return am;
      const textChanged = trimmedText !== am.rawText.trim();
      return {
        ...am,
        label: editingLabel.trim() || `Emenda nº ${idx + 1}`,
        rawText: trimmedText,
        // Se uma emenda estruturada ETA teve o texto editado manualmente, passa a usar interpretação textual
        structured: textChanged ? undefined : am.structured,
      };
    });
    onChangeAmendments(nextList);
    recomputeCompatWarnings(propositionMeta, initialText, nextList);
    cancelEditAmendment();
  };

  return (
    <div>
      <div className="card" style={{ marginBottom: '1.1rem' }}>
        <div className="card-header">
          <h2>
            <BookOpen size={18} /> Iniciar Consolidação
          </h2>
          <div className="row-gap">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => sessionFileRef.current?.click()}
            >
              <FolderOpen size={14} /> Abrir Sessão (.json)
            </button>
            <input
              ref={sessionFileRef}
              type="file"
              accept=".json"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportSessionJson(file);
                e.target.value = '';
              }}
            />
          </div>
        </div>
        <div className="field-group" style={{ marginBottom: 0 }}>
          <label htmlFor="session-title">Identificação da Proposição</label>
          <input
            id="session-title"
            type="text"
            value={title}
            onChange={(e) => onChangeTitle(e.target.value)}
            placeholder="Ex.: Projeto de Lei nº 42/2026 — Redação Final"
          />
        </div>
      </div>

      {importError && <div className="alert alert-error">{importError}</div>}

      {compatWarnings.length > 0 && (
        <div className="alert alert-warn" style={{ flexDirection: 'column', gap: '0.35rem' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem' }}>
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <strong>Atenção — Verificação de compatibilidade entre emenda e texto inicial:</strong>
          </div>
          <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
            {compatWarnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid-2">
        {/* Coluna 1: Texto Inicial */}
        <div className="card">
          <div className="card-header">
            <h3>1. Texto Inicial da Proposição</h3>
            <div className="row-gap">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => initialFileRef.current?.click()}
              >
                <FileUp size={14} /> Importar .docx / .txt / LexML (.zip/.xml)
              </button>
              <input
                ref={initialFileRef}
                type="file"
                accept=".txt,.md,.docx,.zip,.xml"
                style={{ display: 'none' }}
                onChange={handleImportInitial}
              />
            </div>
          </div>
          {importNotice && (
            <div className="alert alert-ok" style={{ marginBottom: '0.65rem' }}>
              <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>{importNotice}</div>
            </div>
          )}
          <textarea
            className="mono"
            rows={20}
            value={initialText}
            onChange={(e) => {
              if (!e.target.value.trim()) setImportNotice(null);
              onChangeInitialText(e.target.value);
              recomputeCompatWarnings(undefined, e.target.value, amendments);
            }}
            placeholder="Cole aqui o texto integral inicial da proposição legislativa (ou importe arquivo .docx, .txt ou pacote LexML .zip/.xml)..."
          />
          <div className="help-text">
            Nenhuma palavra do texto inicial será alterada automaticamente. Todo o conteúdo é
            preservado verbatim na árvore sintática legislativa.
          </div>
        </div>

        {/* Coluna 2: Fila de Emendas Aprovadas */}
        <div className="card">
          <div className="card-header">
            <h3>2. Fila de Emendas Aprovadas ({amendments.length})</h3>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => amendFileRef.current?.click()}
            >
              <FileUp size={14} /> Importar Emenda (.pdf / .xml / .docx / .txt)
            </button>
            <input
              ref={amendFileRef}
              type="file"
              accept=".txt,.md,.docx,.pdf,.xml"
              multiple
              style={{ display: 'none' }}
              onChange={handleImportAmendmentFile}
            />
          </div>

          <div
            style={{
              background: '#f8fafc',
              border: '1px solid var(--border)',
              borderRadius: 8,
              padding: '0.75rem',
              marginBottom: '0.9rem',
            }}
          >
            <div className="field-group" style={{ marginBottom: '0.5rem' }}>
              <label htmlFor="new-amend-label">Identificação da Emenda</label>
              <input
                id="new-amend-label"
                type="text"
                value={newAmendLabel}
                onChange={(e) => setNewAmendLabel(e.target.value)}
                placeholder={`Emenda nº ${amendments.length + 1}`}
              />
            </div>
            <div className="field-group" style={{ marginBottom: '0.55rem' }}>
              <label htmlFor="new-amend-text">Texto Literal da Emenda Aprovada</label>
              <textarea
                id="new-amend-text"
                className="mono"
                rows={4}
                value={newAmendText}
                onChange={(e) => setNewAmendText(e.target.value)}
                placeholder='Ex.: Dê-se ao art. 2º a seguinte redação: "..." ou Suprima-se o art. 4º.'
              />
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleAddAmendment}
              disabled={!newAmendText.trim()}
            >
              <Plus size={14} /> Adicionar à Fila de Turnos
            </button>
          </div>

          {amendments.length === 0 ? (
            <div className="help-text">
              Nenhuma emenda na fila. Você pode importar PDF/XML do Editor de Emendas, arquivos
              .docx/.txt, adicionar manualmente acima ou avançar direto para auditar o texto inicial.
            </div>
          ) : (
            <div style={{ maxHeight: 330, overflowY: 'auto' }}>
              {amendments.map((am, idx) => (
                <div key={am.id} className="amendment-item">
                  <div className="amendment-item-head">
                    <div className="row-gap">
                      <strong>
                        Turno {idx + 1}: {am.label}
                      </strong>
                      {am.structured &&
                        (am.structured.editMode === 'emenda' ||
                          am.structured.editMode === 'substituicaoTermo') && (
                          <span className="badge badge-info">
                            LexML Estruturada (
                            {am.structured.instructions.length ||
                              (am.structured.termReplacement ? 1 : 0)}{' '}
                            op.)
                          </span>
                        )}
                      {am.structured?.editMode === 'emendaTextoLivre' && (
                        <span className="badge badge-warn">ETA Texto Livre</span>
                      )}
                    </div>
                    <div className="row-gap">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => startEditAmendment(am)}
                        disabled={editingAmendId === am.id}
                        title="Editar identificação e texto da emenda"
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => moveAmendment(idx, -1)}
                        disabled={idx === 0}
                        title="Mover para cima"
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => moveAmendment(idx, 1)}
                        disabled={idx === amendments.length - 1}
                        title="Mover para baixo"
                      >
                        <ArrowDown size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => removeAmendment(am.id)}
                        title="Remover emenda"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                  {editingAmendId === am.id ? (
                    <div
                      style={{
                        marginTop: '0.5rem',
                        background: '#ffffff',
                        border: '1px solid var(--border)',
                        borderRadius: 6,
                        padding: '0.65rem',
                      }}
                    >
                      <div className="field-group" style={{ marginBottom: '0.45rem' }}>
                        <label htmlFor={`edit-amend-label-${am.id}`}>Identificação da Emenda</label>
                        <input
                          id={`edit-amend-label-${am.id}`}
                          type="text"
                          value={editingLabel}
                          onChange={(e) => setEditingLabel(e.target.value)}
                        />
                      </div>
                      <div className="field-group" style={{ marginBottom: '0.5rem' }}>
                        <label htmlFor={`edit-amend-text-${am.id}`}>Texto Literal da Emenda</label>
                        <textarea
                          id={`edit-amend-text-${am.id}`}
                          className="mono"
                          rows={6}
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                        />
                      </div>
                      {am.structured && (
                        <div className="help-text" style={{ marginBottom: '0.5rem' }}>
                          Ao alterar o texto de uma emenda importada do ETA/LexML, ela passará a ser
                          interpretada a partir do texto editado.
                        </div>
                      )}
                      <div className="row-gap">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => saveEditAmendment(am.id)}
                          disabled={!editingText.trim()}
                        >
                          <Check size={13} /> Salvar alterações
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={cancelEditAmendment}
                        >
                          <X size={13} /> Cancelar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="amendment-preview">{am.rawText}</div>
                  )}
                </div>
              ))}
            </div>
          )}

          <div style={{ marginTop: '1rem', display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn btn-accent"
              disabled={!initialText.trim()}
              onClick={onStartConsolidation}
            >
              Iniciar Consolidação por Turnos <ArrowRight size={16} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
