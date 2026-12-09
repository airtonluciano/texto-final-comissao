import {
  AuditFinding,
  FinalRevisionRecord,
  LegislativeNode,
  MechanicalFixProposal,
  WordDiffChunk,
} from '../ast/types';
import {
  cloneAst,
  findNodeByIdOrKey,
  flattenAst,
  reassignSubtreeKeys,
} from '../ast/parser';
import { formatArticleLabel, formatParagraphLabel } from '../ast/roman';
import { formatNodeLine, serializeAst } from '../ast/serializer';
import {
  isOmissionLine,
  stripOmissionMarkersForOwnNorm,
} from '../ast/legislativeFormatting';
import { extractLexicalTokens } from '../verbatim/provenance';
import { findVerbatimSpan } from '../verbatim/verbatimLock';
import { computeWordDiff } from '../engine/diff';

export function buildFindingKey(finding: AuditFinding): string {
  return `${finding.ruleId}|${finding.nodeId ?? ''}|${finding.message}`;
}

function findParentListById(
  nodes: LegislativeNode[],
  targetId: string
): { list: LegislativeNode[]; index: number } | null {
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].id === targetId) return { list: nodes, index: i };
    const found = findParentListById(nodes[i].children, targetId);
    if (found) return found;
  }
  return null;
}

function pickLastContentNodeForNR(articleNode: LegislativeNode): LegislativeNode {
  const subtree = flattenAst([articleNode]);
  for (let i = subtree.length - 1; i >= 0; i--) {
    const candidate = subtree[i];
    if (
      candidate.type !== 'bloco_alteracao' &&
      !isOmissionLine(candidate.text) &&
      candidate.text.trim().length > 0
    ) {
      return candidate;
    }
  }
  return articleNode;
}

/**
 * Propõe uma correção mecânica 1-clique (determinística, com prévia de diff) para erros/alertas
 * estritamente formais da LC nº 95/1998 que não exigem decisão semântica.
 */
