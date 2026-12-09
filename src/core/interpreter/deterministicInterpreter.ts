import { ASTOperation, LegislativeNode } from '../ast/types';
import { flattenAst } from '../ast/parser';
import { isValidRoman } from '../ast/roman';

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

/**
 * Resolve uma referência textual de dispositivo (ex.: "art. 3º", "§ 2º do art. 5º", "inciso II do art. 4º", "ementa")
 * para um nó existente na AST atual.
 */
export function resolveTargetNode(
  ast: LegislativeNode[],
  commandHeader: string
): LegislativeNode | null {
  const all = flattenAst(ast);
  const lower = commandHeader.toLowerCase();

  if (/\bementa\b/i.test(lower)) {
    return all.find((n) => n.type === 'ementa') ?? null;
  }
  if (/\bep[íi]grafe\b/i.test(lower)) {
    return all.find((n) => n.type === 'epigrafe') ?? null;
  }

  // Extrai componentes: artigo, parágrafo, inciso, alínea
  const artMatch = commandHeader.match(/art\.?\s*(\d+)(?:[º°o])?(?:-([A-Z]+))?/i);
  const parUnicoMatch = /par[áa]grafo\s+[úu]nico/i.test(commandHeader);
  const parMatch = commandHeader.match(/§\s*(\d+)(?:[º°o])?(?:-([A-Z]+))?/i);
  const incMatch = commandHeader.match(/inciso\s+([IVXLCDM]+(?:-[A-Z]+)?)/i);
  const aliMatch = commandHeader.match(/al[íi]nea\s+["“']?([a-z])["”']?/i);

  const keyParts: string[] = [];
  if (artMatch) {
    keyParts.push(`art.${parseInt(artMatch[1], 10)}${artMatch[2] ? `-${artMatch[2].toUpperCase()}` : ''}`);
  }
  if (parUnicoMatch) {
    keyParts.push('par.unico');
  } else if (parMatch) {
    keyParts.push(`par.${parseInt(parMatch[1], 10)}${parMatch[2] ? `-${parMatch[2].toUpperCase()}` : ''}`);
  }
  if (incMatch && isValidRoman(incMatch[1].split('-')[0])) {
    keyParts.push(`inc.${incMatch[1].toUpperCase()}`);
  }
  if (aliMatch) {
    keyParts.push(`ali.${aliMatch[1].toLowerCase()}`);
  }

  if (keyParts.length === 0) return null;

  const exactKey = keyParts.join('.');
  const exact = all.find((n) => n.normalizedKey === exactKey);
  if (exact) return exact;

  // Tenta também em blocos alteradores (que possuem prefixo art.X.alt.<key>)
  const inAlt = all.find((n) => n.normalizedKey.endsWith(`.alt.${exactKey}`));
  if (inAlt) return inAlt;

  return null;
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

/**
 * Interpretador 100% determinístico e offline de comandos legislativos canônicos.
 */
export function interpretAmendmentDeterministic(
  amendmentRawText: string,
  currentAst: LegislativeNode[]
): InterpretationResult {
  const trimmed = amendmentRawText.trim();

  // 1. Substituição de expressão: Substitua-se a expressão "X" por "Y" no art. Z
  const subExprMatch = trimmed.match(
    /substitua-se\s+(?:a\s+express[ãa]o|o\s+termo|a\s+palavra)\s+["“']([^"”']+)["”']\s+por\s+["“']([^"”']+)["”']\s+(.+)/i
  );
  if (subExprMatch) {
    const target = resolveTargetNode(currentAst, subExprMatch[3]);
    if (target) {
      return {
        operations: [
          {
            id: nextOpId(),
            type: 'replace_substring',
            targetNodeId: target.id,
            targetDescription: target.label || target.type,
            targetSubstring: subExprMatch[1],
            replacementSubstring: subExprMatch[2],
            proposedBy: 'deterministic',
            confidence: 0.95,
            reason: `Substituição literal de expressão em ${target.label || target.type}.`,
          },
        ],
        confidence: 0.95,
        explanation: `Comando de substituição de expressão identificado em ${target.label || target.type}.`,
        requiresManualReview: false,
      };
    }
  }

  // 2. Supressão de expressão: Suprima-se a expressão "X" do art. Z
  const delExprMatch = trimmed.match(
    /suprima-se\s+(?:a\s+express[ãa]o|o\s+termo|a\s+palavra)\s+["“']([^"”']+)["”']\s+(.+)/i
  );
  if (delExprMatch) {
    const target = resolveTargetNode(currentAst, delExprMatch[2]);
    if (target) {
      return {
        operations: [
          {
            id: nextOpId(),
            type: 'replace_substring',
            targetNodeId: target.id,
            targetDescription: target.label || target.type,
            targetSubstring: delExprMatch[1],
            replacementSubstring: '',
            proposedBy: 'deterministic',
            confidence: 0.95,
            reason: `Supressão literal de expressão em ${target.label || target.type}.`,
          },
        ],
        confidence: 0.95,
        explanation: `Comando de supressão de expressão identificado em ${target.label || target.type}.`,
        requiresManualReview: false,
      };
    }
  }

  // 3. Supressão de dispositivo inteiro: Suprima-se o art. X / § Y / inciso Z
  if (/^suprima-se\b/i.test(trimmed) && !trimmed.includes(':')) {
    const target = resolveTargetNode(currentAst, trimmed);
    if (target) {
      return {
        operations: [
          {
            id: nextOpId(),
            type: 'delete_node',
            targetNodeId: target.id,
            targetDescription: target.label || target.type,
            proposedBy: 'deterministic',
            confidence: 0.92,
            reason: `Supressão integral de ${target.label || target.type}.`,
          },
        ],
        confidence: 0.92,
        explanation: `Comando supressivo identificado para ${target.label || target.type}.`,
        requiresManualReview: false,
      };
    }
  }

  // 4. Acréscimo de dispositivo: Acrescente-se ... após o art. X / ao art. X: <texto>
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0) {
    const header = trimmed.slice(0, colonIdx);
    const body = extractProposedBody(trimmed, colonIdx);

    if (/^(?:acrescente-se|inclua-se|adicione-se)\b/i.test(header) && body) {
      const target = resolveTargetNode(currentAst, header);
      if (target) {
        return {
          operations: [
            {
              id: nextOpId(),
              type: 'insert_after',
              targetNodeId: target.id,
              targetDescription: `Após ${target.label || target.type}`,
              newText: body,
              proposedBy: 'deterministic',
              confidence: 0.85,
              reason: `Acréscimo de dispositivo após ${target.label || target.type}.`,
            },
          ],
          confidence: 0.85,
          explanation: `Comando aditivo identificado (inserir após ${target.label || target.type}).`,
          requiresManualReview: false,
        };
      }
    }

    // 5. Nova redação / alteração: Dê-se ao art. X a seguinte redação: <texto>
    if (
      /^(?:d[êe]-se|altere-se|modifique-se|passa\s+a\s+vigorar|d[áa]\s+nova\s+reda[çc][ãa]o)/i.test(
        header
      ) &&
      body
    ) {
      const target = resolveTargetNode(currentAst, header);
      if (target) {
        return {
          operations: [
            {
              id: nextOpId(),
              type: 'replace_node',
              targetNodeId: target.id,
              targetDescription: target.label || target.type,
              newText: body,
              proposedBy: 'deterministic',
              confidence: 0.9,
              reason: `Nova redação literal para ${target.label || target.type}.`,
            },
          ],
          confidence: 0.9,
          explanation: `Comando modificativo identificado para ${target.label || target.type}.`,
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
