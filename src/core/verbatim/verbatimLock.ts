import {
  ASTOperation,
  LegislativeNode,
  VerbatimCheckResult,
  VerbatimViolation,
} from '../ast/types';
import { findNodeByIdOrKey } from '../ast/parser';

/**
 * Normaliza APENAS whitespace de layout (colapso de espaços/tabs/quebras de linha).
 * NUNCA altera letras, acentos, capitalização, pontuação ou símbolos.
 */
export function normalizeLayoutOnly(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Procura `candidate` como substring LITERAL estrita dentro de `source`
 * (tolerando exclusivamente diferenças de espaços/quebras de linha).
 * Retorna offsets aproximados no texto-fonte original se encontrado, ou null se violar.
 */
export function findVerbatimSpan(
  source: string,
  candidate: string
): { startOffset: number; endOffset: number; matchedText: string } | null {
  const normCandidate = normalizeLayoutOnly(candidate);
  if (!normCandidate) {
    return { startOffset: 0, endOffset: 0, matchedText: '' };
  }

  // Constrói mapa índice-normalizado -> índice-original no source
  const normChars: string[] = [];
  const origIndices: number[] = [];
  let inWhitespace = false;

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      if (normChars.length > 0 && !inWhitespace) {
        normChars.push(' ');
        origIndices.push(i);
        inWhitespace = true;
      }
    } else {
      normChars.push(ch);
      origIndices.push(i);
      inWhitespace = false;
    }
  }
  if (normChars.length > 0 && normChars[normChars.length - 1] === ' ') {
    normChars.pop();
    origIndices.pop();
  }

  const normSource = normChars.join('');
  const idx = normSource.indexOf(normCandidate);
  if (idx === -1) return null;

  const startOffset = origIndices[idx];
  const endNormIdx = idx + normCandidate.length - 1;
  const endOffset = origIndices[endNormIdx] + 1;

  return {
    startOffset,
    endOffset,
    matchedText: source.slice(startOffset, endOffset),
  };
}

/**
 * Executa a Trava Verbatim sobre todas as operações propostas em um turno.
 * Rejeita qualquer tentativa de introduzir palavra ou pontuação ausente na emenda do turno.
 */
