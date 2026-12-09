/**
 * Cofre Criptográfico de API Keys (Client-Side).
 * - Por padrão, a chave fica APENAS em memória RAM (não chama este cofre).
 * - Somente se o usuário optar explicitamente por "Salvar neste navegador com PIN",
 *   a chave é cifrada com PBKDF2 (SHA-256, 150.000 iterações) + AES-GCM 256-bit.
 * - NUNCA grava chave em texto puro no localStorage nem em arquivos de projeto.
 */

const VAULT_STORAGE_KEY = 'consolidador_lc95_encrypted_key_vault_v1';

interface EncryptedVaultPayload {
  version: 1;
  saltB64: string;
  ivB64: string;
  cipherB64: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveAesKey(pin: string, salt: Uint8Array): Promise<CryptoKey> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API indisponível neste contexto (exige HTTPS ou localhost).');
  }
  const keyMaterial = await subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: 150_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export function hasEncryptedVault(): boolean {
  try {
    return Boolean(localStorage.getItem(VAULT_STORAGE_KEY));
  } catch {
    return false;
  }
}

export function clearEncryptedVault(): void {
  try {
    localStorage.removeItem(VAULT_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export async function saveApiKeyEncrypted(apiKey: string, pin: string): Promise<void> {
  if (!pin || pin.length < 4) {
    throw new Error('Informe um PIN de pelo menos 4 caracteres para cifrar a chave.');
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await deriveAesKey(pin, salt);
  const cipherBuffer = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    aesKey,
    new TextEncoder().encode(apiKey)
  );
  const payload: EncryptedVaultPayload = {
    version: 1,
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    cipherB64: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
  localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(payload));
}

export async function unlockApiKeyEncrypted(pin: string): Promise<string> {
  const raw = localStorage.getItem(VAULT_STORAGE_KEY);
  if (!raw) {
    throw new Error('Nenhuma chave cifrada salva neste navegador.');
  }
  const payload = JSON.parse(raw) as EncryptedVaultPayload;
  const salt = base64ToBytes(payload.saltB64);
  const iv = base64ToBytes(payload.ivB64);
  const cipher = base64ToBytes(payload.cipherB64);
  const aesKey = await deriveAesKey(pin, salt);

  try {
    const plainBuffer = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      aesKey,
      cipher as BufferSource
    );
    return new TextDecoder().decode(plainBuffer);
  } catch {
    throw new Error('PIN incorreto ou cofre corrompido.');
  }
}
