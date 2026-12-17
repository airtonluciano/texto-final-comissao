import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  EyeOff,
  FileText,
  Pencil,
  Printer,
  RotateCcw,
  ShieldCheck,
  Wand2,
} from 'lucide-react';
import {
  AuditFinding,
  AuditLayer,
  ConsolidationSession,
  DismissedAlertRecord,
  FinalRevisionRecord,
  LegislativeNode,
  MechanicalFixProposal,
  QualityReport,
} from '../core/ast/types';
import { findNodeByIdOrKey, flattenAst } from '../core/ast/parser';
import { formatLegislativeRuns } from '../core/ast/inlineFormatting';
import { serializeAst } from '../core/ast/serializer';
import {
  applyManualNodeEdit,
  applyMechanicalFix,
  buildFindingKey,
  previewManualNodeEdit,
  proposeMechanicalFix,
} from '../core/auditor/finalReviewEngine';
import { exportAstToDocxBlob } from '../io/docxExport';
import { triggerFileDownload } from '../io/storage';

interface Props {
  session: ConsolidationSession;
  report: QualityReport | null;
  initialSeverityFilter?: 'all' | 'issues' | 'error' | 'warning' | 'ok';
  onApplyFinalRevision: (nextAst: LegislativeNode[], record: FinalRevisionRecord) => void;
  onUndoLastFinalRevision: () => void;
  onRevertAllFinalRevisions: () => void;
  onDismissAlert: (record: DismissedAlertRecord) => void;
  onRestoreDismissedAlert: (findingKey: string) => void;
}

function getPrintNodeClass(node: LegislativeNode): string {
  const amendmentClass = node.inAmendmentBlock ? ' print-node-amendment-block' : '';
  if (
    node.type === 'parte' ||
    node.type === 'livro' ||
    node.type === 'titulo' ||
    node.type === 'capitulo' ||
    node.type === 'secao' ||
    node.type === 'subsecao'
  ) {
    return `print-node print-node-heading${amendmentClass}`;
  }
  return `print-node print-node-${node.type}${amendmentClass}`;
}

function renderFormattedSegments(node: LegislativeNode): React.ReactNode {
  const segments = formatLegislativeRuns(node);
  const blockBoldByCss =
    node.type === 'epigrafe' ||
    node.type === 'parte' ||
    node.type === 'livro' ||
    node.type === 'titulo' ||
    node.type === 'capitulo' ||
    node.type === 'secao' ||
    node.type === 'subsecao';

  return segments.map((seg, idx) => {
    if (seg.italics && seg.bold && !blockBoldByCss) {
      return (
        <strong key={idx}>
          <em>{seg.text}</em>
        </strong>
      );
    }
    if (seg.italics) {
      return <em key={idx}>{seg.text}</em>;
    }
    if (seg.bold && !blockBoldByCss) {
      return <strong key={idx}>{seg.text}</strong>;
    }
    return <React.Fragment key={idx}>{seg.text}</React.Fragment>;
  });
}

