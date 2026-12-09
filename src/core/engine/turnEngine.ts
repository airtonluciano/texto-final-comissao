import {
  AffectedReference,
  AmendmentInput,
  ASTOperation,
  LegislativeNode,
  NodeDiff,
  TurnSnapshot,
} from '../ast/types';
import { cloneAst, findNodeByIdOrKey, parseLegislativeText } from '../ast/parser';
import { formatNodeLine, serializeAst } from '../ast/serializer';
import { findVerbatimSpan, verifyOperationsVerbatim } from '../verbatim/verbatimLock';
import { sha256Hex } from '../verbatim/provenance';
import { computeWordDiff } from './diff';
import { findAffectedReferences, renumberOwnPropositionSiblings } from './renumbering';

export interface TurnExecutionResult {
  ok: boolean;
  error?: string;
  snapshot?: TurnSnapshot;
  renumberedLabels?: string[];
}

function findParentList(
  nodes: LegislativeNode[],
  targetIdOrKey: string,
  parentKey = ''
): { list: LegislativeNode[]; index: number; parentKey: string } | null {
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.id === targetIdOrKey || n.normalizedKey === targetIdOrKey) {
      return { list: nodes, index: i, parentKey };
    }
    const found = findParentList(n.children, targetIdOrKey, n.normalizedKey);
    if (found) return found;
  }
  return null;
}

/**
 * Simula ou executa um turno de consolidação sobre um clone imutável da AST.
 * Aplica obrigatoriamente a Trava Verbatim antes de qualquer mutação.
 */
