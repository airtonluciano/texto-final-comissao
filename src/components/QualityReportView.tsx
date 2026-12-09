import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import {
  AuditLayer,
  ConsolidationSession,
  QualityReport,
} from '../core/ast/types';
import { serializeAst } from '../core/ast/serializer';
import { exportAstToDocxBlob } from '../io/docxExport';
import { triggerFileDownload } from '../io/storage';

interface Props {
  session: ConsolidationSession;
  report: QualityReport | null;
}

export const QualityReportView: React.FC<Props> = ({ session, report }) => {
  const [copied, setCopied] = useState(false);
  const [layerFilter, setLayerFilter] = useState<'all' | AuditLayer>('all');
  const [severityFilter, setSeverityFilter] = useState<'all' | 'error' | 'warning' | 'ok'>('all');

  const finalText = serializeAst(session.currentAst);
  const safeSlug = (session.title || 'proposicao-consolidada')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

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

  const filteredFindings = (report?.findings ?? []).filter((f) => {
    if (layerFilter !== 'all' && f.layer !== layerFilter) return false;
    if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
    return true;
  });

  return (
    <div className="grid-2">
      {/* Coluna Esquerda: Texto Final Consolidado */}
      <div className="card">
        <div className="card-header">
          <h2>
            <FileText size={18} /> Texto Final Consolidado
          </h2>
          <div className="row-gap no-print">
            <button type="button" className="btn btn-sm" onClick={handleCopy}>
              <Copy size={14} /> {copied ? 'Copiado!' : 'Copiar Texto'}
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleExportDocx}>
              <Download size={14} /> .docx (LC 95/98)
            </button>
            <button type="button" className="btn btn-sm" onClick={handleExportTxt}>
              <Download size={14} /> .txt
            </button>
            <button type="button" className="btn btn-sm" onClick={handleExportSessionJson}>
              <Download size={14} /> Sessão .json
            </button>
            <button type="button" className="btn btn-sm" onClick={() => window.print()}>
              <Printer size={14} /> Imprimir / PDF
            </button>
          </div>
        </div>

        <div className="legislative-preview">{finalText}</div>
      </div>

      {/* Coluna Direita: Relatório de Qualidade em 3 Camadas */}
      <div>
        {report && (
          <>
            <div className="card" style={{ marginBottom: '1rem' }}>
              <div className="card-header">
                <h2>
                  <ShieldCheck size={18} /> Registro de Qualidade Formal (LC nº 95/1998)
                </h2>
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
                    Conceito {report.grade} ·{' '}
                    {report.certificate.passed
                      ? 'Selo Verbatim Aprovado (0 palavras externas)'
                      : 'VIOLAÇÃO VERBATIM DETECTADA'}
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

              {/* Certificado Verbatim (Camada 3) */}
              <div
                className={`alert ${report.certificate.passed ? 'alert-ok' : 'alert-error'}`}
                style={{ flexDirection: 'column', gap: '0.3rem' }}
              >
                <div style={{ fontWeight: 700 }}>
                  Camada 3 — Certificado de Integridade Verbatim
                </div>
                <div style={{ fontSize: '0.8rem' }}>
                  Total de palavras no texto final: <strong>{report.certificate.totalWordsFinal}</strong>{' '}
                  · Palavras externas: <strong>{report.certificate.externalWordsCount}</strong> ·
                  Turnos efetivados: <strong>{report.certificate.turnsApplied}</strong> ·
                  Prejudicadas: <strong>{report.certificate.turnsPrejudicadas}</strong> ·
                  Ajustes de remissão aprovados:{' '}
                  <strong>{report.certificate.referenceAdjustments.length}</strong>
                </div>
                <div style={{ fontSize: '0.75rem', wordBreak: 'break-all' }}>
                  SHA-256 Inicial: <code>{report.certificate.initialTextHash.slice(0, 24)}…</code> ·
                  SHA-256 Final: <code>{report.certificate.finalTextHash.slice(0, 24)}…</code>
                </div>
                {report.certificate.referenceAdjustments.length > 0 && (
                  <div
                    style={{
                      marginTop: '0.35rem',
                      paddingTop: '0.4rem',
                      borderTop: '1px solid rgba(15, 118, 110, 0.25)',
                      fontSize: '0.78rem',
                    }}
                  >
                    <strong>Ajustes de Remissão em Técnica Legislativa (aprovados individualmente):</strong>
                    <ul style={{ margin: '0.25rem 0 0', paddingLeft: '1.1rem' }}>
                      {report.certificate.referenceAdjustments.map((adj, idx) => (
                        <li key={idx}>
                          <strong>Turno {adj.turnNumber} · {adj.sourceLabel}:</strong>{' '}
                          <code>{adj.fromText}</code> → <code>{adj.toText}</code> ({adj.reason})
                        </li>
                      ))}
                    </ul>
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
                  <option value="structural_lc95">Camada 1: Estrutura LC 95/98 (Arts. 3º–10º e 12º)</option>
                  <option value="drafting_art11">Camada 2: Remissões e Redação (Art. 11)</option>
                  <option value="verbatim_integrity">Camada 3: Integridade Verbatim</option>
                </select>
                <select
                  value={severityFilter}
                  onChange={(e) =>
                    setSeverityFilter(e.target.value as 'all' | 'error' | 'warning' | 'ok')
                  }
                  style={{ width: 'auto' }}
                >
                  <option value="all">Todas severidades</option>
                  <option value="error">Somente Erros</option>
                  <option value="warning">Somente Alertas</option>
                  <option value="ok">Somente OK</option>
                </select>
              </div>

              <div style={{ maxHeight: 420, overflowY: 'auto' }}>
                {filteredFindings.map((f, idx) => (
                  <div key={`${f.ruleId}-${idx}`} className={`finding-row ${f.severity}`}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '0.5rem',
                        marginBottom: '0.2rem',
                      }}
                    >
                      <strong style={{ fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: 5 }}>
                        {f.severity === 'error' && <AlertCircle size={14} color="var(--danger)" />}
                        {f.severity === 'warning' && (
                          <AlertTriangle size={14} color="var(--warning)" />
                        )}
                        {f.severity === 'ok' && <CheckCircle2 size={14} color="var(--accent)" />}
                        {f.lc95Reference}
                      </strong>
                      {f.nodeLabel && <span className="badge badge-info">{f.nodeLabel}</span>}
                    </div>
                    <div style={{ fontSize: '0.84rem' }}>{f.message}</div>
                    {f.recommendation && (
                      <div className="help-text">Recomendação: {f.recommendation}</div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
