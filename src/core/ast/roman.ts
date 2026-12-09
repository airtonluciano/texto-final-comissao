const ROMAN_VALUES: Record<string, number> = {
  I: 1,
  V: 5,
  X: 10,
  L: 50,
  C: 100,
  D: 500,
  M: 1000,
};

const STRICT_ROMAN_REGEX =
  /^M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/;

export function isValidRoman(str: string): boolean {
  const upper = str.trim().toUpperCase();
  return upper.length > 0 && STRICT_ROMAN_REGEX.test(upper);
}

export function romanToInt(str: string): number | null {
  const upper = str.trim().toUpperCase();
  if (!isValidRoman(upper)) return null;
  let total = 0;
  for (let i = 0; i < upper.length; i++) {
    const curr = ROMAN_VALUES[upper[i]];
    const next = i + 1 < upper.length ? ROMAN_VALUES[upper[i + 1]] : 0;
    if (curr < next) {
      total -= curr;
    } else {
      total += curr;
    }
  }
  return total;
}

export function intToRoman(num: number): string {
  if (num <= 0 || num >= 4000) return String(num);
  const table: Array<[number, string]> = [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let remaining = Math.floor(num);
  let result = '';
  for (const [value, symbol] of table) {
    while (remaining >= value) {
      result += symbol;
      remaining -= value;
    }
  }
  return result;
}

/**
 * Formata número de artigo conforme LC 95/1998 Art. 10, I:
 * ordinal até o 9º ("Art. 1º" .. "Art. 9º") e cardinal a partir do 10 ("Art. 10.").
 */
export function formatArticleLabel(num: number, alphaSuffix?: string): string {
  const numPart = num <= 9 ? `${num}º` : `${num}`;
  const suffix = alphaSuffix ? `-${alphaSuffix.toUpperCase()}` : '';
  const trailingDot = num >= 10 && !alphaSuffix ? '.' : '';
  return `Art. ${numPart}${suffix}${trailingDot}`;
}

/**
 * Formata número de parágrafo conforme LC 95/1998 Art. 10, III:
 * ordinal até o 9º ("§ 1º" .. "§ 9º") e cardinal a partir do 10 ("§ 10.").
 */
export function formatParagraphLabel(num: number, alphaSuffix?: string): string {
  const numPart = num <= 9 ? `${num}º` : `${num}`;
  const suffix = alphaSuffix ? `-${alphaSuffix.toUpperCase()}` : '';
  const trailingDot = num >= 10 && !alphaSuffix ? '.' : '';
  return `§ ${numPart}${suffix}${trailingDot}`;
}

export function letterToIndex(letter: string): number | null {
  const clean = letter.trim().toLowerCase();
  if (!/^[a-z]$/.test(clean)) return null;
  return clean.charCodeAt(0) - 96; // a=1, b=2, ...
}

export function indexToLetter(index: number): string {
  if (index < 1 || index > 26) return String(index);
  return String.fromCharCode(96 + index);
}
