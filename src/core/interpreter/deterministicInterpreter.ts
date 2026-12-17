import { ASTOperation, LegislativeNode } from '../ast/types';
import { flattenAst, parseLegislativeText } from '../ast/parser';
import {
  indexToLetter,
  intToRoman,
  isValidRoman,
  letterToIndex,
  romanToInt,
} from '../ast/roman';
import {
  isOmissionLine,
  stripOmissionMarkersForOwnNorm,
} from '../ast/legislativeFormatting';

let opCounter = 0;
function nextOpId(): string {
  opCounter += 1;
  return `op_det_${opCounter}`;
}

export interface InterpretationResult {
  operations: ASTOperation[];
  confidence: number;
  explanation: string;
  requiresManualReview: boolean;
}

export interface TargetResolutionResult {
  targets: LegislativeNode[];
  missingKeys: string[];
}

type RenumberableType = 'artigo' | 'paragrafo' | 'inciso' | 'alinea' | 'item';

interface ParsedTargetSegment {
  special: Array<'ementa' | 'epigrafe'>;
  artigos: string[];
  paragrafos: string[];
  incisos: string[];
  alineas: string[];
}

function expandNumericList(expr: string): string[] {
  const out: string[] = [];
  const parts = expr.split(/\s*,\s*|\s+\be\b\s+/i);
  for (const part of parts) {
    const clean = part.trim();
    if (!clean) continue;
    const rangeMatch = clean.match(
      /^(\d+)[º°o]?\s+(?:a|ao|at[ée](?:\s+o)?)\s+(\d+)[º°o]?$/i
    );
    if (rangeMatch) {
      const start = parseInt(rangeMatch[1], 10);
      const end = parseInt(rangeMatch[2], 10);
      if (end >= start && end - start <= 50) {
        for (let n = start; n <= end; n++) {
          out.push(String(n));
        }
        continue;
      }
    }
    const singleMatch = clean.match(/^(\d+)[º°o]?(?:-([A-Z]+))?$/i);
    if (singleMatch) {
      out.push(
        `${parseInt(singleMatch[1], 10)}${singleMatch[2] ? `-${singleMatch[2].toUpperCase()}` : ''}`
      );
    }
  }
  return out;
}

function expandRomanList(expr: string): string[] {
  const out: string[] = [];
  const parts = expr.split(/\s*,\s*|\s+\b[eE]\b\s+/);
  for (const part of parts) {
    const clean = part.trim();
    if (!clean) continue;
    const rangeMatch = clean.match(
      /^([IVXLCDM]+)\s+(?:a|ao|at[ée](?:\s+o)?)\s+([IVXLCDM]+)$/i
    );
    if (
      rangeMatch &&
      isValidRoman(rangeMatch[1]) &&
      isValidRoman(rangeMatch[2])
    ) {
      const start = romanToInt(rangeMatch[1]);
      const end = romanToInt(rangeMatch[2]);
      if (start !== null && end !== null && end >= start && end - start <= 50) {
        for (let n = start; n <= end; n++) {
          out.push(intToRoman(n));
        }
        continue;
      }
    }
    const singleMatch = clean.match(/^([IVXLCDM]+)(?:-([A-Z]+))?$/);
    if (singleMatch && isValidRoman(singleMatch[1])) {
      out.push(
        `${singleMatch[1].toUpperCase()}${singleMatch[2] ? `-${singleMatch[2].toUpperCase()}` : ''}`
      );
    }
  }
  return out;
}

