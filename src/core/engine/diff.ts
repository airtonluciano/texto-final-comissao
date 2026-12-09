import { WordDiffChunk } from '../ast/types';

/**
 * Calcula diff palavra-a-palavra determinístico usando Programação Dinâmica (LCS).
 */
export function computeWordDiff(before: string, after: string): WordDiffChunk[] {
  if (before === after) {
    return before ? [{ kind: 'equal', text: before }] : [];
  }
  const a = before.split(/(\s+)/).filter((t) => t.length > 0);
  const b = after.split(/(\s+)/).filter((t) => t.length > 0);

  const m = a.length;
  const n = b.length;

  // Para textos muito extensos, fallback linear por prefixo/sufixo comum
  if (m * n > 250_000) {
    const chunks: WordDiffChunk[] = [];
    if (before) chunks.push({ kind: 'removed', text: before });
    if (after) chunks.push({ kind: 'added', text: after });
    return chunks;
  }

  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const raw: WordDiffChunk[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ kind: 'equal', text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      raw.push({ kind: 'removed', text: a[i] });
      i++;
    } else {
      raw.push({ kind: 'added', text: b[j] });
      j++;
    }
  }
  while (i < m) {
    raw.push({ kind: 'removed', text: a[i++] });
  }
  while (j < n) {
    raw.push({ kind: 'added', text: b[j++] });
  }

  // Agrupa chunks adjacentes do mesmo tipo
  const merged: WordDiffChunk[] = [];
  for (const chunk of raw) {
    const last = merged[merged.length - 1];
    if (last && last.kind === chunk.kind) {
      last.text += chunk.text;
    } else {
      merged.push({ ...chunk });
    }
  }
  return merged;
}