export const QualityReportView: React.FC<Props> = ({
  session,
  report,
  initialSeverityFilter = 'all',
  onApplyFinalRevision,
  onUndoLastFinalRevision,
  onRevertAllFinalRevisions,
  onDismissAlert,
  onRestoreDismissedAlert,
}) => {
  const [copied, setCopied] = useState(false);
  const [layerFilter, setLayerFilter] = useState<'all' | AuditLayer>('all');
  const [severityFilter, setSeverityFilter] = useState<'all' | 'issues' | 'error' | 'warning' | 'ok'>(
    initialSeverityFilter
  );

  const [activeMechPreview, setActiveMechPreview] = useState<MechanicalFixProposal | null>(null);
  const [activeManualEdit, setActiveManualEdit] = useState<{
    finding: AuditFinding;
    nodeId: string;
    draftText: string;
    originalText: string;
  } | null>(null);

  const finalText = serializeAst(session.currentAst);
  const flatFinalNodes = useMemo(() => flattenAst(session.currentAst), [session.currentAst]);
  const safeSlug = (session.title || 'proposicao-consolidada')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  const baseAllowedText = useMemo(() => {
    const parts = [
      session.initialText,
      ...session.turns
        .filter((t) => t.status === 'applied')
        .map((t) => t.amendmentRawText),
      ...(session.finalRevisions ?? [])
        .filter((r) => r.kind === 'mechanical_lc95')
        .map((r) => r.afterText),
    ];
    return parts.join('\n');
  }, [session.initialText, session.turns, session.finalRevisions]);

  const manualPreview = useMemo(() => {
    if (!activeManualEdit) return null;
    return previewManualNodeEdit({
      currentAst: session.currentAst,
      nodeId: activeManualEdit.nodeId,
      newText: activeManualEdit.draftText,
      baseAllowedText,
    });
  }, [activeManualEdit, session.currentAst, baseAllowedText]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(finalText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleExportTxt = () => {
    const blob = new Blob([finalText], { type: 'text/plain;charset=utf-8' });
    triggerFileDownload(blob, `${safeSlug}-texto-final.txt`);
  };

  const handleExportDocx = async () => {
    const blob = await exportAstToDocxBlob(session.currentAst);
    triggerFileDownload(blob, `${safeSlug}-texto-final.docx`);
  };

  const handleExportSessionJson = () => {
    // Nunca contém API keys (estão fora do objeto session)
    const blob = new Blob([JSON.stringify(session, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    triggerFileDownload(blob, `${safeSlug}-sessao.json`);
  };

  const handlePrintMode = (mode: 'text' | 'report') => {
    const body = document.body;
    const className = mode === 'text' ? 'print-mode-text' : 'print-mode-report';
    body.classList.remove('print-mode-text', 'print-mode-report');
    body.classList.add(className);

    const cleanup = () => {
      body.classList.remove('print-mode-text', 'print-mode-report');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    setTimeout(cleanup, 1500);
  };

  const handleOpenManualEdit = (finding: AuditFinding) => {
    if (!finding.nodeId) return;
    const node = findNodeByIdOrKey(session.currentAst, finding.nodeId);
    if (!node) return;
    setActiveMechPreview(null);
    setActiveManualEdit({
      finding,
      nodeId: node.id,
      draftText: node.text,
      originalText: node.text,
    });
  };

  const handleConfirmMechanicalFix = () => {
    if (!activeMechPreview) return;
    const { nextAst, record } = applyMechanicalFix(session.currentAst, activeMechPreview);
    onApplyFinalRevision(nextAst, record);
    setActiveMechPreview(null);
  };

  const handleConfirmManualEdit = () => {
    if (!activeManualEdit) return;
    const { nextAst, record } = applyManualNodeEdit({
      currentAst: session.currentAst,
      nodeId: activeManualEdit.nodeId,
      newText: activeManualEdit.draftText,
      baseAllowedText,
      finding: activeManualEdit.finding,
    });
    onApplyFinalRevision(nextAst, record);
    setActiveManualEdit(null);
  };

  const filteredFindings = (report?.findings ?? []).filter((f) => {
    if (layerFilter !== 'all' && f.layer !== layerFilter) return false;
    if (severityFilter === 'issues') {
      return f.severity === 'error' || f.severity === 'warning';
    }
    if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
    return true;
  });

  const finalRevisionsCount = session.finalRevisions?.length ?? 0;
  const dismissedAlerts = session.dismissedAlerts ?? [];

  const statusHeading =
    report?.certificate.status === 'strict_verbatim'
      ? 'Selo Verbatim Estrito (0 palavras externas)'
      : report?.certificate.status === 'verbatim_with_mechanical_fixes'
        ? 'Selo Verbatim com Ajustes Formais (0 palavras externas)'
        : report?.certificate.status === 'manual_final_revision'
          ? 'Base Verbatim Pós-Turnos (0 externas) + Edição Manual de Redação Final Auditada'
          : 'VIOLAÇÃO VERBATIM DETECTADA';

  const certificateAlertClass = !report?.certificate.passed
    ? 'alert-error'
    : report.certificate.status === 'manual_final_revision'
      ? 'alert-warn'
      : 'alert-ok';

  return (
    <div className="grid-2">
      {/* Versão dedicada para impressão / PDF limpa apenas do Texto Final */}
      <div className="print-final-text-doc" aria-hidden="true">
        <table className="print-page-frame">
          <thead>
            <tr>
              <td>
                <div className="print-page-margin-top" />
              </td>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <div className="print-page-body">
                  {flatFinalNodes.map((node) => (
                    <p key={`print-${node.id}`} className={getPrintNodeClass(node)}>
                      {renderFormattedSegments(node)}
                    </p>
                  ))}
                </div>
              </td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td>
                <div className="print-page-margin-bottom" />
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Coluna Esquerda: Texto Final Consolidado */}
      <div className="card print-col-text" data-onboarding="report-final-text">
        <div className="card-header">
          <h2>
            <FileText size={18} /> Texto Final Consolidado
          </h2>
          <div className="row-gap no-print" data-onboarding="report-export-bar">
            <button type="button" className="btn btn-sm" onClick={handleCopy}>
              <Copy size={14} /> {copied ? 'Copiado!' : 'Copiar Texto'}
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleExportDocx}>
              <Download size={14} /> .docx
            </button>
            <button type="button" className="btn btn-sm" onClick={handleExportTxt}>
              <Download size={14} /> .txt
            </button>
            <button type="button" className="btn btn-sm" onClick={handleExportSessionJson}>
              <Download size={14} /> Sessão .json
            </button>
            <button type="button" className="btn btn-sm" onClick={() => handlePrintMode('text')}>
              <Printer size={14} /> PDF / Imprimir Texto Final
            </button>
          </div>
        </div>

        <div className="legislative-preview">
          {flatFinalNodes.map((node) => (
            <p
              key={`preview-${node.id}`}
              className={`preview-node preview-node-${node.type}${
                node.inAmendmentBlock ? ' preview-node-amendment-block' : ''
              }`}
            >
              {renderFormattedSegments(node)}
            </p>
          ))}
        </div>
      </div>

      {/* Coluna Direita: Relatório de Qualidade em 3 Camadas + Revisão Final */}
      <div className="print-col-report" data-onboarding="report-audit-panel">
        {report && (
          <>
            <div className="print-report-header">
              <h2 style={{ margin: '0 0 0.25rem 0' }}>
                Relatório de Qualidade Formal e Integridade Verbatim
              </h2>
              <div style={{ fontSize: '0.88rem', color: '#475569' }}>
                <strong>Proposição:</strong> {session.title || 'Proposição Legislativa'} ·{' '}
                <strong>Gerado em:</strong>{' '}
                {new Date(report.certificate.generatedAt).toLocaleString('pt-BR')}
              </div>
            </div>

            <div className="card" style={{ marginBottom: '1rem' }}>
              <div className="card-header">
                <h2>
                  <ShieldCheck size={18} /> Registro de Qualidade Formal
                </h2>
                <button
                  type="button"
                  className="btn btn-sm no-print"
                  onClick={() => handlePrintMode('report')}
                >
                  <Printer size={14} /> PDF / Imprimir Relatório
                </button>
              </div>

              <div className="score-ring" style={{ marginBottom: '0.9rem' }}>
                <div
                  className="score-number"
                  style={{
                    color:
                      report.score >= 85
                        ? 'var(--accent)'
                        : report.score >= 60
                          ? 'var(--warning)'
                          : 'var(--danger)',
                  }}
                >
                  {report.score}
                  <span style={{ fontSize: '0.95rem', fontWeight: 600 }}>/100</span>
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700 }}>
                    Conceito {report.grade} · {statusHeading}
                  </div>
                  <div className="row-gap" style={{ marginTop: '0.35rem' }}>
                    <span className="badge badge-error">{report.summary.errors} Erro(s)</span>
                    <span className="badge badge-warn">{report.summary.warnings} Alerta(s)</span>
                    <span className="badge badge-ok">
                      {report.summary.passedChecks} Verificação(ões) OK
                    </span>
                  </div>
                </div>
              </div>

              {/* Certificado Verbatim & Cadeia de 3 Hashes (Camada 3) */}
              <div
                className={`alert ${certificateAlertClass}`}
                style={{ flexDirection: 'column', gap: '0.4rem' }}
              >
                <div style={{ fontWeight: 700 }}>
                  Camada 3 — Certificado de Integridade &amp; Cadeia de Custódia (3 Hashes SHA-256)
                </div>
                <div style={{ fontSize: '0.8rem' }}>
                  Palavras no texto final: <strong>{report.certificate.totalWordsFinal}</strong> ·
                  Base pós-turnos:{' '}
                  <strong>
                    {report.certificate.postTurnsExternalWordsCount} palavras externas
                  </strong>{' '}
                  · Turnos: <strong>{report.certificate.turnsApplied}</strong> efetivado(s),{' '}
                  <strong>{report.certificate.turnsPrejudicadas}</strong> prejudicada(s) ·
                  Revisões finais: <strong>{report.certificate.mechanicalRevisions.length}</strong>{' '}
                  mecânica(s), <strong>{report.certificate.manualRevisions.length}</strong> manual(is)
                </div>
                <div style={{ fontSize: '0.75rem', wordBreak: 'break-all', lineHeight: 1.55 }}>
                  <div>
                    <strong>1. SHA-256 Inicial:</strong>{' '}
                    <code>{report.certificate.initialTextHash.slice(0, 24)}…</code>
                  </div>
                  <div>
                    <strong>2. SHA-256 Pós-Turnos (Verbatim):</strong>{' '}
                    <code>{report.certificate.postTurnsTextHash.slice(0, 24)}…</code>{' '}
                    <span className="badge badge-ok" style={{ fontSize: '0.68rem' }}>
                      0 externas
                    </span>
                  </div>
                  <div>
                    <strong>3. SHA-256 Texto Final:</strong>{' '}
                    <code>{report.certificate.finalTextHash.slice(0, 24)}…</code>{' '}
                    {report.certificate.finalTextHash === report.certificate.postTurnsTextHash ? (
                      <span className="badge badge-ok" style={{ fontSize: '0.68rem' }}>
                        Idêntico ao Pós-Turnos
                      </span>
                    ) : (
                      <span className="badge badge-info" style={{ fontSize: '0.68rem' }}>
                        Atualizado em Redação Final
                      </span>
                    )}
                  </div>
                </div>

                {(report.certificate.referenceAdjustments.length > 0 ||
                  report.certificate.mechanicalRevisions.length > 0) && (
                  <div
                    style={{
                      marginTop: '0.25rem',
                      paddingTop: '0.35rem',
                      borderTop: '1px solid rgba(15, 118, 110, 0.22)',
                      fontSize: '0.78rem',
                    }}
                  >
                    <strong>Ajustes Formais de Técnica Legislativa (aprovados):</strong>
                    <ul style={{ margin: '0.25rem 0 0', paddingLeft: '1.1rem' }}>
                      {report.certificate.referenceAdjustments.map((adj, idx) => (
                        <li key={`ref-${idx}`}>
                          <strong>Turno {adj.turnNumber} · {adj.sourceLabel}:</strong>{' '}
                          <code>{adj.fromText}</code> → <code>{adj.toText}</code>
                        </li>
                      ))}
                      {report.certificate.mechanicalRevisions.map((rev) => (
                        <li key={rev.id}>
                          <strong>{rev.nodeLabel}:</strong> {rev.summary}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {report.certificate.manualRevisions.length > 0 && (
                  <div
                    style={{
                      marginTop: '0.25rem',
                      paddingTop: '0.35rem',
                      borderTop: '1px solid rgba(180, 83, 9, 0.25)',
                      fontSize: '0.78rem',
                    }}
                  >
                    <strong>Edições Manuais de Redação Final (Auditadas):</strong>
                    {report.certificate.manualExternalTokens.length > 0 && (
                      <div style={{ marginTop: '0.2rem' }}>
                        Termos inseridos manualmente:{' '}
                        <code>{report.certificate.manualExternalTokens.join(', ')}</code>
                      </div>
                    )}
                    <ul style={{ margin: '0.25rem 0 0', paddingLeft: '1.1rem' }}>
                      {report.certificate.manualRevisions.map((rev) => (
                        <li key={rev.id}>
                          <strong>{rev.nodeLabel}</strong> ({rev.lc95Reference}):{' '}
                          {rev.introducedTokens.length > 0
                            ? `${rev.introducedTokens.length} termo(s) novo(s): ${rev.introducedTokens.join(', ')}`
                            : 'ajuste pontual sem palavras novas'}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {finalRevisionsCount > 0 && (
                  <div className="row-gap no-print" style={{ marginTop: '0.3rem' }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setActiveMechPreview(null);
                        setActiveManualEdit(null);
                        onUndoLastFinalRevision();
                      }}
                    >
                      <RotateCcw size={13} /> Desfazer última revisão
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setActiveMechPreview(null);
                        setActiveManualEdit(null);
                        onRevertAllFinalRevisions();
                      }}
                    >
                      <RotateCcw size={13} /> Voltar à base Verbatim pós-turnos
                    </button>
                  </div>
                )}
              </div>

              {/* Filtros */}
              <div className="row-gap no-print" style={{ marginBottom: '0.75rem' }}>
                <select
                  value={layerFilter}
                  onChange={(e) => setLayerFilter(e.target.value as 'all' | AuditLayer)}
                  style={{ width: 'auto', flex: 1 }}
                >
                  <option value="all">Todas as camadas</option>
                  <option value="structural_lc95">Camada 1: Estrutura Formal (Arts. 3º–10º e 12º)</option>
                  <option value="drafting_art11">Camada 2: Remissões e Redação (Art. 11)</option>
                  <option value="verbatim_integrity">Camada 3: Integridade Verbatim</option>
                </select>
                <select
                  value={severityFilter}
                  onChange={(e) =>
                    setSeverityFilter(
                      e.target.value as 'all' | 'issues' | 'error' | 'warning' | 'ok'
                    )
                  }
                  style={{ width: 'auto' }}
                >
                  <option value="all">Todas severidades</option>
                  <option value="issues">Alertas &amp; Erros</option>
                  <option value="error">Somente Erros</option>
                  <option value="warning">Somente Alertas</option>
                  <option value="ok">Somente OK</option>
                </select>
              </div>

              <div className="findings-scroll" style={{ maxHeight: 520, overflowY: 'auto' }}>
                {filteredFindings.map((f, idx) => {
                  const findingKey = f.findingKey ?? buildFindingKey(f);
                  const mechProposal =
                    f.severity !== 'ok' ? proposeMechanicalFix(session.currentAst, f) : null;
                  const canEditNode =
                    f.severity !== 'ok' &&
                    Boolean(f.nodeId && findNodeByIdOrKey(session.currentAst, f.nodeId));
                  const isMechOpen = activeMechPreview?.findingKey === findingKey;
                  const isManualOpen =
                    activeManualEdit?.finding.findingKey === findingKey ||
                    (activeManualEdit &&
                      buildFindingKey(activeManualEdit.finding) === findingKey);

                  return (
                    <div key={`${findingKey}-${idx}`} className={`finding-row ${f.severity}`}>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '0.5rem',
                          marginBottom: '0.2rem',
                        }}
                      >
                        <strong
                          style={{
                            fontSize: '0.82rem',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 5,
                          }}
                        >
                          {f.severity === 'error' && (
                            <AlertCircle size={14} color="var(--danger)" />
                          )}
                          {f.severity === 'warning' && (
                            <AlertTriangle size={14} color="var(--warning)" />
                          )}
                          {f.severity === 'ok' && (
                            <CheckCircle2 size={14} color="var(--accent)" />
                          )}
                          {f.lc95Reference}
                        </strong>
                        {f.nodeLabel && <span className="badge badge-info">{f.nodeLabel}</span>}
                      </div>
                      <div style={{ fontSize: '0.84rem' }}>{f.message}</div>
                      {f.recommendation && (
                        <div className="help-text">Recomendação: {f.recommendation}</div>
                      )}

                      {f.severity !== 'ok' && (
                        <div className="row-gap no-print" style={{ marginTop: '0.45rem' }}>
                          {mechProposal && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => {
                                setActiveManualEdit(null);
                                setActiveMechPreview(isMechOpen ? null : mechProposal);
                              }}
                            >
                              <Wand2 size={13} /> Corrigir automaticamente (ver diff)
                            </button>
                          )}
                          {canEditNode && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() =>
                                isManualOpen
                                  ? setActiveManualEdit(null)
                                  : handleOpenManualEdit(f)
                              }
                            >
                              <Pencil size={13} /> Editar dispositivo
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setActiveMechPreview(null);
                              setActiveManualEdit(null);
                              onDismissAlert({
                                findingKey,
                                ruleId: f.ruleId,
                                nodeLabel: f.nodeLabel,
                                reason: 'Dispensado pelo operador após verificação.',
                                timestamp: new Date().toISOString(),
                              });
                            }}
                          >
                            <EyeOff size={13} /> Dispensar alerta
                          </button>
                        </div>
                      )}

                      {/* Prévia de Correção Mecânica 1-Clique */}
                      {isMechOpen && activeMechPreview && (
                        <div
                          className="diff-box no-print"
                          style={{ marginTop: '0.55rem', background: '#f8fafc' }}
                        >
                          <div style={{ fontWeight: 700, fontSize: '0.82rem', marginBottom: 4 }}>
                            Prévia: {activeMechPreview.actionLabel}
                          </div>
                          <div style={{ fontFamily: 'Georgia, serif', lineHeight: 1.55, marginBottom: '0.55rem' }}>
                            {activeMechPreview.wordDiff.map((chunk, cIdx) => {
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
                          <div className="row-gap">
                            <button
                              type="button"
                              className="btn btn-accent btn-sm"
                              onClick={handleConfirmMechanicalFix}
                            >
                              <CheckCircle2 size={13} /> Confirmar correção e reauditar
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => setActiveMechPreview(null)}
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Editor Manual Auditado inline */}
                      {isManualOpen && activeManualEdit && (
                        <div
                          className="diff-box no-print"
                          style={{ marginTop: '0.55rem', background: '#f8fafc' }}
                        >
                          <div style={{ fontWeight: 700, fontSize: '0.82rem', marginBottom: 4 }}>
                            Edição Manual Auditada de Redação Final ({f.nodeLabel || f.lc95Reference})
                          </div>
                          <textarea
                            className="mono"
                            rows={3}
                            value={activeManualEdit.draftText}
                            onChange={(e) =>
                              setActiveManualEdit({
                                ...activeManualEdit,
                                draftText: e.target.value,
                              })
                            }
                            style={{ marginBottom: '0.5rem' }}
                          />
                          {manualPreview && (
                            <>
                              <div
                                style={{
                                  fontFamily: 'Georgia, serif',
                                  lineHeight: 1.55,
                                  padding: '0.45rem 0.6rem',
                                  background: '#ffffff',
                                  border: '1px solid var(--border)',
                                  borderRadius: 6,
                                  marginBottom: '0.45rem',
                                }}
                              >
                                {manualPreview.wordDiff.map((chunk, cIdx) => {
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
                              {manualPreview.introducedTokens.length > 0 && (
                                <div className="alert alert-warn" style={{ marginBottom: '0.45rem', padding: '0.5rem 0.7rem' }}>
                                  <div>
                                    <strong>Transparência Verbatim:</strong> esta edição manual
                                    introduz {manualPreview.introducedTokens.length} termo(s) fora do
                                    texto inicial/emendas (
                                    <code>{manualPreview.introducedTokens.join(', ')}</code>) e será
                                    registrada na Camada 3 como Edição Manual de Redação Final.
                                  </div>
                                </div>
                              )}
                            </>
                          )}
                          <div className="row-gap">
                            <button
                              type="button"
                              className="btn btn-accent btn-sm"
                              disabled={
                                activeManualEdit.draftText === activeManualEdit.originalText
                              }
                              onClick={handleConfirmManualEdit}
                            >
                              <CheckCircle2 size={13} /> Confirmar edição manual e reauditar
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => setActiveManualEdit(null)}
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {dismissedAlerts.length > 0 && (
                <details className="no-print" style={{ marginTop: '0.75rem' }}>
                  <summary style={{ cursor: 'pointer', fontSize: '0.82rem', fontWeight: 600 }}>
                    Alertas dispensados manualmente ({dismissedAlerts.length})
                  </summary>
                  <div style={{ marginTop: '0.5rem' }}>
                    {dismissedAlerts.map((d) => (
                      <div key={d.findingKey} className="timeline-item">
                        <div style={{ fontSize: '0.8rem' }}>
                          <strong>{d.ruleId}</strong>
                          {d.nodeLabel ? ` (${d.nodeLabel})` : ''}
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => onRestoreDismissedAlert(d.findingKey)}
                        >
                          Restaurar alerta
                        </button>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