export function proposeMechanicalFix(
  currentAst: LegislativeNode[],
  finding: AuditFinding
): MechanicalFixProposal | null {
  if (!finding.nodeId || finding.severity === 'ok') return null;

  const origNode = findNodeByIdOrKey(currentAst, finding.nodeId);
  if (!origNode) return null;

  const newAst = cloneAst(currentAst);
  const node = findNodeByIdOrKey(newAst, finding.nodeId);
  if (!node) return null;

  const findingKey = finding.findingKey ?? buildFindingKey(finding);
  const nodeLabel = finding.nodeLabel ?? (node.label || node.type);

  let actionLabel = '';
  let beforeText = formatNodeLine(origNode);
  let afterText = '';

  switch (finding.ruleId) {
    case 'LC95-ART4-EPIGRAFE-CAIXA': {
      actionLabel = 'Converter epígrafe para MAIÚSCULAS (art. 4º)';
      node.text = node.text.toLocaleUpperCase('pt-BR');
      afterText = formatNodeLine(node);
      break;
    }

    case 'LC95-ART10-VI-CAIXA': {
      actionLabel = 'Converter agrupamento para MAIÚSCULAS (art. 10, VI)';
      node.label = node.label.toLocaleUpperCase('pt-BR');
      node.text = node.text.toLocaleUpperCase('pt-BR');
      afterText = formatNodeLine(node);
      break;
    }

    case 'LC95-ART12-IIID-NR-DUPLICADO':
    case 'LC95-ART12-IIID-NR-AUSENTE':
    case 'LC95-ART12-FECHAMENTO-POSICAO': {
      actionLabel =
        finding.ruleId === 'LC95-ART12-FECHAMENTO-POSICAO'
          ? 'Mover aspas de fechamento e "(NR)" para o final do artigo (art. 12, III, "d")'
          : finding.ruleId === 'LC95-ART12-IIID-NR-DUPLICADO'
            ? 'Manter "(NR)" uma única vez ao final do artigo (art. 12, III, "d")'
            : 'Adicionar "(NR)" ao final do artigo alterado (art. 12, III, "d")';

      beforeText = serializeAst([origNode]);

      // Detecta o estilo de fechamento usado no artigo original (ex.: '” (NR)', '" (NR)', '(NR)”', '(NR)"')
      const origSubtree = flattenAst([origNode]);
      let detectedStyle = origNode.quotePrefix === '"' ? '(NR)"' : '” (NR)';
      for (const n of origSubtree) {
        const line = formatNodeLine(n);
        if (/”\s*\(NR\)\s*$/.test(line)) {
          detectedStyle = '” (NR)';
          break;
        }
        if (/"\s*\(NR\)\s*$/.test(line)) {
          detectedStyle = '" (NR)';
          break;
        }
        if (/\(NR\)\s*”\s*$/.test(line)) {
          detectedStyle = '(NR)”';
          break;
        }
        if (/\(NR\)\s*"\s*$/.test(line)) {
          detectedStyle = '(NR)"';
          break;
        }
      }

      const subtree = flattenAst([node]);
      for (const n of subtree) {
        n.quoteSuffix = undefined;
        n.text = n.text
          .replace(/\s*["”']?\s*\(NR\)\s*["”']?$/g, '')
          .replace(/\s*\(NR\)/g, '')
          .replace(/\s*["”']$/, '')
          .replace(/[ \t]{2,}/g, ' ')
          .trimEnd();
        n.hasNR = false;
      }

      const lastTarget = pickLastContentNodeForNR(node);
      if (detectedStyle === '” (NR)' || detectedStyle === '" (NR)') {
        lastTarget.quoteSuffix = detectedStyle;
      } else {
        lastTarget.text = `${lastTarget.text.trimEnd()} (NR)`;
        lastTarget.quoteSuffix = detectedStyle.endsWith('”') ? '”' : '"';
      }
      lastTarget.hasNR = true;
      node.hasNR = true;
      afterText = serializeAst([node]);
      break;
    }

    case 'LC95-ART10-I-ORDINAL':
    case 'LC95-ART10-I-CARDINAL': {
      if (node.ordinalNumber === undefined) return null;
      actionLabel = 'Ajustar numeração ordinal/cardinal do artigo (art. 10, I)';
      node.label = formatArticleLabel(node.ordinalNumber, node.alphaSuffix);
      afterText = formatNodeLine(node);
      break;
    }

    case 'LC95-ART10-III-ORDINAL':
    case 'LC95-ART10-III-CARDINAL': {
      if (node.ordinalNumber === undefined) return null;
      actionLabel = 'Ajustar numeração ordinal/cardinal do parágrafo (art. 10, III)';
      node.label = formatParagraphLabel(node.ordinalNumber, node.alphaSuffix);
      afterText = formatNodeLine(node);
      break;
    }

    case 'LC95-ART10-III-PARAGRAFO-UNICO': {
      actionLabel = 'Converter para "Parágrafo único." (art. 10, III)';
      node.label = 'Parágrafo único.';
      node.isUniqueParagraph = true;
      node.ordinalNumber = 1;
      const updatedKey = node.normalizedKey.includes('.par.')
        ? node.normalizedKey.replace(/\.par\.[^.]+$/, '.par.unico')
        : 'par.unico';
      node.normalizedKey = updatedKey;
      reassignSubtreeKeys(node, updatedKey, true);
      afterText = formatNodeLine(node);
      break;
    }

    case 'LC95-PONTUACAO-DOIS-PONTOS': {
      actionLabel = 'Encerrar cabeça de enumeração com dois-pontos ":"';
      const t = node.text.trimEnd();
      node.text = /[.;]$/.test(t) ? t.replace(/[.;]$/, ':') : `${t}:`;
      afterText = formatNodeLine(node);
      break;
    }

    case 'LC95-PONTUACAO-ENUM-INTERMEDIARIO': {
      actionLabel = 'Encerrar item intermediário com ponto-e-vírgula ";"';
      const t = node.text.trimEnd();
      node.text = /\.$/.test(t) ? t.replace(/\.$/, ';') : `${t};`;
      afterText = formatNodeLine(node);
      break;
    }

    case 'LC95-PONTUACAO-ENUM-FINAL': {
      actionLabel = 'Encerrar último item de enumeração com ponto final "."';
      const t = node.text.trimEnd();
      node.text = /;\s*(?:e|ou)?\s*$/i.test(t)
        ? t.replace(/;\s*(?:e|ou)?\s*$/i, '.')
        : `${t}.`;
      afterText = formatNodeLine(node);
      break;
    }

    case 'LC95-ART11-REMISSAO-DESLOCADA': {
      const fromText = finding.extra?.fromText;
      const toText = finding.extra?.toText;
      if (!fromText || !toText) return null;
      const span = findVerbatimSpan(node.text, fromText);
      if (!span) return null;
      actionLabel = `Atualizar remissão "${fromText}" → "${toText}"`;
      node.text =
        node.text.slice(0, span.startOffset) + toText + node.text.slice(span.endOffset);
      afterText = formatNodeLine(node);
      break;
    }

    case 'LC95-OMISSAO-EM-NORMA-NOVA': {
      actionLabel = 'Remover marcador pontilhado de omissão (".....") em norma nova';
      if (isOmissionLine(node.text)) {
        const loc = findParentListById(newAst, node.id);
        if (!loc) return null;
        loc.list.splice(loc.index, 1);
        afterText = '';
      } else {
        const cleaned = stripOmissionMarkersForOwnNorm(node.text).cleanedText;
        node.text = cleaned;
        afterText = formatNodeLine(node);
      }
      break;
    }

    default:
      return null;
  }

  if (beforeText === afterText) return null;

  return {
    findingKey,
    ruleId: finding.ruleId,
    lc95Reference: finding.lc95Reference,
    nodeId: origNode.id,
    nodeLabel,
    actionLabel,
    beforeText,
    afterText,
    wordDiff: computeWordDiff(beforeText, afterText),
    newAst,
  };
}

export function applyMechanicalFix(
  currentAst: LegislativeNode[],
  proposal: MechanicalFixProposal
): { nextAst: LegislativeNode[]; record: FinalRevisionRecord } {
  const astBefore = cloneAst(currentAst);
  const nextAst = cloneAst(proposal.newAst);

  const beforeTokens = new Set(extractLexicalTokens(proposal.beforeText));
  const afterTokens = extractLexicalTokens(proposal.afterText);
  const introducedTokens = Array.from(
    new Set(afterTokens.filter((t) => !beforeTokens.has(t)))
  );

  const record: FinalRevisionRecord = {
    id: `rev_mech_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    kind: 'mechanical_lc95',
    ruleId: proposal.ruleId,
    lc95Reference: proposal.lc95Reference,
    nodeId: proposal.nodeId,
    nodeLabel: proposal.nodeLabel,
    summary: proposal.actionLabel,
    beforeText: proposal.beforeText,
    afterText: proposal.afterText,
    wordDiff: proposal.wordDiff,
    introducedTokens,
    timestamp: new Date().toISOString(),
    astBefore,
  };

  return { nextAst, record };
}

export function previewManualNodeEdit(params: {
  currentAst: LegislativeNode[];
  nodeId: string;
  newText: string;
  baseAllowedText: string;
}): {
  beforeText: string;
  afterText: string;
  wordDiff: WordDiffChunk[];
  introducedTokens: string[];
} | null {
  const { currentAst, nodeId, newText, baseAllowedText } = params;
  const origNode = findNodeByIdOrKey(currentAst, nodeId);
  if (!origNode) return null;

  const beforeText = formatNodeLine(origNode);
  const previewNode: LegislativeNode = { ...origNode, text: newText };
  const afterText = formatNodeLine(previewNode);

  const allowedSet = new Set(extractLexicalTokens(baseAllowedText));
  const newTokens = extractLexicalTokens(afterText);
  const introducedTokens = Array.from(
    new Set(newTokens.filter((t) => !allowedSet.has(t)))
  );

  return {
    beforeText,
    afterText,
    wordDiff: computeWordDiff(beforeText, afterText),
    introducedTokens,
  };
}

export function applyManualNodeEdit(params: {
  currentAst: LegislativeNode[];
  nodeId: string;
  newText: string;
  baseAllowedText: string;
  finding: AuditFinding;
}): { nextAst: LegislativeNode[]; record: FinalRevisionRecord } {
  const { currentAst, nodeId, newText, baseAllowedText, finding } = params;
  const astBefore = cloneAst(currentAst);
  const nextAst = cloneAst(currentAst);
  const target = findNodeByIdOrKey(nextAst, nodeId);
  if (!target) {
    throw new Error(`Dispositivo "${nodeId}" não encontrado para edição manual.`);
  }

  const beforeText = formatNodeLine(target);
  target.text = newText;
  target.hasNR = /\(NR\)\s*["”']?$/.test(newText);
  const afterText = formatNodeLine(target);

  const allowedSet = new Set(extractLexicalTokens(baseAllowedText));
  const afterTokens = extractLexicalTokens(afterText);
  const introducedTokens = Array.from(
    new Set(afterTokens.filter((t) => !allowedSet.has(t)))
  );

  const record: FinalRevisionRecord = {
    id: `rev_man_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    kind: 'manual_content',
    ruleId: finding.ruleId,
    lc95Reference: finding.lc95Reference,
    nodeId: target.id,
    nodeLabel: finding.nodeLabel ?? (target.label || target.type),
    summary: `Edição manual de Redação Final motivada por ${finding.lc95Reference}`,
    beforeText,
    afterText,
    wordDiff: computeWordDiff(beforeText, afterText),
    introducedTokens,
    timestamp: new Date().toISOString(),
    astBefore,
  };

  return { nextAst, record };
}