export async function executeTurn(params: {
  turnNumber: number;
  amendment: AmendmentInput;
  currentAst: LegislativeNode[];
  operations: ASTOperation[];
  interpreterMode: 'deterministic' | 'llm_byok' | 'manual';
  note?: string;
}): Promise<TurnExecutionResult> {
  const { turnNumber, amendment, currentAst, operations, interpreterMode, note } = params;

  // Caso especial: Emenda marcada como Prejudicada
  if (operations.length === 1 && operations[0].type === 'mark_prejudicada') {
    const textBefore = serializeAst(currentAst);
    const hash = await sha256Hex(textBefore);
    const cloned = cloneAst(currentAst);
    return {
      ok: true,
      snapshot: {
        turnNumber,
        amendmentId: amendment.id,
        amendmentLabel: amendment.label,
        amendmentRawText: amendment.rawText,
        status: 'prejudicada',
        operations,
        interpreterMode,
        astBefore: cloneAst(currentAst),
        astAfter: cloned,
        hashBefore: hash,
        hashAfter: hash,
        diffs: [],
        affectedReferences: [],
        timestamp: new Date().toISOString(),
        note: note ?? operations[0].reason ?? 'Emenda declarada prejudicada.',
      },
    };
  }

  // 1. Trava Verbatim OBRIGATÓRIA
  const verbatimCheck = verifyOperationsVerbatim(operations, amendment.rawText, currentAst);
  if (!verbatimCheck.valid) {
    const details = verbatimCheck.violations
      .map((v) => `[${v.field}] ${v.message} -> "${v.offendingText.slice(0, 80)}"`)
      .join(' | ');
    return {
      ok: false,
      error: `Bloqueado pela Trava Verbatim: ${details}`,
    };
  }

  const astBefore = cloneAst(currentAst);
  const astAfter = cloneAst(currentAst);
  const diffs: NodeDiff[] = [];
  const affectedReferences: AffectedReference[] = [];
  const renumberedLabels: string[] = [];

  for (const op of operations) {
    if (op.type === 'replace_node') {
      if (!op.targetNodeId) {
        return { ok: false, error: `Operação ${op.id} sem dispositivo-alvo.` };
      }
      const target = findNodeByIdOrKey(astAfter, op.targetNodeId);
      if (!target) {
        return {
          ok: false,
          error: `Dispositivo-alvo "${op.targetNodeId}" não encontrado (pode ter sido suprimido em turno anterior — considere marcar a emenda como prejudicada).`,
        };
      }
      const beforeFormatted = formatNodeLine(target);
      const newText = (op.newText ?? '').trim();
      const span = findVerbatimSpan(amendment.rawText, newText);

      // Se o novo texto já incluir o próprio label no início, evita duplicar o label
      if (target.label && target.type !== 'epigrafe' && target.type !== 'ementa' && target.type !== 'preambulo') {
        const escapedLabel = target.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const startsWithOwnLabel = new RegExp(`^${escapedLabel}\\s+`, 'i');
        target.text = startsWithOwnLabel.test(newText)
          ? newText.replace(startsWithOwnLabel, '')
          : newText;
      } else {
        target.text = newText;
      }

      target.hasNR = /\(NR\)\s*["”']?$/.test(target.text);
      target.provenance.push({
        sourceType: 'amendment',
        sourceId: amendment.id,
        turnNumber,
        startOffset: span?.startOffset ?? 0,
        endOffset: span?.endOffset ?? 0,
      });

      const afterFormatted = formatNodeLine(target);
      diffs.push({
        nodeId: target.id,
        nodeLabel: target.label || target.type,
        action: 'modified',
        beforeText: beforeFormatted,
        afterText: afterFormatted,
        wordDiff: computeWordDiff(beforeFormatted, afterFormatted),
      });
    } else if (op.type === 'replace_substring') {
      if (!op.targetNodeId || !op.targetSubstring) {
        return { ok: false, error: `Operação ${op.id} incompleta para substituição de trecho.` };
      }
      const target = findNodeByIdOrKey(astAfter, op.targetNodeId);
      if (!target) {
        return { ok: false, error: `Dispositivo-alvo "${op.targetNodeId}" não encontrado.` };
      }
      const matchSpan = findVerbatimSpan(target.text, op.targetSubstring);
      if (!matchSpan) {
        return {
          ok: false,
          error: `Trecho "${op.targetSubstring}" não localizado no dispositivo ${target.label || target.type}.`,
        };
      }
      const beforeFormatted = formatNodeLine(target);
      const rep = op.replacementSubstring ?? '';
      const beforePart = target.text.slice(0, matchSpan.startOffset);
      const afterPart = target.text.slice(matchSpan.endOffset);
      // Limpa espaço duplicado apenas quando suprimindo uma expressão inteira
      const joined = rep === ''
        ? `${beforePart}${afterPart}`.replace(/ {2,}/g, ' ').replace(/\s+([,.;:])/g, '$1').trim()
        : `${beforePart}${rep}${afterPart}`;

      target.text = joined;
      const amendSpan = rep ? findVerbatimSpan(amendment.rawText, rep) : null;
      target.provenance.push({
        sourceType: 'amendment',
        sourceId: amendment.id,
        turnNumber,
        startOffset: amendSpan?.startOffset ?? 0,
        endOffset: amendSpan?.endOffset ?? 0,
      });

      const afterFormatted = formatNodeLine(target);
      diffs.push({
        nodeId: target.id,
        nodeLabel: target.label || target.type,
        action: 'modified',
        beforeText: beforeFormatted,
        afterText: afterFormatted,
        wordDiff: computeWordDiff(beforeFormatted, afterFormatted),
      });
    } else if (op.type === 'insert_after' || op.type === 'insert_before') {
      if (!op.targetNodeId) {
        return { ok: false, error: `Operação ${op.id} sem nó de referência para inserção.` };
      }
      const loc = findParentList(astAfter, op.targetNodeId);
      if (!loc) {
        return { ok: false, error: `Dispositivo de referência "${op.targetNodeId}" não encontrado.` };
      }
      const refNode = loc.list[loc.index];
      const rawInserted = op.newLabel
        ? `${op.newLabel.trim()} ${(op.newText ?? '').trim()}`.trim()
        : (op.newText ?? '').trim();

      const parsedNew = parseLegislativeText(rawInserted, amendment.id, turnNumber);
      if (parsedNew.length === 0) {
        return { ok: false, error: `Texto a inserir na operação ${op.id} está vazio.` };
      }
      const newNode = parsedNew[0];
      if (op.newNodeType) newNode.type = op.newNodeType;
      if (refNode.inAmendmentBlock) {
        newNode.inAmendmentBlock = true;
      }

      const insertIdx = op.type === 'insert_after' ? loc.index + 1 : loc.index;
      loc.list.splice(insertIdx, 0, newNode);

      const afterFormatted = formatNodeLine(newNode);
      diffs.push({
        nodeId: newNode.id,
        nodeLabel: newNode.label || newNode.type,
        action: 'added',
        beforeText: '',
        afterText: afterFormatted,
        wordDiff: computeWordDiff('', afterFormatted),
      });
    } else if (op.type === 'delete_node') {
      if (!op.targetNodeId) {
        return { ok: false, error: `Operação ${op.id} sem dispositivo-alvo para supressão.` };
      }
      const loc = findParentList(astAfter, op.targetNodeId);
      if (!loc) {
        return {
          ok: false,
          error: `Dispositivo "${op.targetNodeId}" não encontrado para supressão.`,
        };
      }
      const target = loc.list[loc.index];
      if (target.inAmendmentBlock) {
        return {
          ok: false,
          error:
            'LC 95/1998, art. 12, III, "c": em bloco alterador de lei vigente, não suprima o número do dispositivo; substitua o texto mantendo a numeração seguida da indicação "(revogado)".',
        };
      }
      const refs = findAffectedReferences(astAfter, target);
      affectedReferences.push(...refs);

      const beforeFormatted = formatNodeLine(target);
      loc.list.splice(loc.index, 1);

      diffs.push({
        nodeId: target.id,
        nodeLabel: target.label || target.type,
        action: 'removed',
        beforeText: beforeFormatted,
        afterText: '',
        wordDiff: computeWordDiff(beforeFormatted, ''),
      });
    } else if (op.type === 'renumber_siblings') {
      if (!op.targetNodeId) {
        return { ok: false, error: `Operação ${op.id} de renumeração sem nó de referência.` };
      }
      const loc = findParentList(astAfter, op.targetNodeId);
      if (!loc) {
        return { ok: false, error: `Referência "${op.targetNodeId}" não encontrada para renumeração.` };
      }
      const refNode = loc.list[loc.index];
      if (
        refNode.type !== 'artigo' &&
        refNode.type !== 'paragrafo' &&
        refNode.type !== 'inciso' &&
        refNode.type !== 'alinea' &&
        refNode.type !== 'item'
      ) {
        return { ok: false, error: `Tipo "${refNode.type}" não suporta renumeração automática.` };
      }
      const renum = renumberOwnPropositionSiblings(loc.list, refNode.type, loc.parentKey);
      if (renum.blockedByArt12) {
        return {
          ok: false,
          error:
            'LC 95/1998, art. 12, III, "b": é vedada a renumeração de dispositivos em blocos alteradores de lei vigente.',
        };
      }
      diffs.push(...renum.diffs);
      renumberedLabels.push(...renum.renumberedLabels);
    }
  }

  const hashBefore = await sha256Hex(serializeAst(astBefore));
  const hashAfter = await sha256Hex(serializeAst(astAfter));

  return {
    ok: true,
    renumberedLabels,
    snapshot: {
      turnNumber,
      amendmentId: amendment.id,
      amendmentLabel: amendment.label,
      amendmentRawText: amendment.rawText,
      status: 'applied',
      operations,
      interpreterMode,
      astBefore,
      astAfter,
      hashBefore,
      hashAfter,
      diffs,
      affectedReferences,
      timestamp: new Date().toISOString(),
      note,
    },
  };
}
