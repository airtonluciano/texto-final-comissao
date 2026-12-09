import { LegislativeNode, NodeType } from './types';

const HEADING_TYPES = new Set<NodeType>([
  'parte',
  'livro',
  'titulo',
  'capitulo',
  'secao',
  'subsecao',
]);

/**
 * Renderiza a linha literal de um único nó preservando exatamente o label, texto e aspas de bloco Art. 12.
 */
export function formatNodeLine(node: LegislativeNode): string {
  const prefix = node.quotePrefix ?? '';
  const suffix = node.quoteSuffix ?? '';

  if (
    node.type === 'epigrafe' ||
    node.type === 'ementa' ||
    node.type === 'preambulo' ||
    node.type === 'fecho' ||
    node.type === 'texto_livre' ||
    node.type === 'bloco_alteracao'
  ) {
    return `${prefix}${node.text}${suffix}`;
  }

  if (HEADING_TYPES.has(node.type)) {
    if (node.text) {
      return `${prefix}${node.label}\n${node.text}${suffix}`;
    }
    return `${prefix}${node.label}${suffix}`;
  }

  const content = node.label
    ? node.text
      ? `${node.label} ${node.text}`
      : node.label
    : node.text;

  return `${prefix}${content}${suffix}`;
}

/**
 * Serializa a AST completa em texto final legível, sem introduzir nenhuma palavra externa.
 */
export function serializeAst(nodes: LegislativeNode[]): string {
  const lines: string[] = [];

  const visit = (list: LegislativeNode[]) => {
    for (const node of list) {
      const formatted = formatNodeLine(node);
      if (
        lines.length > 0 &&
        (node.type === 'ementa' ||
          node.type === 'preambulo' ||
          node.type === 'fecho' ||
          HEADING_TYPES.has(node.type))
      ) {
        lines.push('');
      }
      lines.push(formatted);
      if (node.children.length > 0) {
        visit(node.children);
      }
    }
  };

  visit(nodes);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
