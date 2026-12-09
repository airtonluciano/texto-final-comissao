import { LegislativeNode, NodeType } from './types';
import { isValidRoman, letterToIndex, romanToInt } from './roman';
import { isOmissionLine, splitInlineDevices } from './legislativeFormatting';

const EPIGRAFE_REGEX =
  /^(PROJETO DE LEI(?:\s+COMPLEMENTAR)?|PROPOSTA DE EMENDA [ÀA] CONSTITUI[ÇC][ÃA]O|MEDIDA PROVIS[ÓO]RIA|DECRETO(?:\s+LEGISLATIVO)?|RESOLU[ÇC][ÃA]O|LEI(?:\s+COMPLEMENTAR|\s+ORDIN[ÁA]RIA|\s+DELEGADA)?|EMENDA CONSTITUCIONAL)\s*(?:N[º°o\.]?\s*[\d\.\/-]+.*)?$/i;

const PREAMBULO_REGEX =
  /^(O\s+CONGRESSO\s+NACIONAL\s+decreta:|O\s+PRESIDENTE\s+DA\s+REP[ÚU]BLICA\b.*|A\s+ASSEMBLEIA\s+LEGISLATIVA\b.*|A\s+C[ÂA]MARA\s+(?:MUNICIPAL|DOS\s+DEPUTADOS)\b.*|O\s+SENADO\s+FEDERAL\b.*|O\s+GOVERNADOR\b.*|O\s+PREFEITO\b.*)/i;

const FECHO_REGEX =
  /^(Sala das Sess[õo]es|Bras[íi]lia,\s+\d+|Plen[áa]rio\b|Pal[áa]cio\b|Gabinete\b|[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç\s]+,\s+\d{1,2}\s+de\s+[a-zç]+\s+de\s+\d{4})/i;

const PARTE_REGEX = /^(PARTE\s+(?:GERAL|ESPECIAL|[IVXLCDM]+|PRIMEIRA|SEGUNDA|TERCEIRA|QUARTA|QUINTA|ÚNICA|[ÚU]NICA))(.*)$/i;
const LIVRO_REGEX = /^(LIVRO\s+[IVXLCDM]+(?:-[A-Z]+)?)(.*)$/i;
const TITULO_REGEX = /^(T[ÍI]TULO\s+[IVXLCDM]+(?:-[A-Z]+)?)(.*)$/i;
const CAPITULO_REGEX = /^(CAP[ÍI]TULO\s+[IVXLCDM]+(?:-[A-Z]+)?)(.*)$/i;
const SECAO_REGEX = /^(Se[çc][ãa]o\s+[IVXLCDM]+(?:-[A-Z]+)?)(.*)$/i;
const SUBSECAO_REGEX = /^(Subse[çc][ãa]o\s+[IVXLCDM]+(?:-[A-Z]+)?)(.*)$/i;

const ARTIGO_REGEX = /^(Art\.?\s*(\d+)(?:[º°o])?(?:-([A-Z]+))?\.?)\s*(.*)$/i;
const PARAGRAFO_UNICO_REGEX = /^(Par[áa]grafo\s+[úu]nico\.?)\s*(.*)$/i;
const PARAGRAFO_REGEX = /^(§\s*(\d+)(?:[º°o])?(?:-([A-Z]+))?\.?)\s*(.*)$/i;
const INCISO_REGEX = /^([IVXLCDM]+(?:-[A-Z]+)?)\s*([-–—\.\)])\s*(.*)$/;
const ALINEA_REGEX = /^([a-z](?:-[A-Z]+)?)\)\s*(.*)$/;
const ITEM_REGEX = /^(\d+(?:\.\d+)*)\.\s+(.*)$/;