function expandAlineaList(expr: string): string[] {
  const out: string[] = [];
  const parts = expr.split(/\s*,\s*|\s+\be\b\s+/i);
  for (const part of parts) {
    const clean = part.trim();
    if (!clean) continue;
    const rangeMatch = clean.match(
      /^["“']?([a-zA-Z])["”']?\s+(?:a|à|at[ée](?:\s+a)?)\s+["“']?([a-zA-Z])["”']?$/i
    );
    if (rangeMatch) {
      const start = letterToIndex(rangeMatch[1]);
      const end = letterToIndex(rangeMatch[2]);
      if (start !== null && end !== null && end >= start) {
        for (let n = start; n <= end; n++) {
          out.push(indexToLetter(n));
        }
        continue;
      }
    }
    const singleMatch = clean.match(/^["“']?([a-zA-Z])["”']?$/);
    if (singleMatch) {
      out.push(singleMatch[1].toLowerCase());
    }
  }
  return out;
}

const SEGMENT_SPLIT_REGEX =
  /\s*(?:,\s*\be\b|\be\b)\s*(?=(?:(?:o|a|os|as|no|na|nos|nas|ao|à|aos|às|do|da|dos|das)\s+)?(?:arts?\.?\s*\d|artigos?\s*\d|§§?\s*\d|par[áa]grafos?\s+(?:\d|[úu]nico)|incisos?\s+[IVXLCDM]|al[íi]neas?\s+["“']?[a-z]|ementa\b|ep[íi]grafe\b))|\s*,\s*(?=(?:(?:o|a|os|as|no|na|nos|nas|ao|à|aos|às)\s+)(?:arts?\.?\s*\d|artigos?\s*\d|§§?\s*\d|par[áa]grafos?\s+(?:\d|[úu]nico)|incisos?\s+[IVXLCDM]|al[íi]neas?\s+["“']?[a-z]|ementa\b|ep[íi]grafe\b)|(?:arts?\.?\s*\d|artigos?\s*\d))/i;

const ARTIGOS_SEGMENT_REGEX =
  /\b(?:arts?\.?|artigos?)\s+(\d+(?:[º°o])?(?:-[A-Z]+)?(?:\s*(?:,|e|ao?|at[ée](?:\s+o)?)\s*\d+(?:[º°o])?(?:-[A-Z]+)?)*)/gi;

const PARAGRAFOS_SEGMENT_REGEX =
  /(?:§§?|(?:\bpar[áa]grafos?))\s+(\d+(?:[º°o])?(?:-[A-Z]+)?(?:\s*(?:,|e|ao?|at[ée](?:\s+o)?)\s*\d+(?:[º°o])?(?:-[A-Z]+)?)*)/gi;

const INCISOS_SEGMENT_REGEX =
  /\b[iI][nN][cC][iI][sS][oO][sS]?\s+([IVXLCDM]+(?:-[A-Z]+)?(?![A-Za-zÀ-ÿ])(?:\s*(?:,|[eE]|[aA][oO]?|[aA][tT][éeÉ](?:\s+[oO])?)\s*[IVXLCDM]+(?:-[A-Z]+)?(?![A-Za-zÀ-ÿ]))*)/g;

const ALINEAS_SEGMENT_REGEX =
  /\b[aA][lL][íÍiI][nN][eE][aA][sS]?\s+(["“']?[a-zA-Z]["”']?(?![a-zA-ZÀ-ÿ])(?:\s*(?:,|[eE]|[aA]|[àÀ]|[aA][tT][éeÉ](?:\s+[aA])?)\s*["“']?[a-zA-Z]["”']?(?![a-zA-ZÀ-ÿ]))*)/g;

function parseTargetSegment(segment: string): ParsedTargetSegment {
  const special: Array<'ementa' | 'epigrafe'> = [];
  if (/\bementa\b/i.test(segment)) special.push('ementa');
  if (/\bep[íi]grafe\b/i.test(segment)) special.push('epigrafe');

  const artigos: string[] = [];
  ARTIGOS_SEGMENT_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ARTIGOS_SEGMENT_REGEX.exec(segment)) !== null) {
    artigos.push(...expandNumericList(m[1]));
  }

  const paragrafos: string[] = [];
  if (/\bpar[áa]grafo\s+[úu]nico\b/i.test(segment)) {
    paragrafos.push('unico');
  }
  PARAGRAFOS_SEGMENT_REGEX.lastIndex = 0;
  while ((m = PARAGRAFOS_SEGMENT_REGEX.exec(segment)) !== null) {
    paragrafos.push(...expandNumericList(m[1]));
  }

  const incisos: string[] = [];
  INCISOS_SEGMENT_REGEX.lastIndex = 0;
  while ((m = INCISOS_SEGMENT_REGEX.exec(segment)) !== null) {
    incisos.push(...expandRomanList(m[1]));
  }

  const alineas: string[] = [];
  ALINEAS_SEGMENT_REGEX.lastIndex = 0;
  while ((m = ALINEAS_SEGMENT_REGEX.exec(segment)) !== null) {
    alineas.push(...expandAlineaList(m[1]));
  }

  return { special, artigos, paragrafos, incisos, alineas };
}

function buildKeysForSegment(seg: ParsedTargetSegment): string[] {
  const keys: string[] = [];
  const hasDeviceParts =
    seg.artigos.length > 0 ||
    seg.paragrafos.length > 0 ||
    seg.incisos.length > 0 ||
    seg.alineas.length > 0;

  if (seg.special.length > 0 && !hasDeviceParts) {
    return seg.special;
  }
  if (!hasDeviceParts) return keys;

  let prefixes = seg.artigos.length > 0 ? seg.artigos.map((a) => `art.${a}`) : [''];

  if (seg.paragrafos.length > 0) {
    prefixes = prefixes.flatMap((p) =>
      seg.paragrafos.map((par) => {
        const segKey = par === 'unico' ? 'par.unico' : `par.${par}`;
        return p ? `${p}.${segKey}` : segKey;
      })
    );
  }
  if (seg.incisos.length > 0) {
    prefixes = prefixes.flatMap((p) =>
      seg.incisos.map((inc) => (p ? `${p}.inc.${inc}` : `inc.${inc}`))
    );
  }
  if (seg.alineas.length > 0) {
    prefixes = prefixes.flatMap((p) =>
      seg.alineas.map((ali) => (p ? `${p}.ali.${ali}` : `ali.${ali}`))
    );
  }

  for (const key of prefixes) {
    if (key) keys.push(key);
  }
  return keys;
}

const HOST_ARTICLE_QUALIFIER_REGEX =
  /,?\s*(?:(?:conforme\s+)?(?:propost[oa]s?|alterad[oa]s?|inclu[íi]d[oa]s?|acresc(?:id[oa]s?|entad[oa]s?)|modificad[oa]s?|constantes?|contid[oa]s?|previst[oa]s?|redigid[oa]s?)\s+(?:pel[oa]s?|d[oa]s?|n[oa]s?)|(?:na\s+forma|nos\s+termos)\s+d[oa]s?)\s+art\.?\s*(\d+)(?:[º°o])?(?:-([A-Z]+))?(?:\s+d[oa]\s+(?:Projeto\s+de\s+Lei(?:\s+Complementar)?|PLP?|PEC|MPV?|PDL|PRS|Substitutivo|Proposi[çc][ãa]o|texto)(?:\s+n[º°o\.]?\s*[\d.]+(?:,\s*de\s*\d{4}|\/\d{4})?)?)?/i;

export function extractHostArticleScope(
  clause: string,
  ast?: LegislativeNode[]
): { cleanedClause: string; hostArtKey?: string } {
  const match = clause.match(HOST_ARTICLE_QUALIFIER_REGEX);
  if (!match || match.index === undefined) {
    return { cleanedClause: clause };
  }
  const num = parseInt(match[1], 10);
  if (Number.isNaN(num)) {
    return { cleanedClause: clause };
  }
  const alpha = match[2]?.toUpperCase();
  const candidateHostKey = `art.${num}${alpha ? `-${alpha}` : ''}`;

  if (ast) {
    const all = flattenAst(ast);
    const hasHostAmendmentBlock = all.some(
      (n) => n.inAmendmentBlock && n.normalizedKey.startsWith(`${candidateHostKey}.alt.`)
    );
    if (!hasHostAmendmentBlock) {
      return { cleanedClause: clause };
    }
  }

  const before = clause.slice(0, match.index);
  const after = clause.slice(match.index + match[0].length);
  const cleanedClause = `${before} ${after}`
    .replace(/\s+/g, ' ')
    .replace(/\s+,/g, ',')
    .trim();

  if (
    !/\b(?:arts?\.?|artigos?|par[áa]grafos?|incisos?|al[íi]neas?|itens?|ementa|ep[íi]grafe)\b|§§?/i.test(
      cleanedClause
    )
  ) {
    return { cleanedClause: clause };
  }

  return { cleanedClause, hostArtKey: candidateHostKey };
}

/**
 * Resolve uma ou mais referências textuais de dispositivos (ex.: "os arts. 3º e 4º",
 * "os §§ 1º e 2º do art. 1º", "os incisos I a III do art. 2º") para nós existentes na AST.
 */
export function resolveTargetNodes(
  ast: LegislativeNode[],
  commandHeader: string,
  hostArtKey?: string
): TargetResolutionResult {
  const all = flattenAst(ast);
  const scoped =
    hostArtKey !== undefined
      ? { cleanedClause: commandHeader, hostArtKey }
      : extractHostArticleScope(commandHeader, ast);
  const effectiveHostArtKey = scoped.hostArtKey;

  const rawSegments = scoped.cleanedClause
    .split(SEGMENT_SPLIT_REGEX)
    .map((s) => s.trim())
    .filter(Boolean);

  const parsedSegments = rawSegments.map(parseTargetSegment);

  // Herança de hierarquia da direita para a esquerda (ex.: "o § 1º e o § 2º do art. 3º")
  for (let i = parsedSegments.length - 2; i >= 0; i--) {
    const seg = parsedSegments[i];
    const hasChild =
      seg.paragrafos.length > 0 || seg.incisos.length > 0 || seg.alineas.length > 0;
    if (!hasChild) continue;

    if (seg.artigos.length === 0) {
      for (let j = i + 1; j < parsedSegments.length; j++) {
        if (parsedSegments[j].artigos.length > 0) {
          seg.artigos = [...parsedSegments[j].artigos];
          break;
        }
      }
    }
    if (seg.paragrafos.length === 0 && (seg.incisos.length > 0 || seg.alineas.length > 0)) {
      for (let j = i + 1; j < parsedSegments.length; j++) {
        const cand = parsedSegments[j];
        if (
          cand.paragrafos.length > 0 &&
          ((seg.alineas.length > 0 && cand.alineas.length > 0) ||
            (seg.incisos.length > 0 && cand.incisos.length > 0))
        ) {
          seg.paragrafos = [...cand.paragrafos];
          break;
        }
      }
    }
    if (seg.incisos.length === 0 && seg.alineas.length > 0) {
      for (let j = i + 1; j < parsedSegments.length; j++) {
        const cand = parsedSegments[j];
        if (cand.incisos.length > 0 && cand.alineas.length > 0) {
          seg.incisos = [...cand.incisos];
          break;
        }
      }
    }
  }

  const targets: LegislativeNode[] = [];
  const missingKeys: string[] = [];
  const seenNodeIds = new Set<string>();
  const seenMissing = new Set<string>();

  for (const seg of parsedSegments) {
    const keys = buildKeysForSegment(seg);
    for (const key of keys) {
      let node: LegislativeNode | null = null;
      if (key === 'ementa' || key === 'epigrafe') {
        node = all.find((n) => n.type === key) ?? null;
      } else if (effectiveHostArtKey) {
        node =
          all.find((n) => n.normalizedKey === `${effectiveHostArtKey}.alt.${key}`) ??
          all.find(
            (n) =>
              n.normalizedKey.startsWith(`${effectiveHostArtKey}.alt.`) &&
              n.normalizedKey.endsWith(`.${key}`)
          ) ??
          null;
      } else {
        node =
          all.find((n) => n.normalizedKey === key) ??
          all.find((n) => n.normalizedKey.endsWith(`.alt.${key}`)) ??
          null;
      }

      if (node) {
        if (!seenNodeIds.has(node.id)) {
          seenNodeIds.add(node.id);
          targets.push(node);
        }
      } else if (!seenMissing.has(key)) {
        seenMissing.add(key);
        missingKeys.push(key);
      }
    }
  }

  return { targets, missingKeys };
}

/**
 * Resolve uma referência textual de dispositivo (ex.: "art. 3º", "§ 2º do art. 5º", "inciso II do art. 4º", "ementa")
 * para um nó existente na AST atual.
 */
export function resolveTargetNode(
  ast: LegislativeNode[],
  commandHeader: string,
  hostArtKey?: string
): LegislativeNode | null {
  return resolveTargetNodes(ast, commandHeader, hostArtKey).targets[0] ?? null;
}

/**
 * Extrai o corpo redacional após o comando (após dois-pontos ":" e eventual quebra de linha),
 * preservando integralmente o texto literal da emenda (removendo apenas aspas externas de citação
 * e eventual fechamento "(NR)" externo quando envolverem todo o bloco).
 */
function extractProposedBody(amendmentText: string, colonIndex: number): string {
  const after = amendmentText.slice(colonIndex + 1).trim();
  if (!after) return '';

  const pairs: Array<[string, string]> = [
    ['"', '"'],
    ['“', '”'],
  ];
  for (const [open, close] of pairs) {
    if (!after.startsWith(open)) continue;
    const suffixNrMatch = after.match(
      new RegExp(`^\\${open}([\\s\\S]*)\\${close}\\s*\\(NR\\)$`)
    );
    if (suffixNrMatch) {
      const inner = suffixNrMatch[1];
      if (!inner.includes(close)) {
        return inner.trim();
      }
    }
    if (after.endsWith(close)) {
      const inner = after.slice(1, -1);
      if (!inner.includes(close) || !/["”]\s*\r?\n\s*["“]/.test(inner)) {
        return inner.trim();
      }
    }
  }

  return after;
}

const CONTEXTUAL_STUB_LINE_REGEX =
  /^["“']?\s*(?:Art\.?\s*\d+(?:[º°o])?(?:-[A-Z]+)?\.?|§\s*\d+(?:[º°o])?(?:-[A-Z]+)?\.?|Par[áa]grafo\s+[úu]nico\.?|[IVXLCDM]+(?:-[A-Z]+)?\s*[-–—.\)]|[a-z](?:-[A-Z]+)?\))\s*(?:\.{3,}|…+|(?:\.\s+){2,}\.)\s*["”']?(?:\s*\(NR\))?$/i;

/**
 * Remove com segurança linhas contextuais pontilhadas nas bordas (ex.: "Art. 7º .....", "§ 8º .....",
 * ".....” (NR)") sem jamais alterar ou suprimir qualquer palavra do núcleo redacional da emenda.
 */
function unwrapContextualCitationEnvelope(
  body: string,
  inAmendmentBlockTarget: boolean
): { text: string; unwrapped: boolean } {
  const lines = body.split(/\r?\n/);
  let start = 0;
  while (start < lines.length) {
    const t = lines[start].trim();
    if (!t || isOmissionLine(t) || CONTEXTUAL_STUB_LINE_REGEX.test(t)) {
      start += 1;
      continue;
    }
    break;
  }

  let end = lines.length - 1;
  while (end >= start) {
    const t = lines[end].trim();
    if (!t || isOmissionLine(t) || /^(?:["”']\s*)?\(NR\)$/i.test(t)) {
      end -= 1;
      continue;
    }
    break;
  }

  if (start > end) {
    return { text: body.trim(), unwrapped: false };
  }

  const unwrapped = start > 0 || end < lines.length - 1;
  const kept = lines.slice(start, end + 1);

  if (unwrapped || inAmendmentBlockTarget) {
    kept[kept.length - 1] = kept[kept.length - 1]
      .replace(/\s*["”']?\s*\(NR\)\s*["”']?$/i, '')
      .trimEnd();
  }

  return { text: kept.join('\n').trim(), unwrapped };
}

const AMENDMENT_HEADER_LINE_REGEX =
  /^(?:SUB)?EMENDA(?:\s+(?:ADITIVA|MODIFICATIVA|SUPRESSIVA|SUBSTITUTIVA|AGLUTINATIVA|DE\s+REDA[ÇC][ÃA]O|DE\s+PLEN[ÁA]RIO))?(?:\s+N[º°o\.]?\s*[\d\w\/-]*)?(?:\s*[-–—]\s*[A-ZÁÉÍÓÚÂÊÔÃÕÇ0-9\/\s-]+)?(?:\s*\([^)]*\))?$/i;

/**
 * Remove linhas iniciais puramente identificadoras do cabeçalho da emenda
 * (ex.: "EMENDA Nº    - CCJ", "EMENDA ADITIVA Nº 2"), preservando todo o comando e o corpo.
 */
function stripAmendmentHeaderLines(raw: string): string {
  const lines = raw.split(/\r?\n/);
  let idx = 0;
  while (idx < lines.length) {
    const t = lines[idx].trim();
    if (!t || AMENDMENT_HEADER_LINE_REGEX.test(t)) {
      idx += 1;
      continue;
    }
    break;
  }
  return lines.slice(idx).join('\n').trim();
}

/**
 * Extrai apenas o bloco inicial de comando (descartando seções seguintes como JUSTIFICAÇÃO:).
 */
function extractCommandClause(trimmed: string): string {
  const lines = trimmed.split(/\r?\n/);
  const commandLines: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) {
      if (commandLines.length > 0) break;
      continue;
    }
    if (/^(?:JUSTIFICA[ÇC][ÃA]O|JUSTIFICATIVA|SALA\s+DA)\b/i.test(t)) {
      break;
    }
    commandLines.push(t);
  }
  return commandLines.join(' ').trim();
}

/**
 * Localiza o dois-pontos (":") que encerra a cláusula de comando da emenda,
 * priorizando ":" seguido de quebra de linha ou aspas de abertura.
 */
function findCommandColonIndex(text: string): number {
  const match = text.match(/:\s*(?:\r?\n|["“'])/);
  if (match && match.index !== undefined) {
    return match.index;
  }
  return text.indexOf(':');
}

type StructuralDeviceType = 'artigo' | 'paragrafo' | 'inciso' | 'alinea' | 'item';

interface NewDeviceSpec {
  type: StructuralDeviceType;
  ordinalNumber?: number;
  alphaSuffix?: string;
  isUniqueParagraph?: boolean;
}

const HIERARCHY_RANK: Record<StructuralDeviceType, number> = {
  artigo: 1,
  paragrafo: 2,
  inciso: 3,
  alinea: 4,
  item: 5,
};

function parseSingleNewDeviceSpec(fragment: string): NewDeviceSpec | null {
  const clean = fragment.trim().replace(/[.,;:\s]+$/, '');
  if (!clean) return null;

  if (/^par[áa]grafo\s+[úu]nico$/i.test(clean)) {
    return { type: 'paragrafo', ordinalNumber: 1, isUniqueParagraph: true };
  }

  const parMatch = clean.match(/^(?:par[áa]grafo|§§?)\s*(\d+)(?:[º°o])?(?:-([A-Z]+))?$/i);
  if (parMatch) {
    return {
      type: 'paragrafo',
      ordinalNumber: parseInt(parMatch[1], 10),
      alphaSuffix: parMatch[2]?.toUpperCase(),
    };
  }

  const incMatch = clean.match(/^inciso\s+([IVXLCDM]+)(?:-([A-Z]+))?$/i);
  if (incMatch) {
    const romanUpper = incMatch[1].toUpperCase();
    if (!isValidRoman(romanUpper)) return null;
    const ord = romanToInt(romanUpper);
    if (ord === null) return null;
    return {
      type: 'inciso',
      ordinalNumber: ord,
      alphaSuffix: incMatch[2]?.toUpperCase(),
    };
  }

  const aliMatch = clean.match(/^al[íi]nea\s+["“']?([a-zA-Z])(?:-([A-Z]+))?["”']?$/i);
  if (aliMatch) {
    const ord = letterToIndex(aliMatch[1].toLowerCase());
    if (ord === null) return null;
    return {
      type: 'alinea',
      ordinalNumber: ord,
      alphaSuffix: aliMatch[2]?.toUpperCase(),
    };
  }

  const itemMatch = clean.match(/^item\s+(\d+)(?:-([A-Z]+))?$/i);
  if (itemMatch) {
    return {
      type: 'item',
      ordinalNumber: parseInt(itemMatch[1], 10),
      alphaSuffix: itemMatch[2]?.toUpperCase(),
    };
  }

  const artMatch = clean.match(/^(?:artigo|art\.?)\s*(\d+)(?:[º°o])?(?:-([A-Z]+))?$/i);
  if (artMatch) {
    return {
      type: 'artigo',
      ordinalNumber: parseInt(artMatch[1], 10),
      alphaSuffix: artMatch[2]?.toUpperCase(),
    };
  }

  return null;
}

function getNodeOrdinalSpec(node: LegislativeNode): {
  ordinalNumber?: number;
  alphaSuffix?: string;
  isUniqueParagraph?: boolean;
} {
  if (node.ordinalNumber !== undefined || node.isUniqueParagraph) {
    return {
      ordinalNumber: node.ordinalNumber,
      alphaSuffix: node.alphaSuffix,
      isUniqueParagraph: node.isUniqueParagraph,
    };
  }
  const label = node.label.trim();
  if (node.type === 'inciso') {
    const m = label.match(/^([IVXLCDM]+)(?:-([A-Z]+))?/i);
    if (m) {
      const ord = romanToInt(m[1]);
      if (ord !== null) return { ordinalNumber: ord, alphaSuffix: m[2]?.toUpperCase() };
    }
  } else if (node.type === 'alinea') {
    const m = label.match(/^([a-zA-Z])(?:-([A-Z]+))?\)/);
    if (m) {
      const ord = letterToIndex(m[1].toLowerCase());
      if (ord !== null) return { ordinalNumber: ord, alphaSuffix: m[2]?.toUpperCase() };
    }
  }
  return {};
}

function compareDeviceOrder(
  aOrd: number | undefined,
  aAlpha: string | undefined,
  bOrd: number | undefined,
  bAlpha: string | undefined
): number {
  if (aOrd !== undefined && bOrd !== undefined && aOrd !== bOrd) {
    return aOrd - bOrd;
  }
  const aa = aAlpha ?? '';
  const bb = bAlpha ?? '';
  if (aa === bb) return 0;
  return aa < bb ? -1 : 1;
}

interface AdditionPlacementResult {
  target: LegislativeNode;
  position: 'insert_before' | 'insert_after' | 'insert_first_child';
  shouldRenumber: boolean;
  newNodeType?: LegislativeNode['type'];
}

function resolveParentChildAddition(
  currentAst: LegislativeNode[],
  headerBeforeRenumber: string,
  hasRenumber: boolean,
  hostArtKey?: string
): AdditionPlacementResult | { blocked: true } | null {
  const normalizedHeader = headerBeforeRenumber.replace(/\s+/g, ' ').trim();
  let newSpec: NewDeviceSpec | null = null;
  let parentClause = '';

  // Ordem A: "Acrescente-se ao <pai> ..., o/a seguinte <novo>"
  const orderAMatch = normalizedHeader.match(/^(.+?)(?:,|\s)+\b(?:o|a)\s+seguinte\s+(.+)$/i);
  if (orderAMatch) {
    const candidateSpec = parseSingleNewDeviceSpec(orderAMatch[2]);
    if (candidateSpec) {
      newSpec = candidateSpec;
      parentClause = orderAMatch[1];
    }
  }

  // Ordem B com "o/a seguinte": "Acrescente-se/Insira-se o/a seguinte <novo> ao/no <pai>"
  if (!newSpec) {
    const orderBSeguMatch = normalizedHeader.match(
      /^(?:acrescentem?-se|incluam?-se|insiram?-se|adicionem?-se)\s+(?:o|a)\s+seguinte\s+(.+?)\s+(?:ao|à|no|na)\s+(.+)$/i
    );
    if (orderBSeguMatch) {
      const candidateSpec = parseSingleNewDeviceSpec(orderBSeguMatch[1]);
      if (candidateSpec) {
        newSpec = candidateSpec;
        parentClause = orderBSeguMatch[2];
      }
    }
  }

  // Ordem B direta sem "seguinte": "Acrescente-se [o/a] <novo> ao/no <pai>"
  if (!newSpec) {
    const orderBDirectMatch = normalizedHeader.match(
      /^(?:acrescentem?-se|incluam?-se|insiram?-se|adicionem?-se)\s+(?:(?:o|a)\s+)?(.+?)\s+(?:ao|à|no|na)\s+(.+)$/i
    );
    if (orderBDirectMatch) {
      const candidateSpec = parseSingleNewDeviceSpec(orderBDirectMatch[1]);
      if (candidateSpec) {
        newSpec = candidateSpec;
        parentClause = orderBDirectMatch[2];
      }
    }
  }

  if (!newSpec || !parentClause) return null;

  const { targets, missingKeys } = resolveTargetNodes(currentAst, parentClause, hostArtKey);
  if (targets.length !== 1 || missingKeys.length > 0) return null;

  const parent = targets[0];
  const parentRank = HIERARCHY_RANK[parent.type as StructuralDeviceType];
  const childRank = HIERARCHY_RANK[newSpec.type];
  if (!parentRank || !childRank || childRank <= parentRank) return null;

  const sameTypeChildren = parent.children.filter((c) => c.type === newSpec!.type);
  if (sameTypeChildren.length === 0) {
    return {
      target: parent,
      position: 'insert_first_child',
      shouldRenumber: false,
      newNodeType: newSpec.type,
    };
  }

  const existingSame = sameTypeChildren.find((child) => {
    if (newSpec!.isUniqueParagraph && child.isUniqueParagraph) return true;
    const childSpec = getNodeOrdinalSpec(child);
    return (
      newSpec!.ordinalNumber !== undefined &&
      childSpec.ordinalNumber === newSpec!.ordinalNumber &&
      (childSpec.alphaSuffix ?? '') === (newSpec!.alphaSuffix ?? '')
    );
  });

  if (existingSame) {
    if (hasRenumber && !existingSame.inAmendmentBlock) {
      return {
        target: existingSame,
        position: 'insert_before',
        shouldRenumber: true,
        newNodeType: newSpec.type,
      };
    }
    return { blocked: true };
  }

  let prevChild: LegislativeNode | null = null;
  let nextChild: LegislativeNode | null = null;
  for (const child of sameTypeChildren) {
    const childSpec = getNodeOrdinalSpec(child);
    const cmp = compareDeviceOrder(
      childSpec.ordinalNumber,
      childSpec.alphaSuffix,
      newSpec.ordinalNumber,
      newSpec.alphaSuffix
    );
    if (cmp < 0) {
      prevChild = child;
    } else if (cmp > 0 && !nextChild) {
      nextChild = child;
    }
  }

  if (prevChild) {
    return {
      target: prevChild,
      position: 'insert_after',
      shouldRenumber: hasRenumber && !prevChild.inAmendmentBlock,
      newNodeType: newSpec.type,
    };
  }

  if (nextChild) {
    return {
      target: nextChild,
      position: 'insert_before',
      shouldRenumber: hasRenumber && !nextChild.inAmendmentBlock,
      newNodeType: newSpec.type,
    };
  }

  return {
    target: sameTypeChildren[sameTypeChildren.length - 1],
    position: 'insert_after',
    shouldRenumber: false,
    newNodeType: newSpec.type,
  };
}

/**
 * Resolve o alvo para comandos de acréscimo considerando cláusulas como "após o...", "antes do...",
 * "ao [pai] ... o seguinte [subdispositivo]", e "o seguinte art. 3º, renumerando-se...".
 */
function resolveAdditionPlacement(
  currentAst: LegislativeNode[],
  header: string
): AdditionPlacementResult | null {
  const flatHeader = header.replace(/\s+/g, ' ').trim();
  const { cleanedClause, hostArtKey } = extractHostArticleScope(flatHeader, currentAst);
  const hasRenumber = /\brenumerando-se\b/i.test(cleanedClause);
  const headerBeforeRenumber = cleanedClause.split(/,?\s*\brenumerando-se\b/i)[0] ?? cleanedClause;

  const beforeClause = headerBeforeRenumber.match(/\bantes\s+(?:d[oa]s?\s+)?(.+)/i);
  if (beforeClause) {
    const anchor = resolveTargetNode(currentAst, beforeClause[1], hostArtKey);
    if (anchor) {
      return {
        target: anchor,
        position: 'insert_before',
        shouldRenumber: hasRenumber && !anchor.inAmendmentBlock,
      };
    }
  }

  const afterClause = headerBeforeRenumber.match(/\bap[óo]s\s+(?:o|a|os|as)?\s*(.+)/i);
  if (afterClause) {
    const anchor = resolveTargetNode(currentAst, afterClause[1], hostArtKey);
    if (anchor) {
      return {
        target: anchor,
        position: 'insert_after',
        shouldRenumber: hasRenumber && !anchor.inAmendmentBlock,
      };
    }
  }

  const parentChildPlacement = resolveParentChildAddition(
    currentAst,
    headerBeforeRenumber,
    hasRenumber,
    hostArtKey
  );
  if (parentChildPlacement) {
    if ('blocked' in parentChildPlacement) {
      return null;
    }
    return parentChildPlacement;
  }

  const directTarget = resolveTargetNode(currentAst, headerBeforeRenumber, hostArtKey);
  if (directTarget) {
    if (hasRenumber || /\bo\s+seguinte\b/i.test(headerBeforeRenumber)) {
      // Ex.: "Inclua-se ... o seguinte art. 3º, renumerando-se o atual art. 3º como art. 4º"
      if (hasRenumber) {
        return {
          target: directTarget,
          position: 'insert_before',
          shouldRenumber: !directTarget.inAmendmentBlock,
        };
      }
    }
    return {
      target: directTarget,
      position: 'insert_after',
      shouldRenumber: false,
    };
  }

  // Fallback quando o número novo (ex.: art. 4º) ainda não existe na AST: busca o imediatamente anterior (art. 3º)
  const newArtMatch = headerBeforeRenumber.match(/art\.?\s*(\d+)(?:[º°o])?/i);
  if (newArtMatch) {
    const num = parseInt(newArtMatch[1], 10);
    if (num > 1) {
      const prev = resolveTargetNode(currentAst, `art. ${num - 1}`, hostArtKey);
      if (prev) {
        return { target: prev, position: 'insert_after', shouldRenumber: false };
      }
    }
  }

  return null;
}

function findParentListForNode(
  nodes: LegislativeNode[],
  targetId: string
): LegislativeNode[] | null {
  for (const n of nodes) {
    if (n.id === targetId) return nodes;
    const found = findParentListForNode(n.children, targetId);
    if (found) return found;
  }
  return null;
}

function isRenumberableType(type: LegislativeNode['type']): type is RenumberableType {
  return (
    type === 'artigo' ||
    type === 'paragrafo' ||
    type === 'inciso' ||
    type === 'alinea' ||
    type === 'item'
  );
}

function buildRenumberOpsAfterDeletion(
  currentAst: LegislativeNode[],
  deletedTargets: LegislativeNode[]
): ASTOperation[] {
  const deletedIds = new Set(deletedTargets.map((t) => t.id));
  const groups = new Map<LegislativeNode[], Map<RenumberableType, LegislativeNode[]>>();

  for (const target of deletedTargets) {
    if (target.inAmendmentBlock || !isRenumberableType(target.type)) continue;
    const parentList = findParentListForNode(currentAst, target.id);
    if (!parentList) continue;
    let byType = groups.get(parentList);
    if (!byType) {
      byType = new Map<RenumberableType, LegislativeNode[]>();
      groups.set(parentList, byType);
    }
    const list = byType.get(target.type) ?? [];
    list.push(target);
    byType.set(target.type, list);
  }

  const renumOps: ASTOperation[] = [];
  for (const [parentList, byType] of groups.entries()) {
    for (const [nodeType, groupDeleted] of byType.entries()) {
      const deletedSetInGroup = new Set(groupDeleted.map((n) => n.id));
      let firstDeletedIdx = -1;
      for (let i = 0; i < parentList.length; i++) {
        if (deletedSetInGroup.has(parentList[i].id)) {
          firstDeletedIdx = i;
          break;
        }
      }

      const survivors = parentList.filter(
        (n) => !deletedIds.has(n.id) && !n.inAmendmentBlock && n.type === nodeType
      );
      if (survivors.length === 0) continue;

      const afterAnchor =
        firstDeletedIdx >= 0
          ? parentList.find(
              (n, idx) =>
                idx > firstDeletedIdx &&
                !deletedIds.has(n.id) &&
                !n.inAmendmentBlock &&
                n.type === nodeType
            )
          : undefined;
      const anchor = afterAnchor ?? survivors[0];

      renumOps.push({
        id: nextOpId(),
        type: 'renumber_siblings',
        targetNodeId: anchor.id,
        targetDescription: `Renumeração sequencial dos dispositivos remanescentes (${anchor.label || anchor.type})`,
        proposedBy: 'deterministic',
        confidence: 0.9,
        reason: 'Renumeração expressamente determinada pela cláusula "renumerando-se" após supressão.',
      });
    }
  }

  return renumOps;
}

function formatTargetList(targets: LegislativeNode[]): string {
  const labels = targets.map((t) => t.label || t.type);
  if (labels.length === 0) return '';
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} e ${labels[1]}`;
  return `${labels.slice(0, -1).join(', ')} e ${labels[labels.length - 1]}`;
}

function extractQuotedStrings(text: string): string[] {
  const out: string[] = [];
  const regex = /"([^"]+)"|“([^”]+)”|'([^']+)'|‘([^’]+)’/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const val = m[1] ?? m[2] ?? m[3] ?? m[4] ?? '';
    if (val) out.push(val);
  }
  return out;
}

const EXPR_NOUN_PATTERN =
  '(?:as?\\s+express(?:[ãa]o|[õo]es)|os?\\s+termos?|as?\\s+palavras?|os?\\s+trechos?|os?\\s+voc[áa]bulos?|as?\\s+frases?)';
const QUOTED_LITERAL_PATTERN = '(?:"[^"]+"|“[^”]+”|\'[^\']+\'|‘[^’]+’)';
const TARGET_PREP_PATTERN = '(?:nos?|nas?|dos?|das?|em)';
const REPLACE_CONNECTOR_PATTERN =
  '(?:por|pel[oa]s?\\s+(?:express(?:[ãa]o|[õo]es)|termos?|palavras?|trechos?|voc[áa]bulos?|frases?))';

const SUB_DIRECT_REGEX = new RegExp(
  `substituam?-se\\s+${EXPR_NOUN_PATTERN}\\s+(${QUOTED_LITERAL_PATTERN})\\s+${REPLACE_CONNECTOR_PATTERN}\\s+(${QUOTED_LITERAL_PATTERN})\\s*,?\\s+(.+)`,
  'i'
);

const SUB_INVERTED_REGEX = new RegExp(
  `substituam?-se\\s*,?\\s*(${TARGET_PREP_PATTERN}\\s+.+?)\\s*,?\\s+${EXPR_NOUN_PATTERN}\\s*:?\\s*(${QUOTED_LITERAL_PATTERN})\\s+${REPLACE_CONNECTOR_PATTERN}\\s+(${QUOTED_LITERAL_PATTERN})\\s*\\.?$`,
  'i'
);

const DEL_EXPR_DIRECT_REGEX = new RegExp(
  `(?:suprimam?-se|excluam?-se|retirem?-se)\\s+${EXPR_NOUN_PATTERN}\\s*:?\\s*(${QUOTED_LITERAL_PATTERN}(?:\\s*(?:,|e)\\s*${QUOTED_LITERAL_PATTERN})*)\\s*,?\\s+(.+)`,
  'i'
);

const DEL_EXPR_INVERTED_REGEX = new RegExp(
  `(?:suprimam?-se|excluam?-se|retirem?-se)\\s*,?\\s*(${TARGET_PREP_PATTERN}\\s+.+?)\\s*,?\\s+${EXPR_NOUN_PATTERN}\\s*:?\\s*(${QUOTED_LITERAL_PATTERN}(?:\\s*(?:,|e)\\s*${QUOTED_LITERAL_PATTERN})*)\\s*\\.?$`,
  'i'
);

function cleanTrailingBlockClose(text: string): string {
  return text.replace(/\s*["”']?\s*\(NR\)\s*["”']?$/i, '').trimEnd();
}

function extractSubtreeLiteral(sourceText: string, node: LegislativeNode): string {
  const flat = flattenAst([node]);
  let minStart = Infinity;
  let maxEnd = -1;
  for (const n of flat) {
    for (const p of n.provenance) {
      if (p.startOffset < minStart) minStart = p.startOffset;
      if (p.endOffset > maxEnd) maxEnd = p.endOffset;
    }
  }
  if (minStart < Infinity && maxEnd > minStart) {
    return cleanTrailingBlockClose(sourceText.slice(minStart, maxEnd).trim());
  }
  return cleanTrailingBlockClose(node.rawLine.trim());
}

function isOmissionNode(node: LegislativeNode): boolean {
  return (
    node.type === 'bloco_alteracao' ||
    (node.type === 'texto_livre' && isOmissionLine(node.text))
  );
}

function childMatchesExisting(
  incoming: LegislativeNode,
  existing: {
    type: LegislativeNode['type'];
    ordinalNumber?: number;
    alphaSuffix?: string;
    isUniqueParagraph?: boolean;
  }
): boolean {
  if (incoming.type !== existing.type) return false;
  const incSpec = getNodeOrdinalSpec(incoming);
  if (incSpec.isUniqueParagraph && existing.isUniqueParagraph) return true;
  if (incSpec.isUniqueParagraph || existing.isUniqueParagraph) return false;
  return (
    incSpec.ordinalNumber !== undefined &&
    existing.ordinalNumber === incSpec.ordinalNumber &&
    (existing.alphaSuffix ?? '') === (incSpec.alphaSuffix ?? '')
  );
}

function buildChildNormalizedKey(parentKey: string, child: LegislativeNode): string {
  const leafSegment = child.normalizedKey.includes('.')
    ? child.normalizedKey.replace(/^art\.[^.]+\./, '')
    : child.normalizedKey;
  return `${parentKey}.${leafSegment}`;
}

/**
 * Desdobra emendas modificativas parciais sobre artigo em bloco alterador (ex.: "Dê-se ao art. 6º
 * da Lei nº X, na forma do art. 5º do projeto, a seguinte redação:" com linhas pontilhadas preservando
 * caput e/ou subdispositivos existentes) em operações cirúrgicas por dispositivo.
 */
function tryBuildPartialAmendmentBlockOps(
  target: LegislativeNode,
  body: string,
  header: string
): InterpretationResult | null {
  if (!target.inAmendmentBlock || target.type !== 'artigo') {
    return null;
  }

  const parsed = parseLegislativeText(body, 'amendment_preview', 0, {
    assumeNormativeContext: true,
  });
  const nonOmissionRoots = parsed.filter((n) => !isOmissionNode(n));
  if (nonOmissionRoots.length !== 1 || nonOmissionRoots[0].type !== 'artigo') {
    return null;
  }

  const incomingArt = nonOmissionRoots[0];
  const caputIsOmission = isOmissionLine(incomingArt.text);
  const hasOmissionChild =
    parsed.some(isOmissionNode) || incomingArt.children.some(isOmissionNode);
  const headerTargetsCaput = /\bcaput\b/i.test(header);

  // Se não há qualquer sinal de recorte parcial (pontilhado ou menção a caput), deixa o fluxo normal atuar
  if (!caputIsOmission && !hasOmissionChild && !headerTargetsCaput) {
    return null;
  }

  const substantiveChildren = incomingArt.children.filter((c) => !isOmissionNode(c));

  // Se houver texto livre não classificado no meio do bloco parcial, falha com segurança para revisão manual
  if (substantiveChildren.some((c) => c.type === 'texto_livre')) {
    return {
      operations: [],
      confidence: 0,
      explanation: `Alteração parcial em ${target.label} contém trechos não estruturados que exigem revisão no Mapeador Manual Assistido.`,
      requiresManualReview: true,
    };
  }

  const ops: ASTOperation[] = [];
  const modifiedLabels: string[] = [];
  const insertedLabels: string[] = [];

  if (!caputIsOmission && incomingArt.text.trim().length > 0) {
    const caputLine = cleanTrailingBlockClose(incomingArt.rawLine.trim());
    ops.push({
      id: nextOpId(),
      type: 'replace_node',
      targetNodeId: target.id,
      targetDescription: `caput de ${target.label}`,
      newText: caputLine,
      proposedBy: 'deterministic',
      confidence: 0.92,
      reason: `Nova redação literal para o caput de ${target.label}, preservando desdobramentos inalterados.`,
    });
    modifiedLabels.push(`caput de ${target.label}`);
  }

  interface VirtualChild {
    nodeIdOrKey: string;
    label: string;
    type: LegislativeNode['type'];
    ordinalNumber?: number;
    alphaSuffix?: string;
    isUniqueParagraph?: boolean;
  }

  const virtualChildren: VirtualChild[] = target.children.map((c) => {
    const spec = getNodeOrdinalSpec(c);
    return {
      nodeIdOrKey: c.id,
      label: c.label || c.type,
      type: c.type,
      ordinalNumber: spec.ordinalNumber,
      alphaSuffix: spec.alphaSuffix,
      isUniqueParagraph: spec.isUniqueParagraph,
    };
  });

  for (const child of substantiveChildren) {
    const childIsOmissionStub = isOmissionLine(child.text) && child.children.length === 0;
    const existingIdx = virtualChildren.findIndex((vc) => childMatchesExisting(child, vc));

    if (existingIdx >= 0) {
      if (childIsOmissionStub) {
        // Linha contextual pontilhada de subdispositivo já existente (ex.: "§ 1º ......"): preservar intocado
        continue;
      }
      const existing = virtualChildren[existingIdx];
      const childLiteral = extractSubtreeLiteral(body, child);
      ops.push({
        id: nextOpId(),
        type: 'replace_node',
        targetNodeId: existing.nodeIdOrKey,
        targetDescription: `${existing.label} (${target.label})`,
        newText: childLiteral,
        proposedBy: 'deterministic',
        confidence: 0.92,
        reason: `Nova redação literal para ${existing.label} de ${target.label}, preservando demais dispositivos do bloco alterador.`,
      });
      modifiedLabels.push(existing.label);
      continue;
    }

    // Subdispositivo novo a ser inserido na posição ordinal correta dentro do artigo alterador
    const childLiteral = extractSubtreeLiteral(body, child);
    const childSpec = getNodeOrdinalSpec(child);
    const sameType = virtualChildren.filter((vc) => vc.type === child.type);

    let opType: 'insert_after' | 'insert_before' | 'insert_first_child' = 'insert_first_child';
    let anchorTargetId = target.id;
    let anchorLabel = target.label;
    let insertVirtualIdx = virtualChildren.length;

    if (sameType.length > 0) {
      let prevSame: VirtualChild | null = null;
      let nextSame: VirtualChild | null = null;
      for (const vc of sameType) {
        const cmp = compareDeviceOrder(
          vc.ordinalNumber,
          vc.alphaSuffix,
          childSpec.ordinalNumber,
          childSpec.alphaSuffix
        );
        if (cmp < 0) {
          prevSame = vc;
        } else if (cmp > 0 && !nextSame) {
          nextSame = vc;
        }
      }

      if (prevSame) {
        opType = 'insert_after';
        anchorTargetId = prevSame.nodeIdOrKey;
        anchorLabel = prevSame.label;
        insertVirtualIdx = virtualChildren.indexOf(prevSame) + 1;
      } else if (nextSame) {
        opType = 'insert_before';
        anchorTargetId = nextSame.nodeIdOrKey;
        anchorLabel = nextSame.label;
        insertVirtualIdx = virtualChildren.indexOf(nextSame);
      } else {
        const lastSame = sameType[sameType.length - 1];
        opType = 'insert_after';
        anchorTargetId = lastSame.nodeIdOrKey;
        anchorLabel = lastSame.label;
        insertVirtualIdx = virtualChildren.indexOf(lastSame) + 1;
      }
    } else if (virtualChildren.length > 0) {
      if (child.type === 'inciso') {
        const firstParIdx = virtualChildren.findIndex((vc) => vc.type === 'paragrafo');
        if (firstParIdx >= 0) {
          opType = 'insert_before';
          anchorTargetId = virtualChildren[firstParIdx].nodeIdOrKey;
          anchorLabel = virtualChildren[firstParIdx].label;
          insertVirtualIdx = firstParIdx;
        } else {
          const lastChild = virtualChildren[virtualChildren.length - 1];
          opType = 'insert_after';
          anchorTargetId = lastChild.nodeIdOrKey;
          anchorLabel = lastChild.label;
          insertVirtualIdx = virtualChildren.length;
        }
      } else {
        const lastChild = virtualChildren[virtualChildren.length - 1];
        opType = 'insert_after';
        anchorTargetId = lastChild.nodeIdOrKey;
        anchorLabel = lastChild.label;
        insertVirtualIdx = virtualChildren.length;
      }
    }

    const posPhrase =
      opType === 'insert_first_child'
        ? 'Dentro de'
        : opType === 'insert_before'
          ? 'Antes de'
          : 'Após';

    ops.push({
      id: nextOpId(),
      type: opType,
      targetNodeId: anchorTargetId,
      targetDescription: `${posPhrase} ${anchorLabel} (${target.label})`,
      newNodeType: child.type,
      newText: childLiteral,
      proposedBy: 'deterministic',
      confidence: 0.9,
      reason: `Acréscimo de ${child.label || child.type} ${posPhrase.toLowerCase()} ${anchorLabel} em ${target.label}.`,
    });
    insertedLabels.push(child.label || child.type);

    virtualChildren.splice(insertVirtualIdx, 0, {
      nodeIdOrKey: buildChildNormalizedKey(target.normalizedKey, child),
      label: child.label || child.type,
      type: child.type,
      ordinalNumber: childSpec.ordinalNumber,
      alphaSuffix: childSpec.alphaSuffix,
      isUniqueParagraph: childSpec.isUniqueParagraph,
    });
  }

  if (ops.length === 0) {
    return null;
  }

  const parts: string[] = [];
  if (modifiedLabels.length > 0) {
    parts.push(`nova redação em ${modifiedLabels.join(', ')}`);
  }
  if (insertedLabels.length > 0) {
    parts.push(`acréscimo de ${insertedLabels.join(', ')}`);
  }

  return {
    operations: ops,
    confidence: 0.91,
    explanation: `Alteração parcial identificada em ${target.label} (${parts.join(' e ')}), preservando os demais dispositivos indicados por linhas pontilhadas.`,
    requiresManualReview: false,
  };
}

/**
 * Interpretador 100% determinístico e offline de comandos legislativos canônicos.
 */
export function interpretAmendmentDeterministic(
  amendmentRawText: string,
  currentAst: LegislativeNode[]
): InterpretationResult {
  const trimmed = stripAmendmentHeaderLines(amendmentRawText);
  const commandClause = extractCommandClause(trimmed);

  // 1. Substituição de expressão (ordem direta ou invertida)
  const subDirect = commandClause.match(SUB_DIRECT_REGEX);
  const subInverted = subDirect ? null : commandClause.match(SUB_INVERTED_REGEX);
  if (subDirect || subInverted) {
    const targetExpr = subDirect ? subDirect[3] : subInverted![1];
    const oldExpr = extractQuotedStrings(subDirect ? subDirect[1] : subInverted![2])[0];
    const newExpr = extractQuotedStrings(subDirect ? subDirect[2] : subInverted![3])[0];
    if (oldExpr && newExpr) {
      const { targets, missingKeys } = resolveTargetNodes(currentAst, targetExpr);
      if (targets.length > 0 && missingKeys.length === 0) {
        const targetListText = formatTargetList(targets);
        return {
          operations: targets.map((target) => ({
            id: nextOpId(),
            type: 'replace_substring',
            targetNodeId: target.id,
            targetDescription: target.label || target.type,
            targetSubstring: oldExpr,
            replacementSubstring: newExpr,
            proposedBy: 'deterministic',
            confidence: 0.95,
            reason: `Substituição literal de expressão em ${target.label || target.type}.`,
          })),
          confidence: 0.95,
          explanation: `Comando de substituição de expressão identificado em ${targetListText}.`,
          requiresManualReview: false,
        };
      }
    }
  }

  // 2. Supressão de expressão (ordem direta ou invertida)
  const delDirect = commandClause.match(DEL_EXPR_DIRECT_REGEX);
  const delInverted = delDirect ? null : commandClause.match(DEL_EXPR_INVERTED_REGEX);
  if (delDirect || delInverted) {
    const exprsRaw = delDirect ? delDirect[1] : delInverted![2];
    const targetExpr = delDirect ? delDirect[2] : delInverted![1];
    const expressions = extractQuotedStrings(exprsRaw);
    if (expressions.length > 0) {
      const { targets, missingKeys } = resolveTargetNodes(currentAst, targetExpr);
      if (targets.length > 0 && missingKeys.length === 0) {
        const targetListText = formatTargetList(targets);
        const ops: ASTOperation[] = [];
        for (const target of targets) {
          for (const expr of expressions) {
            ops.push({
              id: nextOpId(),
              type: 'replace_substring',
              targetNodeId: target.id,
              targetDescription: target.label || target.type,
              targetSubstring: expr,
              replacementSubstring: '',
              proposedBy: 'deterministic',
              confidence: 0.95,
              reason: `Supressão literal de expressão em ${target.label || target.type}.`,
            });
          }
        }
        return {
          operations: ops,
          confidence: 0.95,
          explanation: `Comando de supressão de expressão identificado em ${targetListText}.`,
          requiresManualReview: false,
        };
      }
    }
  }

  // Guarda de segurança: comandos que citam expressão/termo/palavra ou trecho longo entre aspas
  // nunca devem cair na supressão integral do dispositivo.
  const mentionsExpressionNoun =
    /\b(?:express(?:[ãa]o|[õo]es)|termos?|palavras?|trechos?|voc[áa]bulos?|frases?)\b/i.test(
      commandClause
    );
  const hasNonAlineaQuote = extractQuotedStrings(commandClause).some((s) => s.length >= 2);

  // 3. Supressão de dispositivo(s) inteiro(s), com suporte a plural, intervalos e cláusula renumerando-se
  if (
    /^(?:suprimam?-se|excluam?-se)\b/i.test(commandClause) &&
    !commandClause.includes(':') &&
    !mentionsExpressionNoun &&
    !hasNonAlineaQuote
  ) {
    const hasRenumber = /\b(?:renumerando-se|reordenando-se)\b/i.test(commandClause);
    const targetClause =
      commandClause.split(/,?\s*\b(?:renumerando-se|reordenando-se)\b/i)[0] ?? commandClause;
    const { targets, missingKeys } = resolveTargetNodes(currentAst, targetClause);

    if (missingKeys.length > 0) {
      return {
        operations: [],
        confidence: 0,
        explanation: `Dispositivo(s) alvo da supressão não localizado(s) na proposição (${missingKeys.join(', ')}). Revise no Mapeador Manual Assistido ou acione o conector LLM (BYOK).`,
        requiresManualReview: true,
      };
    }

    if (targets.length > 0) {
      const deleteOps: ASTOperation[] = targets.map((target) => ({
        id: nextOpId(),
        type: 'delete_node',
        targetNodeId: target.id,
        targetDescription: target.label || target.type,
        proposedBy: 'deterministic',
        confidence: 0.92,
        reason: `Supressão integral de ${target.label || target.type}.`,
      }));
      const renumOps = hasRenumber ? buildRenumberOpsAfterDeletion(currentAst, targets) : [];
      const ops = [...deleteOps, ...renumOps];
      const targetListText = formatTargetList(targets);

      return {
        operations: ops,
        confidence: 0.92,
        explanation: `Comando supressivo identificado para ${targetListText}${renumOps.length > 0 ? ' com renumeração subsequente' : ''}.`,
        requiresManualReview: false,
      };
    }
  }

  // 4. Acréscimo ou Nova Redação com corpo após ":"
  const colonIdx = findCommandColonIndex(trimmed);
  if (colonIdx > 0) {
    const header = trimmed.slice(0, colonIdx).replace(/\s+/g, ' ').trim();
    const body = extractProposedBody(trimmed, colonIdx);

    if (/^(?:acrescentem?-se|incluam?-se|insiram?-se|adicionem?-se)\b/i.test(header) && body) {
      const placement = resolveAdditionPlacement(currentAst, header);
      if (placement) {
        const { target, position, shouldRenumber, newNodeType } = placement;
        const unwrapped = unwrapContextualCitationEnvelope(body, target.inAmendmentBlock);
        let finalBody = unwrapped.text;
        let omissionNotice = '';
        if (!target.inAmendmentBlock) {
          const stripped = stripOmissionMarkersForOwnNorm(finalBody);
          finalBody = stripped.cleanedText;
          if (stripped.removedOmissionLines > 0) {
            omissionNotice = ' Marcador de manutenção (".....") omitido no texto de norma nova.';
          }
        } else if (unwrapped.unwrapped) {
          omissionNotice = ' Linhas contextuais pontilhadas do bloco alterador removidas automaticamente.';
        }

        const positionPhrase =
          position === 'insert_first_child'
            ? 'Dentro de'
            : position === 'insert_before'
              ? 'Antes de'
              : 'Após';
        const explainVerb =
          position === 'insert_first_child'
            ? 'inserir dentro de'
            : position === 'insert_before'
              ? 'inserir antes de'
              : 'inserir após';

        const ops: ASTOperation[] = [
          {
            id: nextOpId(),
            type: position,
            targetNodeId: target.id,
            targetDescription: `${positionPhrase} ${target.label || target.type}`,
            newNodeType,
            newText: finalBody,
            proposedBy: 'deterministic',
            confidence: 0.88,
            reason: `Acréscimo de dispositivo ${explainVerb} ${target.label || target.type}.`,
          },
        ];

        if (shouldRenumber) {
          ops.push({
            id: nextOpId(),
            type: 'renumber_siblings',
            targetNodeId: target.id,
            targetDescription: `Renumeração sequencial a partir de ${target.label || target.type}`,
            proposedBy: 'deterministic',
            confidence: 0.88,
            reason: 'Renumeração expressamente determinada pela cláusula "renumerando-se" da emenda.',
          });
        }

        return {
          operations: ops,
          confidence: 0.88,
          explanation: `Comando aditivo identificado (${explainVerb} ${target.label || target.type}${shouldRenumber ? ' com renumeração subsequente' : ''}).${omissionNotice}`,
          requiresManualReview: false,
        };
      }
    }

    // 5. Nova redação / alteração: Dê-se ao art. X a seguinte redação: <texto>
    if (
      /^(?:d[êe]em-se|d[êe]-se|alterem?-se|modifiquem?-se|passam?\s+a\s+vigorar|d[áa]\s+nova\s+reda[çc][ãa]o)/i.test(
        header
      ) &&
      body
    ) {
      const { targets, missingKeys } = resolveTargetNodes(currentAst, header);
      if (targets.length === 1 && missingKeys.length === 0) {
        const target = targets[0];

        // Caso especial: emenda modificativa parcial sobre artigo em bloco alterador (com pontilhados ou menção a caput)
        const partialBlockRes = tryBuildPartialAmendmentBlockOps(target, body, header);
        if (partialBlockRes) {
          return partialBlockRes;
        }

        const unwrapped = unwrapContextualCitationEnvelope(body, target.inAmendmentBlock);
        let finalBody = unwrapped.text;
        let omissionNotice = '';
        if (!target.inAmendmentBlock) {
          const stripped = stripOmissionMarkersForOwnNorm(finalBody);
          finalBody = stripped.cleanedText;
          if (stripped.removedOmissionLines > 0) {
            omissionNotice =
              ' Marcador de manutenção (".....") detectado como preservação dos desdobramentos existentes e omitido.';
          }
        } else if (unwrapped.unwrapped) {
          omissionNotice = ' Linhas contextuais pontilhadas do bloco alterador removidas automaticamente.';
        }

        return {
          operations: [
            {
              id: nextOpId(),
              type: 'replace_node',
              targetNodeId: target.id,
              targetDescription: target.label || target.type,
              newText: finalBody,
              proposedBy: 'deterministic',
              confidence: 0.9,
              reason: `Nova redação literal para ${target.label || target.type}.`,
            },
          ],
          confidence: 0.9,
          explanation: `Comando modificativo identificado para ${target.label || target.type}.${omissionNotice}`,
          requiresManualReview: false,
        };
      }
    }
  }

  return {
    operations: [],
    confidence: 0,
    explanation:
      'Padrão redacional não reconhecido automaticamente no modo offline. Use o Mapeador Manual Assistido ou ative o conector LLM (BYOK).',
    requiresManualReview: true,
  };
}
