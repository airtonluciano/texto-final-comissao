import { AffectedReference, LegislativeNode, NodeDiff } from '../ast/types';
import { flattenAst, reassignSubtreeKeys } from '../ast/parser';
import {
  formatArticleLabel,
  formatParagraphLabel,
  indexToLetter,
  intToRoman,
} from '../ast/roman';
import { computeWordDiff } from './diff';

/**
 * Encontra outros nós da proposição que fazem remissão textual ao dispositivo afetado
 * (ex.: "no art. 3º", "do § 2º", "inciso IV").
 */
export function findAffectedReferences(
  ast: LegislativeNode[],
  affectedNode: LegislativeNode
): AffectedReference[] {
  const results: AffectedReference[] = [];
  const all = flattenAst(ast);

  const patterns: RegExp[] = [];
  if (affectedNode.type === 'artigo' && affectedNode.ordinalNumber !== undefined) {
    const num = affectedNode.ordinalNumber;
    const suffix = affectedNode.alphaSuffix ? `-${affectedNode.alphaSuffix}` : '';
    patterns.push(new RegExp(`\\bart\\.?\\s*${num}[º°o]?${suffix}\\b`, 'i'));
  } else if (affectedNode.type === 'paragrafo') {
    if (affectedNode.isUniqueParagraph) {
      patterns.push(/\bpar[áa]grafo\s+[úu]nico\b/i);
    } else if (affectedNode.ordinalNumber !== undefined) {
      patterns.push(new RegExp(`§\\s*${affectedNode.ordinalNumber}[º°o]?\\b`, 'i'));
    }
  } else if (affectedNode.type === 'inciso' && affectedNode.ordinalNumber !== undefined) {
    const roman = intToRoman(affectedNode.ordinalNumber);
    patterns.push(new RegExp(`\\binciso\\s+${roman}\\b`, 'i'));
  } else if (affectedNode.type === 'alinea' && affectedNode.ordinalNumber !== undefined) {
    const letter = indexToLetter(affectedNode.ordinalNumber);
    patterns.push(new RegExp(`\\bal[íi]nea\\s+["“']?${letter}["”']?\\b`, 'i'));
  }

  if (patterns.length === 0) return results;

  for (const node of all) {
    if (node.id === affectedNode.id) continue;
    for (const pat of patterns) {
      const m = node.text.match(pat);
      if (m) {
        results.push({
          sourceNodeId: node.id,
          sourceLabel: node.label || node.type,
          excerpt: node.text.slice(0, 140),
          referencedKey: affectedNode.normalizedKey,
        });
        break;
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
): { diffs: NodeDiff[]; renumberedLabels: string[]; blockedByArt12: boolean } {
  const diffs: NodeDiff[] = [];
  const renumberedLabels: string[] = [];

  const relevant = siblings.filter((n) => n.type === targetType);
  if (relevant.some((n) => n.inAmendmentBlock)) {
    return { diffs: [], renumberedLabels: [], blockedByArt12: true };
  }

  let seq = 0;
  for (const node of relevant) {
    seq += 1;
    const oldLabel = node.label;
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
      node.label = newLabel;
      node.normalizedKey = parentKeyPrefix ? `${parentKeyPrefix}.${newKeySegment}` : newKeySegment;
      reassignSubtreeKeys(node, node.normalizedKey, true);
      renumberedLabels.push(newLabel);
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

  return { diffs, renumberedLabels, blockedByArt12: false };
}
