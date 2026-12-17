import {
  AffectedReference,
  AmendmentInput,
  ASTOperation,
  LegislativeNode,
  NodeDiff,
  ReferenceAdjustmentRecord,
  TurnSnapshot,
} from '../ast/types';
import {
  cloneAst,
  findNodeByIdOrKey,
  flattenAst,
  parseLegislativeText,
  reassignSubtreeKeys,
} from '../ast/parser';
import { formatNodeLine, serializeAst } from '../ast/serializer';
import {
  splitInlineDevices,
  stripOmissionMarkersForOwnNorm,
} from '../ast/legislativeFormatting';
import { findVerbatimSpan, verifyOperationsVerbatim } from '../verbatim/verbatimLock';
import { sha256Hex } from '../verbatim/provenance';
import { computeWordDiff } from './diff';
import {
  findAffectedReferences,
  findReferencesAffectedByRenumbering,
  renumberOwnPropositionSiblings,
} from './renumbering';

export interface TurnExecutionResult {
  ok: boolean;
  error?: string;
  snapshot?: TurnSnapshot;
  renumberedLabels?: string[];
}

function resolveVerbatimText(amendmentRawText: string, candidate: string): string {
  if (!candidate) return '';
  const span = findVerbatimSpan(amendmentRawText, candidate);
  return span ? span.matchedText : candidate;
}

function markInAmendmentBlock(node: LegislativeNode): void {
  node.inAmendmentBlock = true;
  for (const child of node.children) {
    markInAmendmentBlock(child);
  }
}

function mergeTrailingOmissionChildren(
  existingChildren: LegislativeNode[],
  incomingChildren: LegislativeNode[]
): LegislativeNode[] {
  const incomingTypes = new Set(incomingChildren.map((c) => c.type));
  const preservedOthers = existingChildren.filter((c) => !incomingTypes.has(c.type));
  return [...incomingChildren, ...preservedOthers];
}

function findParentList(
  nodes: LegislativeNode[],
  targetIdOrKey: string,
  parentKey = ''
): { list: LegislativeNode[]; index: number; parentKey: string } | null {
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (
      n.id === targetIdOrKey ||
      n.normalizedKey === targetIdOrKey ||
      (n.lexmlId !== undefined && n.lexmlId === targetIdOrKey)
    ) {
      return { list: nodes, index: i, parentKey };
    }
    const found = findParentList(n.children, targetIdOrKey, n.normalizedKey);
    if (found) return found;
  }
  return null;
}

const isNormativeNodeType = (t: LegislativeNode['type']): boolean =>
  !['epigrafe', 'ementa', 'preambulo', 'fecho'].includes(t);

/**
 * Simula ou executa um turno de consolidação sobre um clone imutável da AST.
 * Aplica obrigatoriamente a Trava Verbatim antes de qualquer mutação.
 */
