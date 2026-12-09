import {
  AmendmentInput,
  ASTOperation,
  LegislativeNode,
  StructuredDeviceInstruction,
} from '../ast/types';
import { findNodeByIdOrKey, flattenAst } from '../ast/parser';
import { lexmlIdToNormalizedKey } from '../../io/lexmlImport';
import { InterpretationResult } from './deterministicInterpreter';

let structOpSeq = 0;
function nextStructOpId(): string {
  structOpSeq += 1;
  return `op_lexml_${structOpSeq}`;
}

interface ResolvedTarget {
  targetNodeId: string;
  description: string;
  inAmendmentBlock: boolean;
  isPending: boolean;
}

function findParentListAndNode(
  nodes: LegislativeNode[],
  targetId: string
): LegislativeNode[] | null {
  for (const n of nodes) {
    if (n.id === targetId) return nodes;
    const found = findParentListAndNode(n.children, targetId);
    if (found) return found;
  }
  return null;
}

function resolveLexmlReference(
  lexmlId: string,
  currentAst: LegislativeNode[],
  pendingAdded: Map<string, string>
): ResolvedTarget | null {
  const pendingDesc = pendingAdded.get(lexmlId);
  if (pendingDesc !== undefined) {
    return {
      targetNodeId: lexmlId,
      description: pendingDesc || lexmlId,
      inAmendmentBlock: false,
      isPending: true,
    };
  }

  const all = flattenAst(currentAst);
  const direct = findNodeByIdOrKey(currentAst, lexmlId);
  if (direct) {
    return {
      targetNodeId: direct.id,
      description: direct.label || direct.type,
      inAmendmentBlock: direct.inAmendmentBlock,
      isPending: false,
    };
  }

  const normalizedKey = lexmlIdToNormalizedKey(lexmlId);
  const byKey =
    all.find((n) => n.normalizedKey === normalizedKey) ??
    all.find((n) => n.normalizedKey.endsWith(`.alt.${normalizedKey}`));

  if (byKey) {
    return {
      targetNodeId: byKey.id,
      description: byKey.label || byKey.type,
      inAmendmentBlock: byKey.inAmendmentBlock,
      isPending: false,
    };
  }

  return null;
}

function mapLexmlTypeToNodeType(lexmlType?: string): LegislativeNode['type'] | undefined {
  if (!lexmlType) return undefined;
  const key = lexmlType.toLowerCase();
  const map: Record<string, LegislativeNode['type']> = {
    artigo: 'artigo',
    paragrafo: 'paragrafo',
    inciso: 'inciso',
    alinea: 'alinea',
    item: 'item',
    parte: 'parte',
    livro: 'livro',
    titulo: 'titulo',
    capitulo: 'capitulo',
    secao: 'secao',
    subsecao: 'subsecao',
  };
  return map[key];
}

function describeInstructionAction(instr: StructuredDeviceInstruction): string {
  const label = instr.label || instr.targetLexmlId || instr.newLexmlId || instr.lexmlType || 'dispositivo';
  if (instr.kind === 'modify') return `alteração de ${label}`;
  if (instr.kind === 'add') return `acréscimo de ${label}`;
  return `supressão de ${label}`;
}

/**
 * Traduz emendas estruturadas do Editor de Emendas ETA (`<ModoEdicao>emenda</ModoEdicao>`
 * ou `<SubstituicaoTermo>`) diretamente em operações determinísticas da AST,
 * utilizando IDs canônicos LexML (ex.: `art2_cpt_inc7`) e preservando 100% da Trava Verbatim.
 *
 * Retorna `null` para emendas em modo texto livre (`emendaTextoLivre`) sem `<Dispositivos>`,
 * permitindo que sigam para o interpretador textual determinístico.
 */
