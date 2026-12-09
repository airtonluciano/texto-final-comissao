import { ASTOperation, LegislativeNode } from '../ast/types';
import { flattenAst } from '../ast/parser';
import {
  indexToLetter,
  intToRoman,
  isValidRoman,
  letterToIndex,
  romanToInt,
} from '../ast/roman';
import { stripOmissionMarkersForOwnNorm } from '../ast/legislativeFormatting';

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

/**
 * Resolve uma ou mais referências textuais de dispositivos (ex.: "os arts. 3º e 4º",
 * "os §§ 1º e 2º do art. 1º", "os incisos I a III do art. 2º") para nós existentes na AST.
 */
export function resolveTargetNodes(
  ast: LegislativeNode[],
  commandHeader: string
): TargetResolutionResult {
  const all = flattenAst(ast);
  const rawSegments = commandHeader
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
  commandHeader: string
): LegislativeNode | null {
  return resolveTargetNodes(ast, commandHeader).targets[0] ?? null;
}

/**
 * Extrai o corpo redacional após o comando (após dois-pontos ":" e eventual quebra de linha),
 * preservando integralmente o texto literal da emenda (removendo apenas aspas externas de citação se envolverem todo o bloco).
 */
function extractProposedBody(amendmentText: string, colonIndex: number): string {
  const after = amendmentText.slice(colonIndex + 1).trim();
  if (!after) return '';
  // Se todo o bloco estiver envolvido por um par de aspas externas de citação, remove apenas o par externo
  if (
    (after.startsWith('"') && after.endsWith('"')) ||
    (after.startsWith('“') && after.endsWith('”'))
  ) {
    return after.slice(1, -1).trim();
  }
  return after;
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

/**
 * Resolve o alvo para comandos de acréscimo considerando cláusulas como "após o...", "antes do...",
 * "o seguinte art. 3º, renumerando-se...".
 */
function resolveAdditionPlacement(
  currentAst: LegislativeNode[],
  header: string
): { target: LegislativeNode; position: 'insert_before' | 'insert_after'; shouldRenumber: boolean } | null {
  const hasRenumber = /\brenumerando-se\b/i.test(header);
  const headerBeforeRenumber = header.split(/,?\s*\brenumerando-se\b/i)[0] ?? header;

  const beforeClause = headerBeforeRenumber.match(/\bantes\s+(?:d[oa]s?\s+)?(.+)/i);
  if (beforeClause) {
    const anchor = resolveTargetNode(currentAst, beforeClause[1]);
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
    const anchor = resolveTargetNode(currentAst, afterClause[1]);
    if (anchor) {
      return {
        target: anchor,
        position: 'insert_after',
        shouldRenumber: hasRenumber && !anchor.inAmendmentBlock,
      };
    }
  }

  const directTarget = resolveTargetNode(currentAst, headerBeforeRenumber);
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
      const prev = resolveTargetNode(currentAst, `art. ${num - 1}`);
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
    const header = trimmed.slice(0, colonIdx);
    const body = extractProposedBody(trimmed, colonIdx);

    if (/^(?:acrescentem?-se|incluam?-se|insiram?-se|adicionem?-se)\b/i.test(header) && body) {
      const placement = resolveAdditionPlacement(currentAst, header);
      if (placement) {
        const { target, position, shouldRenumber } = placement;
        let finalBody = body;
        let omissionNotice = '';
        if (!target.inAmendmentBlock) {
          const stripped = stripOmissionMarkersForOwnNorm(body);
          finalBody = stripped.cleanedText;
          if (stripped.removedOmissionLines > 0) {
            omissionNotice = ' Marcador de manutenção (".....") omitido no texto de norma nova.';
          }
        }

        const ops: ASTOperation[] = [
          {
            id: nextOpId(),
            type: position,
            targetNodeId: target.id,
            targetDescription: `${position === 'insert_before' ? 'Antes de' : 'Após'} ${target.label || target.type}`,
            newText: finalBody,
            proposedBy: 'deterministic',
            confidence: 0.88,
            reason: `Acréscimo de dispositivo ${position === 'insert_before' ? 'antes de' : 'após'} ${target.label || target.type}.`,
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
          explanation: `Comando aditivo identificado (${position === 'insert_before' ? 'inserir antes de' : 'inserir após'} ${target.label || target.type}${shouldRenumber ? ' com renumeração subsequente' : ''}).${omissionNotice}`,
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
        let finalBody = body;
        let omissionNotice = '';
        if (!target.inAmendmentBlock) {
          const stripped = stripOmissionMarkersForOwnNorm(body);
          finalBody = stripped.cleanedText;
          if (stripped.removedOmissionLines > 0) {
            omissionNotice =
              ' Marcador de manutenção (".....") detectado como preservação dos desdobramentos existentes e omitido.';
          }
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
