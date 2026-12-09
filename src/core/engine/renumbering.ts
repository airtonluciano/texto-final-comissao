import { AffectedReference, LegislativeNode, NodeDiff } from '../ast/types';
import { flattenAst, reassignSubtreeKeys } from '../ast/parser';
import {
  formatArticleLabel,
  formatParagraphLabel,
  indexToLetter,
  intToRoman,
} from '../ast/roman';
import { computeWordDiff } from './diff';

export interface RenumberedDeviceChange {
  nodeId: string;
  nodeType: 'artigo' | 'paragrafo' | 'inciso' | 'alinea' | 'item';
  oldLabel: string;
  newLabel: string;
  oldKey: string;
  newKey: string;
  oldOrdinal?: number;
  newOrdinal?: number;
  oldIsUnique?: boolean;
  newIsUnique?: boolean;
  alphaSuffix?: string;
}

function buildDeviceReferencePatterns(params: {
  type: LegislativeNode['type'];
  ordinalNumber?: number;
  alphaSuffix?: string;
  isUniqueParagraph?: boolean;
}): RegExp[] {
  const { type, ordinalNumber, alphaSuffix, isUniqueParagraph } = params;
  const patterns: RegExp[] = [];

  if (type === 'artigo' && ordinalNumber !== undefined) {
    const suffix = alphaSuffix ? `-${alphaSuffix}` : '';
    patterns.push(
      new RegExp(
        `(?<![\\p{L}\\p{N}])(art(?:igo)?\\.?\\s*)${ordinalNumber}(?:[º°o])?${suffix}(?![\\p{L}\\p{N}-])`,
        'giu'
      )
    );
  } else if (type === 'paragrafo') {
    if (isUniqueParagraph) {
      patterns.push(/(?<![\p{L}\p{N}])(par[áa]grafo\s+[úu]nico)(?![\p{L}\p{N}])/giu);
    } else if (ordinalNumber !== undefined) {
      const suffix = alphaSuffix ? `-${alphaSuffix}` : '';
      patterns.push(
        new RegExp(`(§\\s*)${ordinalNumber}(?:[º°o])?${suffix}(?![\\p{L}\\p{N}-])`, 'giu')
      );
    }
  } else if (type === 'inciso' && ordinalNumber !== undefined) {
    const roman = intToRoman(ordinalNumber);
    const suffix = alphaSuffix ? `-${alphaSuffix}` : '';
    patterns.push(
      new RegExp(`(?<![\\p{L}\\p{N}])(inciso\\s+)${roman}${suffix}(?![\\p{L}\\p{N}-])`, 'giu')
    );
  } else if (type === 'alinea' && ordinalNumber !== undefined) {
    const letter = indexToLetter(ordinalNumber);
    const suffix = alphaSuffix ? `-${alphaSuffix}` : '';
    patterns.push(
      new RegExp(
        `(?<![\\p{L}\\p{N}])(al[íi]nea\\s+["“']?)${letter}${suffix}(["”']?)(?![\\p{L}\\p{N}-])`,
        'giu'
      )
    );
  } else if (type === 'item' && ordinalNumber !== undefined) {
    patterns.push(
      new RegExp(`(?<![\\p{L}\\p{N}])(item\\s+)${ordinalNumber}(?![\\p{L}\\p{N}.-])`, 'giu')
    );
  }

  return patterns;
}

function formatNumberForReference(num: number): string {
  return num <= 9 ? `${num}º` : `${num}`;
}