export function interpretStructuredEtaAmendment(
  amendment: AmendmentInput,
  currentAst: LegislativeNode[]
): InterpretationResult | null {
  const structured = amendment.structured;
  if (!structured) return null;

  // Modo substituição global de termo (<SubstituicaoTermo>)
  if (structured.termReplacement && structured.instructions.length === 0) {
    const { fromTerm, toTerm } = structured.termReplacement;
    const flat = flattenAst(currentAst);
    const matchingNodes = flat.filter(
      (n) => !n.inAmendmentBlock && n.text.includes(fromTerm)
    );
    if (matchingNodes.length === 0) {
      return {
        operations: [],
        confidence: 0,
        explanation: `Termo "${fromTerm}" da emenda estruturada não encontrado no texto atual.`,
        requiresManualReview: true,
      };
    }
    return {
      operations: matchingNodes.map((n) => ({
        id: nextStructOpId(),
        type: 'replace_substring',
        targetNodeId: n.id,
        targetDescription: n.label || n.type,
        targetSubstring: fromTerm,
        replacementSubstring: toTerm,
        proposedBy: 'lexml_structured',
        confidence: 0.99,
        reason: `Substituição estruturada de termo ("${fromTerm}" → "${toTerm}").`,
      })),
      confidence: 0.99,
      explanation: `Emenda estruturada de substituição de termo ("${fromTerm}" → "${toTerm}") em ${matchingNodes.length} dispositivo(s).`,
      requiresManualReview: false,
    };
  }

  // Modo texto livre sem dispositivos estruturados -> delega ao interpretador textual determinístico
  if (structured.instructions.length === 0) {
    return null;
  }

  const operations: ASTOperation[] = [];
  const pendingAdded = new Map<string, string>();
  const deletedTargets: LegislativeNode[] = [];
  const summaryParts: string[] = [];

  for (const instr of structured.instructions) {
    if (instr.kind === 'modify') {
      if (!instr.targetLexmlId) {
        return {
          operations: [],
          confidence: 0,
          explanation: `Instrução de modificação sem ID LexML (${instr.label || 'sem rótulo'}).`,
          requiresManualReview: true,
        };
      }
      const target = resolveLexmlReference(instr.targetLexmlId, currentAst, pendingAdded);
      if (!target) {
        return {
          operations: [],
          confidence: 0,
          explanation: `Dispositivo-alvo LexML "${instr.targetLexmlId}" (${instr.label || instr.lexmlType || 'dispositivo'}) não encontrado na proposição atual.`,
          requiresManualReview: true,
        };
      }
      operations.push({
        id: nextStructOpId(),
        type: 'replace_node',
        targetNodeId: target.targetNodeId,
        targetDescription: target.description,
        newText: instr.text,
        proposedBy: 'lexml_structured',
        confidence: 1.0,
        reason: `Modificação estruturada LexML de ${target.description} (${instr.targetLexmlId}).`,
      });
      summaryParts.push(describeInstructionAction(instr));
    } else if (instr.kind === 'add') {
      let opType: ASTOperation['type'] = 'insert_after';
      let anchorLexmlId = instr.afterSiblingLexmlId;

      if (instr.afterSiblingLexmlId) {
        opType = 'insert_after';
        anchorLexmlId = instr.afterSiblingLexmlId;
      } else if (instr.beforeSiblingLexmlId) {
        opType = 'insert_before';
        anchorLexmlId = instr.beforeSiblingLexmlId;
      } else if (instr.parentLexmlId) {
        opType = 'insert_first_child';
        anchorLexmlId = instr.parentLexmlId;
      }

      if (!anchorLexmlId) {
        return {
          operations: [],
          confidence: 0,
          explanation: `Instrução aditiva LexML para "${instr.label || instr.newLexmlId || 'novo dispositivo'}" sem âncora de posição.`,
          requiresManualReview: true,
        };
      }

      const anchor = resolveLexmlReference(anchorLexmlId, currentAst, pendingAdded);
      if (!anchor) {
        return {
          operations: [],
          confidence: 0,
          explanation: `Âncora LexML "${anchorLexmlId}" não encontrada na proposição atual para inserir ${instr.label || 'novo dispositivo'}.`,
          requiresManualReview: true,
        };
      }

      const posDesc =
        opType === 'insert_first_child'
          ? `Dentro de ${anchor.description} (${instr.label || instr.newLexmlId || 'novo'})`
          : `${opType === 'insert_before' ? 'Antes de' : 'Após'} ${anchor.description} (${instr.label || instr.newLexmlId || 'novo'})`;

      operations.push({
        id: nextStructOpId(),
        type: opType,
        targetNodeId: anchor.targetNodeId,
        targetDescription: posDesc,
        newNodeType: mapLexmlTypeToNodeType(instr.lexmlType),
        newLabel: instr.label || undefined,
        newText: instr.text,
        newLexmlId: instr.newLexmlId,
        proposedBy: 'lexml_structured',
        confidence: 1.0,
        reason: `Acréscimo estruturado LexML (${instr.newLexmlId ?? instr.label}).`,
      });

      if (instr.newLexmlId) {
        pendingAdded.set(instr.newLexmlId, instr.label || instr.newLexmlId);
      }
      summaryParts.push(describeInstructionAction(instr));
    } else if (instr.kind === 'delete') {
      if (!instr.targetLexmlId) {
        return {
          operations: [],
          confidence: 0,
          explanation: `Instrução de supressão sem ID LexML (${instr.label || 'sem rótulo'}).`,
          requiresManualReview: true,
        };
      }
      const target = resolveLexmlReference(instr.targetLexmlId, currentAst, pendingAdded);
      if (!target) {
        return {
          operations: [],
          confidence: 0,
          explanation: `Dispositivo LexML "${instr.targetLexmlId}" (${instr.label || 'dispositivo'}) não localizado para supressão.`,
          requiresManualReview: true,
        };
      }

      const resolvedNode = findNodeByIdOrKey(currentAst, target.targetNodeId);
      if (resolvedNode) deletedTargets.push(resolvedNode);

      operations.push({
        id: nextStructOpId(),
        type: 'delete_node',
        targetNodeId: target.targetNodeId,
        targetDescription: target.description,
        proposedBy: 'lexml_structured',
        confidence: 1.0,
        reason: `Supressão estruturada LexML de ${target.description} (${instr.targetLexmlId}).`,
      });
      summaryParts.push(describeInstructionAction(instr));
    }
  }

  // Se houve supressão com cláusula explícita "renumerando-se" no cabeçalho ETA
  if (
    deletedTargets.length > 0 &&
    structured.commandSummary &&
    /\b(?:renumerando-se|reordenando-se)\b/i.test(structured.commandSummary)
  ) {
    const deletedIds = new Set(deletedTargets.map((n) => n.id));
    const renumLists = new Map<LegislativeNode[], LegislativeNode['type']>();
    for (const del of deletedTargets) {
      if (del.inAmendmentBlock) continue;
      const plist = findParentListAndNode(currentAst, del.id);
      if (plist) renumLists.set(plist, del.type);
    }
    for (const [plist, nType] of renumLists.entries()) {
      const survivor = plist.find(
        (n) => !deletedIds.has(n.id) && !n.inAmendmentBlock && n.type === nType
      );
      if (survivor) {
        operations.push({
          id: nextStructOpId(),
          type: 'renumber_siblings',
          targetNodeId: survivor.id,
          targetDescription: `Renumeração sequencial dos dispositivos remanescentes (${survivor.label || survivor.type})`,
          proposedBy: 'lexml_structured',
          confidence: 0.95,
          reason: 'Renumeração indicada no comando da emenda estruturada.',
        });
      }
    }
  }

  return {
    operations,
    confidence: 1.0,
    explanation: `Emenda estruturada LexML mapeada diretamente por ID canônico (${summaryParts.join('; ')}).`,
    requiresManualReview: false,
  };
}
