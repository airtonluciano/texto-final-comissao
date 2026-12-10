import { LegislativeNode } from './types';
import { formatNodeLine } from './serializer';

export interface FormattedTextSegment {
  text: string;
  italics?: boolean;
  bold?: boolean;
}

const HEADING_OR_TITLE_TYPES = new Set([
  'epigrafe',
  'parte',
  'livro',
  'titulo',
  'capitulo',
  'secao',
  'subsecao',
]);

const LATIN_EXPRESSIONS_REGEX =
  /(?<![\p{L}\p{N}])(?:caput|in\s+fine|ipso\s+facto|lato\s+sensu|stricto\s+sensu|ad\s+hoc|pro\s+rata|ex\s+officio|sub\s+judice|per\s+capita|a\s+priori|a\s+posteriori|mutatis\s+mutandis|data\s+venia|sine\s+qua\s+non)(?![\p{L}\p{N}])/giu;

function splitLatinItalics(text: string): FormattedTextSegment[] {
  if (!text) return [];
  LATIN_EXPRESSIONS_REGEX.lastIndex = 0;

  const segments: FormattedTextSegment[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = LATIN_EXPRESSIONS_REGEX.exec(text)) !== null) {
    if (match.index > cursor) {
      segments.push({ text: text.slice(cursor, match.index) });
    }
    segments.push({ text: match[0], italics: true });
    cursor = match.index + match[0].length;
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor) });
  }

  return segments;
}

/**
 * Segmenta um nó legislativo para formatação visual (negrito em títulos/agrupamentos,
 * itálico em rótulos de alíneas e expressões latinas canônicas como "caput"),
 * preservando 100% verbatim os caracteres originais de `formatNodeLine(node)`.
 */
export function formatLegislativeRuns(node: LegislativeNode): FormattedTextSegment[] {
  const line = formatNodeLine(node);
  if (!line) return [{ text: '' }];

  if (HEADING_OR_TITLE_TYPES.has(node.type)) {
    return [{ text: line, bold: true }];
  }

  if (node.type === 'preambulo' || node.type === 'fecho') {
    return [{ text: line }];
  }

  if (node.type === 'alinea' && node.label) {
    const quotePrefix = node.quotePrefix ?? '';
    if (quotePrefix && line.startsWith(`${quotePrefix}${node.label}`)) {
      const rest = line.slice(quotePrefix.length + node.label.length);
      return [
        { text: quotePrefix },
        { text: node.label, italics: true },
        ...splitLatinItalics(rest),
      ];
    }
    if (line.startsWith(node.label)) {
      const rest = line.slice(node.label.length);
      return [{ text: node.label, italics: true }, ...splitLatinItalics(rest)];
    }
  }

  const segments = splitLatinItalics(line);
  return segments.length > 0 ? segments : [{ text: line }];
}