export function verifyOperationsVerbatim(
  operations: ASTOperation[],
  amendmentRawText: string,
  currentAst: LegislativeNode[]
): VerbatimCheckResult {
  const violations: VerbatimViolation[] = [];
  const verifiedSpans: VerbatimCheckResult['verifiedSpans'] = [];

  for (const op of operations) {
    if (op.type === 'delete_node' || op.type === 'mark_prejudicada' || op.type === 'renumber_siblings') {
      continue;
    }

    if (
      op.type === 'replace_node' ||
      op.type === 'insert_after' ||
      op.type === 'insert_before' ||
      op.type === 'insert_first_child'
    ) {
      if (op.newText && op.newText.trim().length > 0) {
        const span = findVerbatimSpan(amendmentRawText, op.newText);
        if (!span) {
          violations.push({
            operationId: op.id,
            field: 'newText',
            offendingText: op.newText,
            message:
              'TRAVA VERBATIM: o texto proposto não existe literalmente na emenda fornecida para este turno.',
          });
        } else {
          verifiedSpans.push({ operationId: op.id, ...span });
        }
      }

      if (
        (op.type === 'insert_after' ||
          op.type === 'insert_before' ||
          op.type === 'insert_first_child') &&
        op.newLabel &&
        op.newLabel.trim().length > 0
      ) {
        const labelSpan = findVerbatimSpan(amendmentRawText, op.newLabel);
        if (!labelSpan) {
          violations.push({
            operationId: op.id,
            field: 'newLabel',
            offendingText: op.newLabel,
            message:
              'TRAVA VERBATIM: o rótulo/marcador do novo dispositivo não consta literalmente na emenda fornecida.',
          });
        }
      }
    }

    if (op.type === 'replace_substring') {
      // 1. Valida que o trecho-alvo existe exatamente no nó atual
      if (!op.targetNodeId || !op.targetSubstring) {
        violations.push({
          operationId: op.id,
          field: 'targetSubstring',
          offendingText: op.targetSubstring ?? '',
          message: 'Operação de substituição parcial exige nó-alvo e trecho original.',
        });
      } else {
        const targetNode = findNodeByIdOrKey(currentAst, op.targetNodeId);
        if (!targetNode) {
          violations.push({
            operationId: op.id,
            field: 'targetSubstring',
            offendingText: op.targetSubstring,
            message: `Dispositivo-alvo "${op.targetNodeId}" não encontrado na AST atual.`,
          });
        } else {
          const targetInNode = findVerbatimSpan(targetNode.text, op.targetSubstring);
          if (!targetInNode) {
            violations.push({
              operationId: op.id,
              field: 'targetSubstring',
              offendingText: op.targetSubstring,
              message: `O trecho "${op.targetSubstring}" não existe literalmente no dispositivo-alvo (${targetNode.label || targetNode.type}).`,
            });
          }
        }
      }

      // 2. Valida que o trecho substituto (se não vazio) existe literalmente na emenda
      if (op.replacementSubstring && op.replacementSubstring.trim().length > 0) {
        const repSpan = findVerbatimSpan(amendmentRawText, op.replacementSubstring);
        if (!repSpan) {
          violations.push({
            operationId: op.id,
            field: 'replacementSubstring',
            offendingText: op.replacementSubstring,
            message:
              'TRAVA VERBATIM: o trecho substituto não existe literalmente na emenda fornecida.',
          });
        } else {
          verifiedSpans.push({ operationId: op.id, ...repSpan });
        }
      }
    }

    if (op.type === 'adjust_reference') {
      const VALID_REF_REGEX =
        /^(?:art(?:igo)?\.?\s*\d+[º°o]?(?:-[A-Z]+)?|§\s*\d+[º°o]?(?:-[A-Z]+)?|par[áa]grafo\s+[úu]nico|inciso\s+[IVXLCDM]+(?:-[A-Z]+)?|al[íi]nea\s+["“']?[a-z](?:-[A-Z]+)?["”']?|item\s+\d+(?:\.\d+)*)$/i;

      if (!op.approvedReferenceAdjustment) {
        violations.push({
          operationId: op.id,
          field: 'replacementSubstring',
          offendingText: op.replacementSubstring ?? '',
          message:
            'Ajuste de remissão exige aprovação individual explícita do operador em técnica legislativa.',
        });
      }

      if (!op.targetNodeId || !op.targetSubstring || !op.replacementSubstring) {
        violations.push({
          operationId: op.id,
          field: 'targetSubstring',
          offendingText: op.targetSubstring ?? '',
          message: 'Ajuste de remissão exige nó-alvo, remissão original e nova remissão.',
        });
      } else {
        const targetNode = findNodeByIdOrKey(currentAst, op.targetNodeId);
        if (!targetNode) {
          violations.push({
            operationId: op.id,
            field: 'targetSubstring',
            offendingText: op.targetSubstring,
            message: `Dispositivo-alvo "${op.targetNodeId}" não encontrado na AST atual.`,
          });
        } else if (targetNode.inAmendmentBlock) {
          violations.push({
            operationId: op.id,
            field: 'targetSubstring',
            offendingText: op.targetSubstring,
            message:
              'LC 95/1998, art. 12: ajustes automáticos/assistidos de remissão não são permitidos em blocos alteradores de lei vigente.',
          });
        } else if (!findVerbatimSpan(targetNode.text, op.targetSubstring)) {
          violations.push({
            operationId: op.id,
            field: 'targetSubstring',
            offendingText: op.targetSubstring,
            message: `A remissão "${op.targetSubstring}" não foi localizada literalmente em ${targetNode.label || targetNode.type}.`,
          });
        }

        if (!VALID_REF_REGEX.test(op.targetSubstring.trim())) {
          violations.push({
            operationId: op.id,
            field: 'targetSubstring',
            offendingText: op.targetSubstring,
            message: `Trecho "${op.targetSubstring}" não é um identificador válido de remissão legislativa.`,
          });
        }
        if (!VALID_REF_REGEX.test(op.replacementSubstring.trim())) {
          violations.push({
            operationId: op.id,
            field: 'replacementSubstring',
            offendingText: op.replacementSubstring,
            message:
              'TRAVA VERBATIM: ajuste de remissão só pode substituir identificadores numéricos/legais de dispositivos (nunca palavras arbitrárias).',
          });
        }
      }
    }
  }

  return {
    valid: violations.length === 0,
    violations,
    verifiedSpans,
  };
}
