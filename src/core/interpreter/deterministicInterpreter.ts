import { ASTOperation, LegislativeNode } from '../ast/types';
import { flattenAst } from '../ast/parser';
import { isValidRoman } from '../ast/roman';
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

const AMENDMENT_HEADER_LINE_REGEX =
  /^(?:SUB)?EMENDA(?:\s+(?:ADITIVA|MODIFICATIVA|SUPRESSIVA|SUBSTITUTIVA|AGLUTINATIVA|DE\s+REDA[ÇC][ÃA]O|DE\s+PLEN[ÁA]RIO))?(?:\s+N[º°o\.]?\s*[\d\w\/-]*)?(?:\s*[-–—]\s*[A-ZÁÉÍÓÚÂÊÔÃÕÇ0-9\/\s-]+)?$/i;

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

/**
 * Interpretador 100% determinístico e offline de comandos legislativos canônicos.
 */
export function interpretAmendmentDeterministic(
  amendmentRawText: string,
  currentAst: LegislativeNode[]
): InterpretationResult {
  const trimmed = stripAmendmentHeaderLines(amendmentRawText);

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

  // 4. Acréscimo ou Nova Redação com corpo após ":"
  const colonIdx = findCommandColonIndex(trimmed);
  if (colonIdx > 0) {
    const header = trimmed.slice(0, colonIdx);
    const body = extractProposedBody(trimmed, colonIdx);

    if (/^(?:acrescente-se|inclua-se|insira-se|adicione-se)\b/i.test(header) && body) {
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
      /^(?:d[êe]-se|altere-se|modifique-se|passa\s+a\s+vigorar|d[áa]\s+nova\s+reda[çc][ãa]o)/i.test(
        header
      ) &&
      body
    ) {
      const target = resolveTargetNode(currentAst, header);
      if (target) {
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