export async function executeTurn(params: {
  turnNumber: number;
  amendment: AmendmentInput;
  currentAst: LegislativeNode[];
  operations: ASTOperation[];
  interpreterMode: 'deterministic' | 'lexml_structured' | 'llm_byok' | 'manual';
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
  const referenceAdjustments: ReferenceAdjustmentRecord[] = [];
  const insertedNodeIds = new Set<string>();
  const deletedNodeIds = new Set<string>();
  const renumberedLabels: string[] = [];
  const autoNotes: string[] = [];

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
      const beforeFormatted = serializeAst([target]);
      const candidateText = (op.newText ?? '').trim();
      const verbatimRaw = resolveVerbatimText(amendment.rawText, candidateText);
      const span = findVerbatimSpan(amendment.rawText, candidateText);

      let workingRaw = verbatimRaw;
      let hasTrailingOmission = false;
      if (!target.inAmendmentBlock) {
        const stripped = stripOmissionMarkersForOwnNorm(verbatimRaw);
        workingRaw = stripped.cleanedText;
        hasTrailingOmission = stripped.hasTrailingOmission;
        if (stripped.removedOmissionLines > 0) {
          autoNotes.push(
            `Marcador de manutenção (".....") em ${target.label || target.type} interpretado como preservação dos desdobramentos inalterados e omitido do texto final de norma nova.`
          );
        }
      }

      const formatted = splitInlineDevices(workingRaw);
      const parsed = parseLegislativeText(formatted, amendment.id, turnNumber, {
        assumeNormativeContext: isNormativeNodeType(target.type),
      });

      if (parsed.length === 1 && parsed[0].type === target.type) {
        target.text = parsed[0].text;
        if (parsed[0].children.length > 0) {
          if (target.inAmendmentBlock) {
            markInAmendmentBlock(parsed[0]);
            target.children = parsed[0].children;
          } else {
            target.children = hasTrailingOmission
              ? mergeTrailingOmissionChildren(target.children, parsed[0].children)
              : parsed[0].children;
          }
          reassignSubtreeKeys(target, target.normalizedKey, true);
        }
        // Quando parsed[0].children.length === 0, target.children permanece intacto (preserva parágrafos/incisos existentes)
      } else {
        // Guarda estrutural: nunca concatenar rótulo do alvo (ex.: "Art. 6º") na frente de texto
        // que já inicia com rótulo de outro tipo de dispositivo (ex.: "§ 2º", "XIV –", "a)").
        const STRUCTURAL_TYPES = new Set<LegislativeNode['type']>([
          'artigo',
          'paragrafo',
          'inciso',
          'alinea',
          'item',
        ]);
        if (
          STRUCTURAL_TYPES.has(target.type) &&
          parsed.length > 0 &&
          STRUCTURAL_TYPES.has(parsed[0].type) &&
          parsed[0].type !== target.type
        ) {
          return {
            ok: false,
            error: `Incompatibilidade estrutural: a operação tenta substituir "${target.label || target.type}" (${target.type}) por texto iniciado em "${parsed[0].label || parsed[0].type}" (${parsed[0].type}). Direcione a operação diretamente ao subdispositivo correspondente.`,
          };
        }

        // Guarda estrutural: nunca engolir dispositivos irmãos dentro de um único replace_node
        // (ex.: LLM enviando § 2º e § 3º juntos no replace_node do § 2º).
        if (
          STRUCTURAL_TYPES.has(target.type) &&
          parsed.length > 1 &&
          parsed.some((n, idx) => idx > 0 && STRUCTURAL_TYPES.has(n.type))
        ) {
          const labels = parsed
            .filter((n) => STRUCTURAL_TYPES.has(n.type))
            .map((n) => n.label || n.type)
            .join(', ');
          return {
            ok: false,
            error: `Múltiplos dispositivos detectados em uma única operação "Nova redação" sobre "${target.label || target.type}" (${labels}). Separe em uma operação "Nova redação" para o dispositivo existente e "Inserir após" para cada dispositivo novo.`,
          };
        }

        // Caso o texto venha sem o rótulo do dispositivo (ex.: ementa, ou conteúdo direto do caput)
        let appliedWithChildren = false;
        if (
          target.label &&
          target.type !== 'epigrafe' &&
          target.type !== 'ementa' &&
          target.type !== 'preambulo' &&
          formatted.includes('\n')
        ) {
          const parsedWithLabel = parseLegislativeText(
            `${target.label} ${formatted}`,
            amendment.id,
            turnNumber,
            { assumeNormativeContext: isNormativeNodeType(target.type) }
          );
          if (
            parsedWithLabel.length === 1 &&
            parsedWithLabel[0].type === target.type &&
            parsedWithLabel[0].children.length > 0
          ) {
            target.text = parsedWithLabel[0].text;
            if (target.inAmendmentBlock) {
              markInAmendmentBlock(parsedWithLabel[0]);
              target.children = parsedWithLabel[0].children;
            } else {
              target.children = hasTrailingOmission
                ? mergeTrailingOmissionChildren(target.children, parsedWithLabel[0].children)
                : parsedWithLabel[0].children;
            }
            reassignSubtreeKeys(target, target.normalizedKey, true);
            appliedWithChildren = true;
          }
        }

        if (!appliedWithChildren) {
          if (
            target.label &&
            target.type !== 'epigrafe' &&
            target.type !== 'ementa' &&
            target.type !== 'preambulo'
          ) {
            const escapedLabel = target.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const startsWithOwnLabel = new RegExp(`^${escapedLabel}\\s+`, 'i');
            target.text = startsWithOwnLabel.test(formatted)
              ? formatted.replace(startsWithOwnLabel, '')
              : formatted;
          } else {
            target.text = formatted;
          }
        }
      }

      target.hasNR =
        /\(NR\)\s*["”']?$/.test(target.text) ||
        Boolean(target.quoteSuffix && /\(NR\)/.test(target.quoteSuffix));
      target.provenance.push({
        sourceType: 'amendment',
        sourceId: amendment.id,
        turnNumber,
        startOffset: span?.startOffset ?? 0,
        endOffset: span?.endOffset ?? 0,
      });

      const afterFormatted = serializeAst([target]);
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
      let left = target.text.slice(0, matchSpan.startOffset);
      let right = target.text.slice(matchSpan.endOffset);
      // Limpa vírgula/espaço órfãos na junção apenas quando suprimindo uma expressão inteira
      if (rep === '') {
        const removedTerminalPunct = matchSpan.matchedText.trimEnd().match(/([.;])$/)?.[1] ?? '';
        if (right.trim() === '' && removedTerminalPunct && left.trim().length > 0) {
          left = left.replace(/[,;:\s]+$/, '');
          if (!/[.!?]$/.test(left)) {
            right = removedTerminalPunct;
          }
        } else if (/,\s*$/.test(left) && /^\s*[.;:,]/.test(right)) {
          left = left.replace(/,\s*$/, '');
        } else if (right.trim() === '' && /,\s*$/.test(left)) {
          left = left.replace(/,\s*$/, '');
        }
      }
      const joined =
        rep === ''
          ? `${left}${right}`.replace(/ {2,}/g, ' ').replace(/\s+([,.;:])/g, '$1').trim()
          : `${left}${rep}${right}`;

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
      const candidateText = (op.newText ?? '').trim();
      let verbatimRaw = resolveVerbatimText(amendment.rawText, candidateText);

      if (!refNode.inAmendmentBlock) {
        const stripped = stripOmissionMarkersForOwnNorm(verbatimRaw);
        verbatimRaw = stripped.cleanedText;
        if (stripped.removedOmissionLines > 0) {
          autoNotes.push(
            `Marcador de manutenção (".....") omitido na inserção após/antes de ${refNode.label || refNode.type}.`
          );
        }
      }

      let rawInserted = verbatimRaw;
      if (op.newLabel && op.newLabel.trim()) {
        const trimmedLabel = op.newLabel.trim();
        const baseLabel = trimmedLabel.replace(/\.$/, '');
        const escapedLabel = baseLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (!new RegExp(`^["“']?\\s*${escapedLabel}\\.?(?:\\s|$)`, 'i').test(rawInserted)) {
          rawInserted = `${trimmedLabel} ${rawInserted}`.trim();
        }
      }
      rawInserted = splitInlineDevices(rawInserted);

      const parsedNew = parseLegislativeText(rawInserted, amendment.id, turnNumber, {
        assumeNormativeContext: isNormativeNodeType(refNode.type),
      });
      if (parsedNew.length === 0) {
        return { ok: false, error: `Texto a inserir na operação ${op.id} está vazio.` };
      }

      for (const newNode of parsedNew) {
        if (op.newNodeType && parsedNew.length === 1) {
          newNode.type = op.newNodeType;
        }
        if (refNode.inAmendmentBlock) {
          markInAmendmentBlock(newNode);
        }
        if (loc.parentKey) {
          reassignSubtreeKeys(newNode, loc.parentKey, false);
        }
      }
      if (op.newLexmlId && parsedNew.length > 0 && !parsedNew[0].lexmlId) {
        parsedNew[0].lexmlId = op.newLexmlId;
      }

      const insertIdx = op.type === 'insert_after' ? loc.index + 1 : loc.index;
      const isAppendingAtBlockEnd =
        op.type === 'insert_after' &&
        refNode.inAmendmentBlock &&
        loc.index === loc.list.length - 1;

      if (isAppendingAtBlockEnd) {
        const hadSuffix = refNode.quoteSuffix;
        const hadInlineNR = /\s*\(NR\)\s*$/.test(refNode.text);
        if (hadSuffix || hadInlineNR) {
          const beforeRef = formatNodeLine(refNode);
          refNode.quoteSuffix = undefined;
          refNode.text = refNode.text.replace(/\s*\(NR\)\s*$/, '').trimEnd();
          refNode.hasNR = false;
          const afterRef = formatNodeLine(refNode);
          diffs.push({
            nodeId: refNode.id,
            nodeLabel: `${refNode.label || refNode.type} (fechamento de bloco movido)`,
            action: 'modified',
            beforeText: beforeRef,
            afterText: afterRef,
            wordDiff: computeWordDiff(beforeRef, afterRef),
          });

          const flatInserted = flattenAst(parsedNew);
          const lastInserted =
            [...flatInserted]
              .reverse()
              .find((n) => n.type !== 'bloco_alteracao' && n.text.trim().length > 0) ??
            flatInserted[flatInserted.length - 1];

          if (lastInserted) {
            lastInserted.quoteSuffix = undefined;
            lastInserted.text = lastInserted.text
              .replace(/\s*["”']?\s*\(NR\)\s*["”']?$/g, '')
              .replace(/\s*["”']$/, '')
              .trimEnd();

            if (hadInlineNR) {
              lastInserted.text = `${lastInserted.text} (NR)`;
              lastInserted.quoteSuffix = hadSuffix ?? '”';
              lastInserted.hasNR = true;
            } else if (hadSuffix) {
              lastInserted.quoteSuffix = hadSuffix;
              lastInserted.hasNR = /\(NR\)/.test(hadSuffix);
            }

            autoNotes.push(
              `Fechamento do bloco alterador (aspas e "(NR)") transferido de ${refNode.label || refNode.type} para o novo dispositivo final (${lastInserted.label || lastInserted.type}).`
            );
          }
        } else {
          for (const n of flattenAst(parsedNew)) {
            n.quoteSuffix = undefined;
            n.text = n.text
              .replace(/\s*["”']?\s*\(NR\)\s*["”']?$/g, '')
              .replace(/\s*["”']$/, '')
              .trimEnd();
            n.hasNR = false;
          }
        }
      } else if (refNode.inAmendmentBlock) {
        // Se inserido em posição intermediária do bloco alterador, garante que não feche aspas antes do último dispositivo
        for (const n of flattenAst(parsedNew)) {
          n.quoteSuffix = undefined;
          n.text = n.text
            .replace(/\s*["”']?\s*\(NR\)\s*["”']?$/g, '')
            .replace(/\s*["”']$/, '')
            .trimEnd();
          n.hasNR = false;
        }
      }

      loc.list.splice(insertIdx, 0, ...parsedNew);
      for (const inserted of flattenAst(parsedNew)) {
        insertedNodeIds.add(inserted.id);
      }

      const afterFormatted = serializeAst(parsedNew);
      const firstNew = parsedNew[0];
      diffs.push({
        nodeId: firstNew.id,
        nodeLabel: firstNew.label || firstNew.type,
        action: 'added',
        beforeText: '',
        afterText: afterFormatted,
        wordDiff: computeWordDiff('', afterFormatted),
      });
    } else if (op.type === 'insert_first_child') {
      if (!op.targetNodeId) {
        return { ok: false, error: `Operação ${op.id} sem dispositivo-pai para inserção.` };
      }
      const parent = findNodeByIdOrKey(astAfter, op.targetNodeId);
      if (!parent) {
        return { ok: false, error: `Dispositivo-pai "${op.targetNodeId}" não encontrado.` };
      }
      const candidateText = (op.newText ?? '').trim();
      let verbatimRaw = resolveVerbatimText(amendment.rawText, candidateText);

      if (!parent.inAmendmentBlock) {
        const stripped = stripOmissionMarkersForOwnNorm(verbatimRaw);
        verbatimRaw = stripped.cleanedText;
        if (stripped.removedOmissionLines > 0) {
          autoNotes.push(
            `Marcador de manutenção (".....") omitido na inserção em ${parent.label || parent.type}.`
          );
        }
      }

      let rawInserted = verbatimRaw;
      if (op.newLabel && op.newLabel.trim()) {
        const trimmedLabel = op.newLabel.trim();
        const baseLabel = trimmedLabel.replace(/\.$/, '');
        const escapedLabel = baseLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (!new RegExp(`^["“']?\\s*${escapedLabel}\\.?(?:\\s|$)`, 'i').test(rawInserted)) {
          rawInserted = `${trimmedLabel} ${rawInserted}`.trim();
        }
      }
      rawInserted = splitInlineDevices(rawInserted);

      const parsedNew = parseLegislativeText(rawInserted, amendment.id, turnNumber, {
        assumeNormativeContext: isNormativeNodeType(parent.type),
      });
      if (parsedNew.length === 0) {
        return { ok: false, error: `Texto a inserir na operação ${op.id} está vazio.` };
      }

      for (const newNode of parsedNew) {
        if (op.newNodeType && parsedNew.length === 1) {
          newNode.type = op.newNodeType;
        }
        if (parent.inAmendmentBlock) {
          markInAmendmentBlock(newNode);
        }
        if (parent.normalizedKey) {
          reassignSubtreeKeys(newNode, parent.normalizedKey, false);
        }
      }
      if (op.newLexmlId && parsedNew.length > 0 && !parsedNew[0].lexmlId) {
        parsedNew[0].lexmlId = op.newLexmlId;
      }

      // Parágrafos adicionados a um artigo com incisos ficam após os incisos do caput
      let insertIdx = 0;
      if (parsedNew[0]?.type === 'paragrafo' && parent.type === 'artigo') {
        let lastIncisoIdx = -1;
        for (let idx = 0; idx < parent.children.length; idx++) {
          if (parent.children[idx].type === 'inciso') {
            lastIncisoIdx = idx;
          }
        }
        if (lastIncisoIdx >= 0) {
          insertIdx = lastIncisoIdx + 1;
        }
      }

      if (parent.inAmendmentBlock) {
        const hadParentClosure =
          parent.children.length === 0 &&
          Boolean(parent.quoteSuffix || /\s*\(NR\)\s*$/.test(parent.text));
        if (hadParentClosure) {
          const hadSuffix = parent.quoteSuffix;
          const hadInlineNR = /\s*\(NR\)\s*$/.test(parent.text);
          const beforeParent = formatNodeLine(parent);
          parent.quoteSuffix = undefined;
          parent.text = parent.text.replace(/\s*\(NR\)\s*$/, '').trimEnd();
          parent.hasNR = false;
          const afterParent = formatNodeLine(parent);
          diffs.push({
            nodeId: parent.id,
            nodeLabel: `${parent.label || parent.type} (fechamento de bloco movido)`,
            action: 'modified',
            beforeText: beforeParent,
            afterText: afterParent,
            wordDiff: computeWordDiff(beforeParent, afterParent),
          });

          const flatInserted = flattenAst(parsedNew);
          const lastInserted =
            [...flatInserted]
              .reverse()
              .find((n) => n.type !== 'bloco_alteracao' && n.text.trim().length > 0) ??
            flatInserted[flatInserted.length - 1];

          if (lastInserted) {
            lastInserted.quoteSuffix = undefined;
            lastInserted.text = lastInserted.text
              .replace(/\s*["”']?\s*\(NR\)\s*["”']?$/g, '')
              .replace(/\s*["”']$/, '')
              .trimEnd();
            if (hadInlineNR) {
              lastInserted.text = `${lastInserted.text} (NR)`;
              lastInserted.quoteSuffix = hadSuffix ?? '”';
              lastInserted.hasNR = true;
            } else if (hadSuffix) {
              lastInserted.quoteSuffix = hadSuffix;
              lastInserted.hasNR = /\(NR\)/.test(hadSuffix);
            }
            autoNotes.push(
              `Fechamento do bloco alterador (aspas e "(NR)") transferido de ${parent.label || parent.type} para o novo dispositivo final (${lastInserted.label || lastInserted.type}).`
            );
          }
        } else {
          for (const n of flattenAst(parsedNew)) {
            n.quoteSuffix = undefined;
            n.text = n.text
              .replace(/\s*["”']?\s*\(NR\)\s*["”']?$/g, '')
              .replace(/\s*["”']$/, '')
              .trimEnd();
            n.hasNR = false;
          }
        }
      }

      parent.children.splice(insertIdx, 0, ...parsedNew);
      for (const inserted of flattenAst(parsedNew)) {
        insertedNodeIds.add(inserted.id);
      }

      const afterFormatted = serializeAst(parsedNew);
      const firstNew = parsedNew[0];
      diffs.push({
        nodeId: firstNew.id,
        nodeLabel: firstNew.label || firstNew.type,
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
      for (const removed of flattenAst([target])) {
        deletedNodeIds.add(removed.id);
      }
      const refs = findAffectedReferences(astAfter, target);
      affectedReferences.push(...refs);

      const beforeFormatted = serializeAst([target]);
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

      const renumRefs = findReferencesAffectedByRenumbering(
        astAfter,
        renum.changes,
        insertedNodeIds
      );
      affectedReferences.push(...renumRefs);
    } else if (op.type === 'adjust_reference') {
      if (!op.targetNodeId || !op.targetSubstring || !op.replacementSubstring) {
        return { ok: false, error: `Operação ${op.id} de ajuste de remissão incompleta.` };
      }
      const target = findNodeByIdOrKey(astAfter, op.targetNodeId);
      if (!target) {
        return { ok: false, error: `Dispositivo-alvo "${op.targetNodeId}" não encontrado.` };
      }
      if (target.inAmendmentBlock) {
        return {
          ok: false,
          error:
            'LC 95/1998, art. 12: ajuste assistido de remissão não é permitido em bloco alterador de lei vigente.',
        };
      }
      const matchSpan = findVerbatimSpan(target.text, op.targetSubstring);
      if (!matchSpan) {
        return {
          ok: false,
          error: `Remissão "${op.targetSubstring}" não localizada em ${target.label || target.type}.`,
        };
      }

      const beforeFormatted = formatNodeLine(target);
      const beforePart = target.text.slice(0, matchSpan.startOffset);
      const afterPart = target.text.slice(matchSpan.endOffset);
      target.text = `${beforePart}${op.replacementSubstring}${afterPart}`;

      const afterFormatted = formatNodeLine(target);
      referenceAdjustments.push({
        turnNumber,
        sourceNodeId: target.id,
        sourceLabel: target.label || target.type,
        fromText: op.targetSubstring,
        toText: op.replacementSubstring,
        reason:
          op.reason ??
          `Ajuste de remissão em técnica legislativa aprovado pelo operador (${op.targetSubstring} → ${op.replacementSubstring}).`,
        approvedByOperator: true,
      });

      diffs.push({
        nodeId: target.id,
        nodeLabel: `${target.label || target.type} (ajuste de remissão)`,
        action: 'modified',
        beforeText: beforeFormatted,
        afterText: afterFormatted,
        wordDiff: computeWordDiff(beforeFormatted, afterFormatted),
      });
    }
  }

  const finalAffectedReferences = affectedReferences.filter(
    (ref) => !deletedNodeIds.has(ref.sourceNodeId)
  );

  const hashBefore = await sha256Hex(serializeAst(astBefore));
  const hashAfter = await sha256Hex(serializeAst(astAfter));
  const combinedNote = [note, ...autoNotes].filter(Boolean).join(' ') || undefined;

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
      affectedReferences: finalAffectedReferences,
      referenceAdjustments,
      timestamp: new Date().toISOString(),
      note: combinedNote,
    },
  };
}