const NR_REGEX = /\(NR\)\s*["”']?$/;
const REVOKED_REGEX = /\(revogad[oa]\)/i;
const VETOED_REGEX = /\(vetad[oa]\)/i;

let nodeCounter = 0;
function nextId(prefix: string): string {
  nodeCounter += 1;
  return `${prefix}_${nodeCounter}`;
}

export function resetParserIdCounter(): void {
  nodeCounter = 0;
}

interface ParsedLineInfo {
  type: NodeType;
  label: string;
  text: string;
  normalizedSegment: string;
  ordinalNumber?: number;
  alphaSuffix?: string;
  isUniqueParagraph?: boolean;
}

function classifyLine(
  cleanLine: string,
  hasSeenArticle: boolean,
  hasEpigrafe: boolean,
  hasEmenta: boolean,
  hasPreambulo: boolean,
  inAmendmentBlock: boolean
): ParsedLineInfo {
  // 1. Artigo
  const artMatch = cleanLine.match(ARTIGO_REGEX);
  if (artMatch) {
    const num = parseInt(artMatch[2], 10);
    const alpha = artMatch[3]?.toUpperCase();
    return {
      type: 'artigo',
      label: artMatch[1].trim(),
      text: artMatch[4] ?? '',
      normalizedSegment: `art.${num}${alpha ? `-${alpha}` : ''}`,
      ordinalNumber: num,
      alphaSuffix: alpha,
    };
  }

  // 2. Parágrafo único
  const parUnicoMatch = cleanLine.match(PARAGRAFO_UNICO_REGEX);
  if (parUnicoMatch) {
    return {
      type: 'paragrafo',
      label: parUnicoMatch[1].trim(),
      text: parUnicoMatch[2] ?? '',
      normalizedSegment: 'par.unico',
      ordinalNumber: 1,
      isUniqueParagraph: true,
    };
  }

  // 3. Parágrafo numerado
  const parMatch = cleanLine.match(PARAGRAFO_REGEX);
  if (parMatch) {
    const num = parseInt(parMatch[2], 10);
    const alpha = parMatch[3]?.toUpperCase();
    return {
      type: 'paragrafo',
      label: parMatch[1].trim(),
      text: parMatch[4] ?? '',
      normalizedSegment: `par.${num}${alpha ? `-${alpha}` : ''}`,
      ordinalNumber: num,
      alphaSuffix: alpha,
    };
  }

  // 4. Agrupamentos superiores
  const parteMatch = cleanLine.match(PARTE_REGEX);
  if (parteMatch) {
    return {
      type: 'parte',
      label: parteMatch[1].trim(),
      text: parteMatch[2].trim(),
      normalizedSegment: `parte.${parteMatch[1].trim().toLowerCase().replace(/\s+/g, '_')}`,
    };
  }
  const livroMatch = cleanLine.match(LIVRO_REGEX);
  if (livroMatch) {
    return {
      type: 'livro',
      label: livroMatch[1].trim(),
      text: livroMatch[2].trim(),
      normalizedSegment: `livro.${livroMatch[1].trim().toLowerCase().replace(/\s+/g, '_')}`,
    };
  }
  const tituloMatch = cleanLine.match(TITULO_REGEX);
  if (tituloMatch) {
    return {
      type: 'titulo',
      label: tituloMatch[1].trim(),
      text: tituloMatch[2].trim(),
      normalizedSegment: `titulo.${tituloMatch[1].trim().toLowerCase().replace(/\s+/g, '_')}`,
    };
  }
  const capMatch = cleanLine.match(CAPITULO_REGEX);
  if (capMatch) {
    return {
      type: 'capitulo',
      label: capMatch[1].trim(),
      text: capMatch[2].trim(),
      normalizedSegment: `cap.${capMatch[1].trim().toLowerCase().replace(/\s+/g, '_')}`,
    };
  }
  const subsecMatch = cleanLine.match(SUBSECAO_REGEX);
  if (subsecMatch) {
    return {
      type: 'subsecao',
      label: subsecMatch[1].trim(),
      text: subsecMatch[2].trim(),
      normalizedSegment: `subsec.${subsecMatch[1].trim().toLowerCase().replace(/\s+/g, '_')}`,
    };
  }
  const secMatch = cleanLine.match(SECAO_REGEX);
  if (secMatch) {
    return {
      type: 'secao',
      label: secMatch[1].trim(),
      text: secMatch[2].trim(),
      normalizedSegment: `sec.${secMatch[1].trim().toLowerCase().replace(/\s+/g, '_')}`,
    };
  }

  // 5. Inciso (apenas quando já estamos na parte normativa ou em bloco alterador)
  if (hasSeenArticle || inAmendmentBlock) {
    const incMatch = cleanLine.match(INCISO_REGEX);
    if (incMatch) {
      const romanCore = incMatch[1].split('-')[0];
      const alpha = incMatch[1].includes('-') ? incMatch[1].split('-')[1] : undefined;
      if (isValidRoman(romanCore)) {
        const val = romanToInt(romanCore) ?? undefined;
        return {
          type: 'inciso',
          label: `${incMatch[1]} ${incMatch[2]}`.trim(),
          text: incMatch[3] ?? '',
          normalizedSegment: `inc.${incMatch[1]}`,
          ordinalNumber: val,
          alphaSuffix: alpha,
        };
      }
    }

    // 6. Alínea
    const aliMatch = cleanLine.match(ALINEA_REGEX);
    if (aliMatch) {
      const baseLetter = aliMatch[1].split('-')[0];
      const alpha = aliMatch[1].includes('-') ? aliMatch[1].split('-')[1] : undefined;
      return {
        type: 'alinea',
        label: `${aliMatch[1]})`,
        text: aliMatch[2] ?? '',
        normalizedSegment: `ali.${aliMatch[1]}`,
        ordinalNumber: letterToIndex(baseLetter) ?? undefined,
        alphaSuffix: alpha,
      };
    }

    // 7. Item
    const itemMatch = cleanLine.match(ITEM_REGEX);
    if (itemMatch) {
      const num = parseInt(itemMatch[1], 10);
      return {
        type: 'item',
        label: `${itemMatch[1]}.`,
        text: itemMatch[2] ?? '',
        normalizedSegment: `item.${itemMatch[1]}`,
        ordinalNumber: Number.isNaN(num) ? undefined : num,
      };
    }
  }

  // 8. Parte Preliminar (antes do 1º artigo e fora de bloco alterador)
  if (!hasSeenArticle && !inAmendmentBlock) {
    if (!hasEpigrafe && EPIGRAFE_REGEX.test(cleanLine)) {
      return {
        type: 'epigrafe',
        label: 'Epígrafe',
        text: cleanLine,
        normalizedSegment: 'epigrafe',
      };
    }
    if (!hasPreambulo && PREAMBULO_REGEX.test(cleanLine)) {
      return {
        type: 'preambulo',
        label: 'Preâmbulo',
        text: cleanLine,
        normalizedSegment: 'preambulo',
      };
    }
    if (hasEpigrafe && !hasEmenta && !hasPreambulo) {
      return {
        type: 'ementa',
        label: 'Ementa',
        text: cleanLine,
        normalizedSegment: 'ementa',
      };
    }
  }

  // 9. Fecho (após artigos e fora de bloco alterador)
  if (hasSeenArticle && !inAmendmentBlock && FECHO_REGEX.test(cleanLine)) {
    return {
      type: 'fecho',
      label: 'Fecho',
      text: cleanLine,
      normalizedSegment: 'fecho',
    };
  }

  return {
    type: 'texto_livre',
    label: '',
    text: cleanLine,
    normalizedSegment: 'livre',
  };
}

const HEADING_TYPES = new Set<NodeType>([
  'parte',
  'livro',
  'titulo',
  'capitulo',
  'secao',
  'subsecao',
]);

/**
 * Constrói uma AST legislativa hierárquica preservando integralmente cada palavra e pontuação.
 */
export function parseLegislativeText(
  rawText: string,
  sourceId = 'initial',
  turnNumber = 0,
  options?: { assumeNormativeContext?: boolean }
): LegislativeNode[] {
  const normalizedRaw = splitInlineDevices(rawText);
  const lines = normalizedRaw.split(/\r?\n/);
  const rootNodes: LegislativeNode[] = [];

  let hasSeenArticle = Boolean(options?.assumeNormativeContext);
  let hasEpigrafe = false;
  let hasEmenta = false;
  let hasPreambulo = false;
  let inAmendmentBlock = false;
  let blockOpenQuote: 'double' | 'single' | null = null;
  let currentOffset = 0;

  // Pilha de contexto para hierarquia Artigo -> Parágrafo -> Inciso -> Alínea -> Item
  let currentArticle: LegislativeNode | null = null;
  let currentParagraph: LegislativeNode | null = null;
  let currentInciso: LegislativeNode | null = null;
  let currentAlinea: LegislativeNode | null = null;
  let currentBlockArticle: LegislativeNode | null = null;
  let currentBlockParagraph: LegislativeNode | null = null;
  let currentBlockInciso: LegislativeNode | null = null;
  let currentBlockAlinea: LegislativeNode | null = null;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const lineStart = currentOffset;
    const lineEnd = currentOffset + rawLine.length;
    currentOffset = lineEnd + 1;

    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Detectar abertura/fechamento de aspas de bloco alterador (Art. 12 LC 95/98)
    let quotePrefix: string | undefined;
    let quoteSuffix: string | undefined;
    let workingLine = trimmed;

    const startsWithQuote = /^["“']/.test(workingLine);
    const looksLikeDeviceAfterQuote =
      startsWithQuote &&
      /^(?:Art\.?|§|Par[áa]grafo\s+[úu]nico|[IVXLCDM]+\s*[-–—\.\)]|[a-z]\)|\d+\.\s|\.{3,}|…)/i.test(
        workingLine.slice(1).trim()
      );

    if (!inAmendmentBlock && looksLikeDeviceAfterQuote && hasSeenArticle) {
      inAmendmentBlock = true;
      quotePrefix = workingLine[0];
      blockOpenQuote = quotePrefix === "'" ? 'single' : 'double';
      workingLine = workingLine.slice(1).trim();
    } else if (inAmendmentBlock && startsWithQuote && !workingLine.startsWith('""')) {
      quotePrefix = workingLine[0];
      workingLine = workingLine.slice(1).trim();
    }

    let closingAmendmentBlock = false;
    if (inAmendmentBlock) {
      // 1. Padrão Senado/Câmara: termina com aspa de fechamento seguida de (NR), ex.: ” (NR) ou " (NR)
      const senadoEndMatch = workingLine.match(/(["”']\s*\(NR\))$/);
      if (
        senadoEndMatch &&
        (blockOpenQuote === 'single'
          ? senadoEndMatch[1].startsWith("'")
          : !senadoEndMatch[1].startsWith("'"))
      ) {
        closingAmendmentBlock = true;
        quoteSuffix = senadoEndMatch[1];
        workingLine = workingLine.slice(0, -senadoEndMatch[1].length).trim();
      } else {
        // 2. Padrão Planalto ou fechamento simples: termina com aspa (ex.: (NR)" ou ”)
        const lastChar = workingLine[workingLine.length - 1];
        const matchesQuoteType =
          blockOpenQuote === 'single'
            ? lastChar === "'"
            : lastChar === '"' || lastChar === '”';
        if (matchesQuoteType) {
          closingAmendmentBlock = true;
          quoteSuffix = lastChar;
          workingLine = workingLine.slice(0, -1).trim();
        }
      }
    }

    // Se for reticências/linha pontilhada de continuidade dentro de bloco Art. 12 ("..." ou "......")
    if (inAmendmentBlock && isOmissionLine(workingLine)) {
      const node: LegislativeNode = {
        id: nextId('bloco'),
        type: 'bloco_alteracao',
        label: '',
        normalizedKey: `${currentArticle?.normalizedKey ?? 'root'}.ellipsis.${i}`,
        text: workingLine,
        rawLine: trimmed,
        inAmendmentBlock: true,
        quotePrefix,
        quoteSuffix,
        status: 'active',
        children: [],
        provenance: [
          {
            sourceType: turnNumber === 0 ? 'initial_text' : 'amendment',
            sourceId,
            turnNumber,
            startOffset: lineStart,
            endOffset: lineEnd,
          },
        ],
      };
      if (currentBlockArticle) {
        currentBlockArticle.children.push(node);
      } else if (currentArticle) {
        currentArticle.children.push(node);
      } else {
        rootNodes.push(node);
      }
      if (closingAmendmentBlock) {
        inAmendmentBlock = false;
        blockOpenQuote = null;
        currentBlockArticle = null;
        currentBlockParagraph = null;
        currentBlockInciso = null;
        currentBlockAlinea = null;
      }
      continue;
    }

    // Linha seguinte a um cabeçalho de Capítulo/Seção/Título que é a denominação do agrupamento
    const prevRoot = rootNodes[rootNodes.length - 1];
    if (
      !inAmendmentBlock &&
      prevRoot &&
      HEADING_TYPES.has(prevRoot.type) &&
      prevRoot.text === '' &&
      !ARTIGO_REGEX.test(workingLine) &&
      !CAPITULO_REGEX.test(workingLine) &&
      !SECAO_REGEX.test(workingLine) &&
      !SUBSECAO_REGEX.test(workingLine) &&
      !TITULO_REGEX.test(workingLine) &&
      !LIVRO_REGEX.test(workingLine) &&
      !PARTE_REGEX.test(workingLine)
    ) {
      prevRoot.text = workingLine;
      prevRoot.rawLine = `${prevRoot.rawLine}\n${trimmed}`;
      prevRoot.provenance.push({
        sourceType: turnNumber === 0 ? 'initial_text' : 'amendment',
        sourceId,
        turnNumber,
        startOffset: lineStart,
        endOffset: lineEnd,
      });
      continue;
    }

    const info = classifyLine(
      workingLine,
      hasSeenArticle,
      hasEpigrafe,
      hasEmenta,
      hasPreambulo,
      inAmendmentBlock
    );

    if (info.type === 'epigrafe') hasEpigrafe = true;
    if (info.type === 'ementa') hasEmenta = true;
    if (info.type === 'preambulo') hasPreambulo = true;
    if (info.type === 'artigo') hasSeenArticle = true;

    const hasNR =
      NR_REGEX.test(workingLine) ||
      NR_REGEX.test(trimmed) ||
      Boolean(quoteSuffix && /\(NR\)/.test(quoteSuffix));
    const status: LegislativeNode['status'] = REVOKED_REGEX.test(workingLine)
      ? 'revoked'
      : VETOED_REGEX.test(workingLine)
        ? 'vetoed'
        : 'active';

    const node: LegislativeNode = {
      id: nextId(info.type),
      type: info.type,
      label: info.label,
      normalizedKey: info.normalizedSegment,
      text: info.text,
      rawLine: trimmed,
      inAmendmentBlock,
      quotePrefix,
      quoteSuffix,
      status,
      hasNR,
      ordinalNumber: info.ordinalNumber,
      alphaSuffix: info.alphaSuffix,
      isUniqueParagraph: info.isUniqueParagraph,
      children: [],
      provenance: [
        {
          sourceType: turnNumber === 0 ? 'initial_text' : 'amendment',
          sourceId,
          turnNumber,
          startOffset: lineStart,
          endOffset: lineEnd,
        },
      ],
    };

    if (inAmendmentBlock) {
      const outerPrefix = currentArticle ? `${currentArticle.normalizedKey}.alt` : 'alt';
      if (info.type === 'artigo') {
        node.normalizedKey = `${outerPrefix}.${info.normalizedSegment}`;
        if (currentArticle) {
          currentArticle.children.push(node);
        } else {
          rootNodes.push(node);
        }
        currentBlockArticle = node;
        currentBlockParagraph = null;
        currentBlockInciso = null;
        currentBlockAlinea = null;
      } else if (info.type === 'paragrafo') {
        const parent = currentBlockArticle ?? currentArticle;
        node.normalizedKey = `${parent?.normalizedKey ?? outerPrefix}.${info.normalizedSegment}`;
        (parent ? parent.children : rootNodes).push(node);
        currentBlockParagraph = node;
        currentBlockInciso = null;
        currentBlockAlinea = null;
      } else if (info.type === 'inciso') {
        const parent = currentBlockParagraph ?? currentBlockArticle ?? currentArticle;
        node.normalizedKey = `${parent?.normalizedKey ?? outerPrefix}.${info.normalizedSegment}`;
        (parent ? parent.children : rootNodes).push(node);
        currentBlockInciso = node;
        currentBlockAlinea = null;
      } else if (info.type === 'alinea') {
        const parent = currentBlockInciso ?? currentBlockParagraph ?? currentBlockArticle ?? currentArticle;
        node.normalizedKey = `${parent?.normalizedKey ?? outerPrefix}.${info.normalizedSegment}`;
        (parent ? parent.children : rootNodes).push(node);
        currentBlockAlinea = node;
      } else if (info.type === 'item') {
        const parent = currentBlockAlinea ?? currentBlockInciso ?? currentBlockParagraph ?? currentBlockArticle ?? currentArticle;
        node.normalizedKey = `${parent?.normalizedKey ?? outerPrefix}.${info.normalizedSegment}`;
        (parent ? parent.children : rootNodes).push(node);
      } else {
        const parent = currentBlockArticle ?? currentArticle;
        node.normalizedKey = `${parent?.normalizedKey ?? outerPrefix}.livre.${i}`;
        (parent ? parent.children : rootNodes).push(node);
      }

      if (closingAmendmentBlock) {
        inAmendmentBlock = false;
        blockOpenQuote = null;
        currentBlockArticle = null;
        currentBlockParagraph = null;
        currentBlockInciso = null;
        currentBlockAlinea = null;
      }
      continue;
    }

    // Fora de bloco alterador (texto próprio da proposição)
    if (
      info.type === 'epigrafe' ||
      info.type === 'ementa' ||
      info.type === 'preambulo' ||
      info.type === 'fecho' ||
      HEADING_TYPES.has(info.type)
    ) {
      rootNodes.push(node);
      if (HEADING_TYPES.has(info.type) || info.type === 'fecho') {
        currentArticle = null;
        currentParagraph = null;
        currentInciso = null;
        currentAlinea = null;
      }
    } else if (info.type === 'artigo') {
      rootNodes.push(node);
      currentArticle = node;
      currentParagraph = null;
      currentInciso = null;
      currentAlinea = null;
    } else if (info.type === 'paragrafo') {
      if (currentArticle) {
        node.normalizedKey = `${currentArticle.normalizedKey}.${info.normalizedSegment}`;
        currentArticle.children.push(node);
      } else {
        rootNodes.push(node);
      }
      currentParagraph = node;
      currentInciso = null;
      currentAlinea = null;
    } else if (info.type === 'inciso') {
      const parent = currentParagraph ?? currentArticle;
      if (parent) {
        node.normalizedKey = `${parent.normalizedKey}.${info.normalizedSegment}`;
        parent.children.push(node);
      } else {
        rootNodes.push(node);
      }
      currentInciso = node;
      currentAlinea = null;
    } else if (info.type === 'alinea') {
      const parent = currentInciso ?? currentParagraph ?? currentArticle;
      if (parent) {
        node.normalizedKey = `${parent.normalizedKey}.${info.normalizedSegment}`;
        parent.children.push(node);
      } else {
        rootNodes.push(node);
      }
      currentAlinea = node;
    } else if (info.type === 'item') {
      const parent = currentAlinea ?? currentInciso ?? currentParagraph ?? currentArticle;
      if (parent) {
        node.normalizedKey = `${parent.normalizedKey}.${info.normalizedSegment}`;
        parent.children.push(node);
      } else {
        rootNodes.push(node);
      }
    } else {
      // texto_livre: preserva sem descartar nada
      node.normalizedKey = `livre.${i}`;
      rootNodes.push(node);
    }
  }

  return rootNodes;
}

/** Percorre todos os nós da AST em pré-ordem */
export function flattenAst(nodes: LegislativeNode[]): LegislativeNode[] {
  const result: LegislativeNode[] = [];
  const visit = (list: LegislativeNode[]) => {
    for (const n of list) {
      result.push(n);
      if (n.children.length > 0) visit(n.children);
    }
  };
  visit(nodes);
  return result;
}

/** Clona profundamente a AST para garantir imutabilidade entre turnos */
export function cloneAst(nodes: LegislativeNode[]): LegislativeNode[] {
  return nodes.map((n) => ({
    ...n,
    externalRefUrns: n.externalRefUrns ? [...n.externalRefUrns] : undefined,
    provenance: n.provenance.map((p) => ({ ...p })),
    children: cloneAst(n.children),
  }));
}

/** Localiza um nó por ID, normalizedKey ou lexmlId */
export function findNodeByIdOrKey(
  nodes: LegislativeNode[],
  idOrKey: string
): LegislativeNode | null {
  for (const n of nodes) {
    if (
      n.id === idOrKey ||
      n.normalizedKey === idOrKey ||
      (n.lexmlId !== undefined && n.lexmlId === idOrKey)
    ) {
      return n;
    }
    const found = findNodeByIdOrKey(n.children, idOrKey);
    if (found) return found;
  }
  return null;
}

function extractOwnSegment(node: LegislativeNode): string {
  if (node.type === 'artigo' && node.ordinalNumber !== undefined) {
    return `art.${node.ordinalNumber}${node.alphaSuffix ? `-${node.alphaSuffix}` : ''}`;
  }
  if (node.type === 'paragrafo') {
    if (node.isUniqueParagraph) return 'par.unico';
    if (node.ordinalNumber !== undefined) {
      return `par.${node.ordinalNumber}${node.alphaSuffix ? `-${node.alphaSuffix}` : ''}`;
    }
  }
  if (node.type === 'inciso') {
    const seg = node.normalizedKey.match(/(inc\.[^.]+)$/)?.[1];
    if (seg) return seg;
  }
  if (node.type === 'alinea') {
    const seg = node.normalizedKey.match(/(ali\.[^.]+)$/)?.[1];
    if (seg) return seg;
  }
  if (node.type === 'item') {
    const seg = node.normalizedKey.match(/(item\..+)$/)?.[1];
    if (seg) return seg;
  }
  if (node.type === 'bloco_alteracao') {
    const seg = node.normalizedKey.match(/(ellipsis\.\d+)$/)?.[1];
    if (seg) return seg;
  }
  return node.normalizedKey;
}

/**
 * Recalcula recursivamente as chaves normalizadas (normalizedKey) de um nó e sua subárvore.
 */
export function reassignSubtreeKeys(
  node: LegislativeNode,
  parentKeyPrefix = '',
  keepOwnKey = false
): void {
  const nodeKey = keepOwnKey
    ? node.normalizedKey
    : parentKeyPrefix
      ? `${parentKeyPrefix}.${extractOwnSegment(node)}`
      : extractOwnSegment(node);

  node.normalizedKey = nodeKey;

  for (const child of node.children) {
    const childPrefix =
      child.inAmendmentBlock && !node.inAmendmentBlock ? `${nodeKey}.alt` : nodeKey;
    reassignSubtreeKeys(child, childPrefix, false);
  }
}
