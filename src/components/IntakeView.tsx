import React, { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  FileUp,
  FolderOpen,
  Plus,
  Trash2,
} from 'lucide-react';
import { AmendmentInput } from '../core/ast/types';
import { readTextOrDocxFile, stripNonSubstantiveBillTail } from '../io/docxImport';

interface Props {
  title: string;
  initialText: string;
  amendments: AmendmentInput[];
  onChangeTitle: (title: string) => void;
  onChangeInitialText: (text: string) => void;
  onChangeAmendments: (amendments: AmendmentInput[]) => void;
  onImportSessionJson: (file: File) => void;
  onStartConsolidation: () => void;
}

export const IntakeView: React.FC<Props> = ({
  title,
  initialText,
  amendments,
  onChangeTitle,
  onChangeInitialText,
  onChangeAmendments,
  onImportSessionJson,
  onStartConsolidation,
}) => {
  const [newAmendLabel, setNewAmendLabel] = useState('');
  const [newAmendText, setNewAmendText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  const initialFileRef = useRef<HTMLInputElement>(null);
  const amendFileRef = useRef<HTMLInputElement>(null);
  const sessionFileRef = useRef<HTMLInputElement>(null);

  const handleImportInitial = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportNotice(null);
    try {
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
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Erro ao ler arquivo.');
    } finally {
      e.target.value = '';
    }
  };

  const handleImportAmendmentFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    try {
      const content = await readTextOrDocxFile(file);
      const nextNum = amendments.length + 1;
      onChangeAmendments([
        ...amendments,
        {
          id: `amend_${Date.now()}_${nextNum}`,
          label: file.name.replace(/\.(docx|txt|md)$/i, '') || `Emenda nº ${nextNum}`,
          rawText: content,
        },
      ]);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Erro ao importar emenda.');
    } finally {
      e.target.value = '';
    }
  };

  const handleAddAmendment = () => {
    const text = newAmendText.trim();
    if (!text) return;
    const nextNum = amendments.length + 1;
    onChangeAmendments([
      ...amendments,
      {
        id: `amend_${Date.now()}_${nextNum}`,
        label: newAmendLabel.trim() || `Emenda nº ${nextNum}`,
        rawText: text,
      },
    ]);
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
    onChangeAmendments(amendments.filter((a) => a.id !== id));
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
                <FileUp size={14} /> Importar .docx / .txt
              </button>
              <input
                ref={initialFileRef}
                type="file"
                accept=".txt,.md,.docx"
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
            }}
            placeholder="Cole aqui o texto integral inicial da proposição legislativa (epígrafe, ementa, preâmbulo, artigos, cláusula de vigência...)"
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
              <FileUp size={14} /> Importar Emenda (.docx/.txt)
            </button>
            <input
              ref={amendFileRef}
              type="file"
              accept=".txt,.md,.docx"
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
              Nenhuma emenda na fila. Você pode adicionar emendas acima ou avançar direto para
              auditar a qualidade formal do texto inicial segundo a LC 95/1998.
            </div>
          ) : (
            <div style={{ maxHeight: 330, overflowY: 'auto' }}>
              {amendments.map((am, idx) => (
                <div key={am.id} className="amendment-item">
                  <div className="amendment-item-head">
                    <strong>
                      Turno {idx + 1}: {am.label}
                    </strong>
                    <div className="row-gap">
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
                  <div className="amendment-preview">{am.rawText}</div>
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
