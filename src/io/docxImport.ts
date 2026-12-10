import JSZip from 'jszip';
import mammoth from 'mammoth';
import { normalizeInitialBillEpigrafe } from '../core/ast/legislativeFormatting';
import { DocxStyleNumberingInfo, createDocxNumberingResolver } from './docxNumbering';

interface StyleInfo extends DocxStyleNumberingInfo {
  ownCaps?: boolean;
}

function decodeXmlEntities(str: string): string {
  return str.replace(
    /&(amp|lt|gt|quot|apos|#x[0-9a-fA-F]+|#\d+);/g,
    (full, entity: string) => {
      if (entity === 'amp') return '&';
      if (entity === 'lt') return '<';
      if (entity === 'gt') return '>';
      if (entity === 'quot') return '"';
      if (entity === 'apos') return "'";
      if (entity.startsWith('#x')) {
        const code = parseInt(entity.slice(2), 16);
        return Number.isNaN(code) ? full : String.fromCodePoint(code);
      }
      if (entity.startsWith('#')) {
        const code = parseInt(entity.slice(1), 10);
        return Number.isNaN(code) ? full : String.fromCodePoint(code);
      }
      return full;
    }
  );
}

function parseCapsFromRpr(rPrXml: string | undefined): boolean | undefined {
  if (!rPrXml) return undefined;
  const match = rPrXml.match(/<w:caps(?:\s+([^>]*?))?\s*(?:\/>|>[\s\S]*?<\/w:caps>)/);
  if (!match) return undefined;
  const attrs = match[1] ?? '';
  const valMatch = attrs.match(/w:val\s*=\s*["']([^"']+)["']/i);
  if (!valMatch) return true; // <w:caps/> sem w:val significa ligado
  const val = valMatch[1].trim().toLowerCase();
  if (val === '0' || val === 'false' || val === 'off') return false;
  return true;
}

function parseNumPrFromPpr(pPrXml: string | undefined): { numId?: string; ilvl?: number } {
  if (!pPrXml) return {};
  const numPrXml = pPrXml.match(/<w:numPr(?:\s+[^>]*)?>([\s\S]*?)<\/w:numPr>/)?.[1];
  if (!numPrXml) return {};
  const numId = numPrXml.match(/<w:numId\b[^>]*w:val\s*=\s*["']([^"']+)["']/)?.[1];
  const ilvlRaw = numPrXml.match(/<w:ilvl\b[^>]*w:val\s*=\s*["'](\d+)["']/)?.[1];
  const ilvl = ilvlRaw !== undefined ? parseInt(ilvlRaw, 10) : undefined;
  return { numId, ilvl };
}

function parseStylesInfo(stylesXml?: string): {
  styles: Map<string, StyleInfo>;
  docDefaultCaps?: boolean;
} {
  const styles = new Map<string, StyleInfo>();
  if (!stylesXml) return { styles };

  const docDefMatch = stylesXml.match(
    /<w:docDefaults>[\s\S]*?<w:rPrDefault>[\s\S]*?<w:rPr>([\s\S]*?)<\/w:rPr>/
  );
  const docDefaultCaps = parseCapsFromRpr(docDefMatch?.[1]);

  const styleRegex = /<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g;
  let m: RegExpExecArray | null;
  while ((m = styleRegex.exec(stylesXml)) !== null) {
    const attrs = m[1];
    const body = m[2];
    const idMatch = attrs.match(/w:styleId\s*=\s*["']([^"']+)["']/);
    if (!idMatch) continue;
    const styleId = idMatch[1];
    const basedOnMatch = body.match(/<w:basedOn\b[^>]*w:val\s*=\s*["']([^"']+)["']/);
    const pPrMatch = body.match(/<w:pPr(?:\s+[^>]*)?>([\s\S]*?)<\/w:pPr>/);
    const { numId, ilvl } = parseNumPrFromPpr(pPrMatch?.[1]);
    const rPrMatch = body.match(/<w:rPr(?:\s+[^>]*)?>([\s\S]*?)<\/w:rPr>/);

    styles.set(styleId, {
      basedOn: basedOnMatch?.[1],
      ownCaps: parseCapsFromRpr(rPrMatch?.[1]),
      numId,
      ilvl,
    });
  }

  return { styles, docDefaultCaps };
}

/**
 * Extrai texto de `word/document.xml` (e opcionalmente `word/styles.xml` e `word/numbering.xml`)
 * preservando integralmente a formatação visual de "Todas em maiúsculas" (<w:caps/>)
 * e materializando marcadores de listas numeradas automáticas do Word (<w:numPr>).
 */
export function extractTextFromDocxXml(
  documentXml: string,
  stylesXml?: string,
  numberingXml?: string
): string {
  const { styles, docDefaultCaps } = parseStylesInfo(stylesXml);
  const numberingResolver = createDocxNumberingResolver(numberingXml, styles);

  const resolveStyleCaps = (
    styleId: string | undefined,
    visited = new Set<string>()
  ): boolean | undefined => {
    if (!styleId || visited.has(styleId)) return undefined;
    visited.add(styleId);
    const info = styles.get(styleId);
    if (!info) return undefined;
    if (info.ownCaps !== undefined) return info.ownCaps;
    if (info.basedOn) return resolveStyleCaps(info.basedOn, visited);
    return undefined;
  };

  // Remove revisões deletadas (Track Changes) para não duplicar texto excluído no Word
  const cleanDocXml = documentXml.replace(/<w:del\b[\s\S]*?<\/w:del>/g, '');

  const paragraphs: string[] = [];
  const pRegex = /<w:p(?:\s+[^>]*)?>([\s\S]*?)<\/w:p>|<w:p(?:\s+[^>]*)?\/>/g;
  let pMatch: RegExpExecArray | null;

  while ((pMatch = pRegex.exec(cleanDocXml)) !== null) {
    const pBody = pMatch[1] ?? '';
    if (!pBody) {
      paragraphs.push('');
      continue;
    }

    const pPrMatch = pBody.match(/<w:pPr(?:\s+[^>]*)?>([\s\S]*?)<\/w:pPr>/);
    const pPrXml = pPrMatch?.[1] ?? '';
    const pStyleId = pPrXml.match(/<w:pStyle\b[^>]*w:val\s*=\s*["']([^"']+)["']/)?.[1];
    const { numId: pNumId, ilvl: pIlvl } = parseNumPrFromPpr(pPrXml);
    const pRprXml = pPrXml.match(/<w:rPr(?:\s+[^>]*)?>([\s\S]*?)<\/w:rPr>/)?.[1];
    const pRprCaps = parseCapsFromRpr(pRprXml);
    const paragraphCaps =
      pRprCaps !== undefined ? pRprCaps : resolveStyleCaps(pStyleId);

    // Remove <w:pPr> antes de ler os <w:r> do parágrafo
    const runsContainer = pBody.replace(/<w:pPr(?:\s+[^>]*)?>[\s\S]*?<\/w:pPr>/, '');

    let paraText = '';
    const rRegex = /<w:r(?:\s+[^>]*)?>([\s\S]*?)<\/w:r>/g;
    let rMatch: RegExpExecArray | null;

    while ((rMatch = rRegex.exec(runsContainer)) !== null) {
      const rBody = rMatch[1];
      const rPrXml = rBody.match(/<w:rPr(?:\s+[^>]*)?>([\s\S]*?)<\/w:rPr>/)?.[1];
      const rStyleId = rPrXml?.match(/<w:rStyle\b[^>]*w:val\s*=\s*["']([^"']+)["']/)?.[1];
      const rOwnCaps = parseCapsFromRpr(rPrXml);

      const capsActive =
        rOwnCaps !== undefined
          ? rOwnCaps
          : resolveStyleCaps(rStyleId) !== undefined
            ? resolveStyleCaps(rStyleId)
            : paragraphCaps !== undefined
              ? paragraphCaps
              : docDefaultCaps ?? false;

      const contentXml = rBody.replace(/<w:rPr(?:\s+[^>]*)?>[\s\S]*?<\/w:rPr>/, '');
      const tokenRegex =
        /<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab(?:\s+[^>]*)?\/>|<w:br(?:\s+[^>]*)?\/>|<w:cr(?:\s+[^>]*)?\/>|<w:noBreakHyphen(?:\s+[^>]*)?\/>/g;
      let tMatch: RegExpExecArray | null;

      while ((tMatch = tokenRegex.exec(contentXml)) !== null) {
        if (tMatch[1] !== undefined) {
          const decoded = decodeXmlEntities(tMatch[1]);
          paraText += capsActive ? decoded.toLocaleUpperCase('pt-BR') : decoded;
        } else if (tMatch[0].startsWith('<w:tab')) {
          paraText += '\t';
        } else if (tMatch[0].startsWith('<w:noBreakHyphen')) {
          paraText += '-';
        } else {
          paraText += '\n';
        }
      }
    }

    if (numberingResolver && paraText.trim().length > 0) {
      const resolved = numberingResolver.nextPrefix(pNumId, pIlvl, pStyleId);
      if (resolved) {
        paraText =
          resolved.suff === 'nothing'
            ? `${resolved.label}${paraText}`
            : `${resolved.label.trimEnd()} ${paraText.replace(/^[ \t]+/, '')}`;
      }
    }

    paragraphs.push(paraText);
  }

  return paragraphs.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Importa arquivo .txt ou .docx 100% no navegador (offline),
 * preservando integralmente o texto literal, respeitando <w:caps/> e listas automáticas (<w:numPr>).
 */
export async function readTextOrDocxFile(file: File): Promise<string> {
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith('.docx')) {
    const arrayBuffer = await file.arrayBuffer();
    try {
      const zip = await JSZip.loadAsync(arrayBuffer);
      const docFile = zip.file('word/document.xml');
      if (docFile) {
        const documentXml = await docFile.async('string');
        const stylesFile = zip.file('word/styles.xml');
        const stylesXml = stylesFile ? await stylesFile.async('string') : undefined;
        const numberingFile = zip.file('word/numbering.xml');
        const numberingXml = numberingFile ? await numberingFile.async('string') : undefined;
        const extracted = extractTextFromDocxXml(documentXml, stylesXml, numberingXml);
        if (extracted.length > 0) {
          return normalizeInitialBillEpigrafe(extracted);
        }
      }
    } catch {
      // Fallback silencioso para mammoth caso o pacote XML tenha estrutura atípica
    }
    const result = await mammoth.extractRawText({ arrayBuffer });
    return normalizeInitialBillEpigrafe(result.value.replace(/\r\n/g, '\n').trim());
  }

  if (lowerName.endsWith('.txt') || lowerName.endsWith('.md') || file.type.startsWith('text/')) {
    const text = await file.text();
    return normalizeInitialBillEpigrafe(text.replace(/\r\n/g, '\n').trim());
  }

  throw new Error('Formato não suportado. Utilize arquivos .txt ou .docx.');
}

export interface BillImportCleanupResult {
  text: string;
  discardedHeading?: string;
  discardedLinesCount: number;
}

const ISOLATED_TAIL_HEADING_REGEX =
  /^[-–—*\s]*(?:JUSTIFICA[ÇC][ÃA]O|JUSTIFICATIVA|EXPOSI[ÇC][ÃA]O\s+DE\s+MOTIVOS|LEGISLA[ÇC][ÃA]O\s+CITADA)\s*:?[-–—*\s]*$/i;

const INLINE_TAIL_HEADING_REGEX =
  /^(?:JUSTIFICA[ÇC][ÃA]O|JUSTIFICATIVA|EXPOSI[ÇC][ÃA]O\s+DE\s+MOTIVOS)\s*:\s+\S+/i;

const ARTICLE_LINE_START_REGEX = /^(?:["“']\s*)?Art\.?\s*\d+/i;

/**
 * Remove a seção de JUSTIFICAÇÃO (e equivalentes como Justificativa, Exposição de Motivos,
 * Legislação Citada) e todo conteúdo subsequente ao importar o texto inicial da proposição.
 */
export function stripNonSubstantiveBillTail(rawText: string): BillImportCleanupResult {
  const normalized = rawText.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  let hasSeenContent = false;
  let hasSeenArticle = false;
  let cutIndex = -1;

  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;

    const startsWithQuote = /^["“']/.test(t);
    if (hasSeenContent && !startsWithQuote) {
      if (
        ISOLATED_TAIL_HEADING_REGEX.test(t) ||
        (hasSeenArticle && INLINE_TAIL_HEADING_REGEX.test(t))
      ) {
        cutIndex = i;
        break;
      }
    }

    hasSeenContent = true;
    if (ARTICLE_LINE_START_REGEX.test(t)) {
      hasSeenArticle = true;
    }
  }

  if (cutIndex === -1) {
    return {
      text: normalized.trim(),
      discardedLinesCount: 0,
    };
  }

  const kept = lines.slice(0, cutIndex).join('\n').trimEnd();
  const discardedLinesCount = lines
    .slice(cutIndex)
    .filter((l) => l.trim().length > 0).length;
  const headingLine = lines[cutIndex].trim();
  const headingMatch = headingLine.match(
    /(JUSTIFICA[ÇC][ÃA]O|JUSTIFICATIVA|EXPOSI[ÇC][ÃA]O\s+DE\s+MOTIVOS|LEGISLA[ÇC][ÃA]O\s+CITADA)/i
  );
  const discardedHeading = headingMatch
    ? headingMatch[1]
    : headingLine.replace(/^[-–—*\s]+|[:\-–—*\s]+$/g, '');

  return {
    text: kept,
    discardedHeading,
    discardedLinesCount,
  };
}
