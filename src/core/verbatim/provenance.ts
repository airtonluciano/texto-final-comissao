/**
 * Calcula SHA-256 em hex compatível tanto com navegador (Web Crypto API)
 * quanto com Node.js (Vitest).
 */
export async function sha256Hex(text: string): Promise<string> {
  const encoded = new TextEncoder().encode(text);
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const hashBuffer = await subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback determinístico FNV-1a estendido caso subtle não esteja disponível em ambiente restrito
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < encoded.length; i++) {
    h1 ^= encoded[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= encoded[i] ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Extrai tokens lexicais (palavras com acentos e números) preservando capitalização exata.
 */
export function extractLexicalTokens(text: string): string[] {
  const matches = text.match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu);
  return matches ?? [];
}

/**
 * Verifica globalmente que TODAS as palavras presentes no texto final
 * pertencem ao vocabulário fechado {Texto Inicial} U {Emendas Efetivadas}
 * (mais marcadores numéricos puramente estruturais resultantes de renumeração autorizada).
 */
export function auditGlobalTokenProvenance(
  finalText: string,
  initialText: string,
  appliedAmendmentTexts: string[],
  allowedRenumberedLabels: string[] = []
): {
  totalWordsFinal: number;
  externalWordsCount: number;
  externalTokens: string[];
} {
  const allowedTokens = new Set<string>();

  for (const tok of extractLexicalTokens(initialText)) {
    allowedTokens.add(tok);
  }
  for (const amendText of appliedAmendmentTexts) {
    for (const tok of extractLexicalTokens(amendText)) {
      allowedTokens.add(tok);
    }
  }
  for (const label of allowedRenumberedLabels) {
    for (const tok of extractLexicalTokens(label)) {
      allowedTokens.add(tok);
    }
  }

  const finalTokens = extractLexicalTokens(finalText);
  const externalTokens: string[] = [];

  for (const tok of finalTokens) {
    if (!allowedTokens.has(tok)) {
      externalTokens.push(tok);
    }
  }

  return {
    totalWordsFinal: finalTokens.length,
    externalWordsCount: externalTokens.length,
    externalTokens: Array.from(new Set(externalTokens)),
  };
}