function buildSuggestedReference(matchedText: string, change: RenumberedDeviceChange): string | undefined {
  if (change.nodeType === 'artigo' && change.newOrdinal !== undefined) {
    const prefixMatch = matchedText.match(/^(art(?:igo)?\.?\s*)/i);
    const prefix = prefixMatch ? prefixMatch[1] : 'art. ';
    return `${prefix}${formatNumberForReference(change.newOrdinal)}`;
  }

  if (change.nodeType === 'paragrafo') {
    if (change.newIsUnique) {
      const startsUpper = /^[P§]/.test(matchedText) && matchedText.startsWith('P');
      return startsUpper ? 'Parágrafo único' : 'parágrafo único';
    }
    if (change.newOrdinal !== undefined) {
      const prefixMatch = matchedText.match(/^(§\s*)/);
      const prefix = prefixMatch ? prefixMatch[1] : '§ ';
      return `${prefix}${formatNumberForReference(change.newOrdinal)}`;
    }
  }

  if (change.nodeType === 'inciso' && change.newOrdinal !== undefined) {
    const prefixMatch = matchedText.match(/^(inciso\s+)/i);
    const prefix = prefixMatch ? prefixMatch[1] : 'inciso ';
    return `${prefix}${intToRoman(change.newOrdinal)}`;
  }

  if (change.nodeType === 'alinea' && change.newOrdinal !== undefined) {
    const m = matchedText.match(/^(al[íi]nea\s+["“']?)[a-z](?:-[A-Z]+)?(["”']?)$/i);
    if (m) {
      return `${m[1]}${indexToLetter(change.newOrdinal)}${m[2]}`;
    }
    return `alínea ${indexToLetter(change.newOrdinal)}`;
  }

  if (change.nodeType === 'item' && change.newOrdinal !== undefined) {
    const prefixMatch = matchedText.match(/^(item\s+)/i);
    const prefix = prefixMatch ? prefixMatch[1] : 'item ';
    return `${prefix}${change.newOrdinal}`;
  }

  return undefined;
}

function buildExcerptAround(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 45);
  const end = Math.min(text.length, index + length + 65);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}

/**
 * Encontra outros nós da proposição que fazem remissão textual a um dispositivo suprimido
 * (ex.: "no art. 3º", "do § 2º", "inciso IV").
 */
export function findAffectedReferences(
  ast: LegislativeNode[],
  affectedNode: LegislativeNode
): AffectedReference[] {
  const results: AffectedReference[] = [];
  const all = flattenAst(ast);
  const patterns = buildDeviceReferencePatterns({
    type: affectedNode.type,
    ordinalNumber: affectedNode.ordinalNumber,
    alphaSuffix: affectedNode.alphaSuffix,
    isUniqueParagraph: affectedNode.isUniqueParagraph,
  });

  if (patterns.length === 0) return results;

  for (const node of all) {
    if (node.id === affectedNode.id || node.inAmendmentBlock) continue;
    for (const pat of patterns) {
      pat.lastIndex = 0;
      const m = pat.exec(node.text);
      if (m) {
        results.push({
          id: `ref_del_${node.id}_${affectedNode.normalizedKey}_${m.index}`,
          sourceNodeId: node.id,
          sourceLabel: node.label || node.type,
          excerpt: buildExcerptAround(node.text, m.index, m[0].length),
          referencedKey: affectedNode.normalizedKey,
          reason: 'deleted',
          matchedText: m[0],
          oldTargetLabel: affectedNode.label || affectedNode.type,
        });
        break;
      }
    }
  }

  return results;
}

/**
 * Identifica remissões internas na proposição própria que citavam o número anterior de qualquer
 * dispositivo renumerado, gerando a sugestão de ajuste para aprovação individual do operador.
 */
export function findReferencesAffectedByRenumbering(
  ast: LegislativeNode[],
  changes: RenumberedDeviceChange[],
  excludeSourceIds?: Set<string>
): AffectedReference[] {
  const results: AffectedReference[] = [];
  if (changes.length === 0) return results;

  const all = flattenAst(ast);
  const seen = new Set<string>();

  for (const change of changes) {
    const patterns = buildDeviceReferencePatterns({
      type: change.nodeType,
      ordinalNumber: change.oldOrdinal,
      alphaSuffix: change.alphaSuffix,
      isUniqueParagraph: change.oldIsUnique,
    });
    if (patterns.length === 0) continue;

    for (const node of all) {
      if (node.id === change.nodeId) continue;
      if (node.inAmendmentBlock) continue;
      if (excludeSourceIds?.has(node.id)) continue;

      for (const pat of patterns) {
        pat.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = pat.exec(node.text)) !== null) {
          const matchedText = m[0];
          const suggestedText = buildSuggestedReference(matchedText, change);
          if (!suggestedText || suggestedText === matchedText) continue;

          const dedupeKey = `${node.id}|${matchedText}|${suggestedText}`;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);

          results.push({
            id: `ref_ren_${node.id}_${change.oldKey}_${m.index}`,
            sourceNodeId: node.id,
            sourceLabel: node.label || node.type,
            excerpt: buildExcerptAround(node.text, m.index, matchedText.length),
            referencedKey: change.oldKey,
            reason: 'renumbered',
            matchedText,
            suggestedText,
            oldTargetLabel: change.oldLabel,
            newTargetLabel: change.newLabel,
          });
        }
      }
    }
  }

  return results;
}

