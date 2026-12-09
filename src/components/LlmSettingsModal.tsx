import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldAlert, Trash2, Unlock, X } from 'lucide-react';
import { LlmConfig, LlmProviderType } from '../core/ast/types';
import {
  clearEncryptedVault,
  hasEncryptedVault,
  saveApiKeyEncrypted,
  unlockApiKeyEncrypted,
} from '../io/keyVault';

interface Props {
  config: LlmConfig;
  activeApiKey: string;
  onSaveConfig: (config: LlmConfig, apiKey: string) => void;
  onClearKey: () => void;
  onClose: () => void;
}

const ANTI_AUTOFILL_PROPS = {
  autoComplete: 'off',
  spellCheck: false,
  autoCorrect: 'off',
  autoCapitalize: 'off',
  'data-lpignore': 'true',
  'data-1p-ignore': 'true',
  'data-bwignore': 'true',
  'data-form-type': 'other',
} as const;

export const LlmSettingsModal: React.FC<Props> = ({
  config,
  activeApiKey,
  onSaveConfig,
  onClearKey,
  onClose,
}) => {
  const [enabled, setEnabled] = useState(config.enabled);
  const [provider, setProvider] = useState<LlmProviderType>(config.provider);
  const [model, setModel] = useState(config.model);
  const [baseUrl, setBaseUrl] = useState(config.baseUrl ?? 'https://api.openai.com/v1');
  const [apiKey, setApiKey] = useState(activeApiKey);
  const [showApiKey, setShowApiKey] = useState(false);

  // Proteção opcional com PIN (AES-GCM 256-bit)
  const [persistWithPin, setPersistWithPin] = useState(false);
  const [pin, setPin] = useState('');
  const [unlockPin, setUnlockPin] = useState('');
  const [vaultExists, setVaultExists] = useState(hasEncryptedVault());
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const handleProviderChange = (next: LlmProviderType) => {
    setProvider(next);
    if (next === 'gemini') {
      setModel('gemini-2.5-flash');
    } else {
      setModel('gpt-4o-mini');
      if (!baseUrl) setBaseUrl('https://api.openai.com/v1');
    }
  };

  const handleUnlockVault = async () => {
    setStatusMsg(null);
    try {
      const decrypted = await unlockApiKeyEncrypted(unlockPin);
      setApiKey(decrypted);
      setEnabled(true);
      setUnlockPin('');
      setStatusMsg({ kind: 'ok', text: 'Chave desbloqueada em memória para esta sessão.' });
    } catch (err) {
      setStatusMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erro ao desbloquear cofre.',
      });
    }
  };

  const handleDeleteVault = () => {
    clearEncryptedVault();
    setVaultExists(false);
    setApiKey('');
    onClearKey();
    setStatusMsg({ kind: 'ok', text: 'Cofre cifrado removido deste navegador.' });
  };

  const handleApply = async () => {
    setStatusMsg(null);

    if (enabled && persistWithPin) {
      try {
        await saveApiKeyEncrypted(apiKey.trim(), pin);
        setVaultExists(true);
        setPin('');
      } catch (err) {
        setStatusMsg({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Não foi possível cifrar a chave.',
        });
        return;
      }
    }

    onSaveConfig(
      {
        enabled,
        provider,
        model: model.trim() || (provider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini'),
        baseUrl: provider === 'openai_compatible' ? baseUrl.trim() : undefined,
      },
      apiKey.trim()
    );
    onClose();
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Configuração BYOK">
      <div className="modal-panel">
        <div className="card-header">
          <h3>
            <KeyRound size={18} /> Conector LLM Opcional (BYOK) &amp; Proteção de Chave
          </h3>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Fechar">
            <X size={16} />
          </button>
        </div>

        <div className="alert alert-ok">
          <Lock size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Isolamento e Segurança:</strong> o aplicativo roda 100% no seu navegador. Sua API
            Key <strong>nunca</strong> é enviada a nenhum servidor intermediário, <strong>nunca</strong>{' '}
            entra em projetos salvos ou exportados, e por padrão fica <strong>apenas em memória RAM</strong>{' '}
            (apagada ao fechar/recarregar a aba — seguro para computadores compartilhados).
          </div>
        </div>

        <div className="alert alert-warn">
          <ShieldAlert size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>System Prompt Imutável + Trava Verbatim:</strong> o LLM atua apenas como extrator
            de comandos estruturados. Toda resposta passa pela Trava Verbatim determinística. Recomendamos
            usar uma chave dedicada com <strong>limite mensal de gasto (budget cap)</strong> no provedor.
          </div>
        </div>

        {statusMsg && (
          <div className={`alert ${statusMsg.kind === 'ok' ? 'alert-ok' : 'alert-error'}`}>
            {statusMsg.text}
          </div>
        )}

        {vaultExists && !apiKey && (
          <div className="card" style={{ marginBottom: '0.9rem', background: '#f8fafc' }}>
            <div className="field-group" style={{ marginBottom: '0.5rem' }}>
              <label htmlFor="byok-unlock-pin">Desbloquear chave cifrada salva neste navegador (AES-GCM)</label>
              <div className="row-gap">
                <input
                  id="byok-unlock-pin"
                  name="byok-unlock-pin"
                  type="text"
                  className="secret-input"
                  placeholder="Digite seu PIN"
                  value={unlockPin}
                  onChange={(e) => setUnlockPin(e.target.value)}
                  style={{ flex: 1 }}
                  {...ANTI_AUTOFILL_PROPS}
                />
                <button type="button" className="btn btn-accent btn-sm" onClick={handleUnlockVault}>
                  <Unlock size={14} /> Desbloquear
                </button>
                <button type="button" className="btn btn-danger btn-sm" onClick={handleDeleteVault}>
                  <Trash2 size={14} /> Apagar cofre
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Sem <form> nem type="submit" para impedir que o gerenciador de senhas do navegador capture modelo + API key */}
        <div>
          <div className="field-group">
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
              Habilitar interpretação assistida por LLM (opcional; o modo offline continua sempre disponível)
            </label>
          </div>

          {enabled && (
            <>
              <div className="field-group">
                <label htmlFor="llm-provider">Provedor</label>
                <select
                  id="llm-provider"
                  value={provider}
                  onChange={(e) => handleProviderChange(e.target.value as LlmProviderType)}
                >
                  <option value="gemini">Google Gemini API (Recomendado — Gemini 2.5 Flash)</option>
                  <option value="openai_compatible">
                    Endpoint OpenAI-compatível (OpenAI, OpenRouter, Groq, Ollama local)
                  </option>
                </select>
              </div>

              {provider === 'openai_compatible' && (
                <div className="field-group">
                  <label htmlFor="byok-endpoint-url">URL Base do Endpoint</label>
                  <input
                    id="byok-endpoint-url"
                    name="byok-endpoint-url"
                    type="text"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://api.openai.com/v1 ou http://localhost:11434/v1"
                    {...ANTI_AUTOFILL_PROPS}
                  />
                </div>
              )}

              <div className="field-group">
                <label htmlFor="byok-model-id">Modelo</label>
                <input
                  id="byok-model-id"
                  name="byok-model-id"
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder={provider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini'}
                  {...ANTI_AUTOFILL_PROPS}
                />
              </div>

              <div className="field-group">
                <label htmlFor="byok-session-token">
                  API Key (mantida apenas em memória RAM por padrão)
                </label>
                <div className="row-gap">
                  <input
                    id="byok-session-token"
                    name="byok-session-token"
                    type="text"
                    className={showApiKey ? 'mono' : 'secret-input'}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="Cole sua chave de API (opcional para Ollama local)"
                    style={{ flex: 1 }}
                    {...ANTI_AUTOFILL_PROPS}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setShowApiKey((v) => !v)}
                    aria-label={showApiKey ? 'Ocultar chave' : 'Mostrar chave'}
                    title={showApiKey ? 'Ocultar chave' : 'Mostrar chave'}
                  >
                    {showApiKey ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div className="field-group" style={{ background: '#f8fafc', padding: '0.65rem', borderRadius: 8 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={persistWithPin}
                    onChange={(e) => setPersistWithPin(e.target.checked)}
                  />
                  Opcional: salvar chave cifrada neste navegador (AES-GCM 256-bit protegida por PIN)
                </label>
                <div className="help-text">
                  Não marque esta opção em computadores compartilhados.
                </div>
                {persistWithPin && (
                  <input
                    id="byok-vault-pin"
                    name="byok-vault-pin"
                    type="text"
                    className="secret-input"
                    placeholder="Defina um PIN (mín. 4 caracteres)"
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    style={{ marginTop: '0.45rem' }}
                    {...ANTI_AUTOFILL_PROPS}
                  />
                )}
              </div>
            </>
          )}

          <div className="row-gap" style={{ justifyContent: 'space-between', marginTop: '1rem' }}>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => {
                setApiKey('');
                setEnabled(false);
                onClearKey();
              }}
            >
              <Trash2 size={14} /> Limpar chave da memória
            </button>
            <div className="row-gap">
              <button type="button" className="btn" onClick={onClose}>
                Cancelar
              </button>
              <button type="button" className="btn btn-primary" onClick={handleApply}>
                Aplicar configuração
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