/**
 * Renumera irmãos de mesmo tipo APENAS no texto próprio da proposição.
 * Estritamente VEDADA em blocos alteradores (Art. 12, III, "b" da LC 95/1998).
 */
export function renumberOwnPropositionSiblings(
  siblings: LegislativeNode[],
  targetType: 'artigo' | 'paragrafo' | 'inciso' | 'alinea' | 'item',
  parentKeyPrefix = ''
): {
  diffs: NodeDiff[];
  renumberedLabels: string[];
  changes: RenumberedDeviceChange[];
  blockedByArt12: boolean;
} {
  const diffs: NodeDiff[] = [];
  const renumberedLabels: string[] = [];
  const changes: RenumberedDeviceChange[] = [];

  const relevant = siblings.filter((n) => n.type === targetType);
  if (relevant.some((n) => n.inAmendmentBlock)) {
    return { diffs: [], renumberedLabels: [], changes: [], blockedByArt12: true };
  }

  let seq = 0;
  for (const node of relevant) {
    seq += 1;
    const oldLabel = node.label;
    const oldKey = node.normalizedKey;
    const oldOrdinal = node.ordinalNumber;
    const oldIsUnique = node.isUniqueParagraph;
    const oldAlpha = node.alphaSuffix;

    let newLabel = oldLabel;
    let newKeySegment = '';

    if (targetType === 'artigo') {
      newLabel = formatArticleLabel(seq);
      newKeySegment = `art.${seq}`;
      node.ordinalNumber = seq;
      node.alphaSuffix = undefined;
    } else if (targetType === 'paragrafo') {
      if (relevant.length === 1) {
        newLabel = 'Parágrafo único.';
        newKeySegment = 'par.unico';
        node.isUniqueParagraph = true;
        node.ordinalNumber = 1;
      } else {
        newLabel = formatParagraphLabel(seq);
        newKeySegment = `par.${seq}`;
        node.isUniqueParagraph = false;
        node.ordinalNumber = seq;
      }
      node.alphaSuffix = undefined;
    } else if (targetType === 'inciso') {
      const roman = intToRoman(seq);
      const sepMatch = oldLabel.match(/([-–—\.\)])$/);
      const sep = sepMatch ? sepMatch[1] : '–';
      newLabel = `${roman} ${sep}`;
      newKeySegment = `inc.${roman}`;
      node.ordinalNumber = seq;
    } else if (targetType === 'alinea') {
      const letter = indexToLetter(seq);
      newLabel = `${letter})`;
      newKeySegment = `ali.${letter}`;
      node.ordinalNumber = seq;
    } else if (targetType === 'item') {
      newLabel = `${seq}.`;
      newKeySegment = `item.${seq}`;
      node.ordinalNumber = seq;
    }

    if (newLabel !== oldLabel) {
      const newKey = parentKeyPrefix ? `${parentKeyPrefix}.${newKeySegment}` : newKeySegment;
      node.label = newLabel;
      node.normalizedKey = newKey;
      reassignSubtreeKeys(node, node.normalizedKey, true);
      renumberedLabels.push(newLabel);
      changes.push({
        nodeId: node.id,
        nodeType: targetType,
        oldLabel,
        newLabel,
        oldKey,
        newKey,
        oldOrdinal,
        newOrdinal: node.ordinalNumber,
        oldIsUnique,
        newIsUnique: node.isUniqueParagraph,
        alphaSuffix: oldAlpha,
      });
      diffs.push({
        nodeId: node.id,
        nodeLabel: newLabel,
        action: 'renumbered',
        beforeText: `${oldLabel} ${node.text}`.trim(),
        afterText: `${newLabel} ${node.text}`.trim(),
        wordDiff: computeWordDiff(`${oldLabel} ${node.text}`.trim(), `${newLabel} ${node.text}`.trim()),
      });
    }
  }

  return { diffs, renumberedLabels, changes, blockedByArt12: false };
}
