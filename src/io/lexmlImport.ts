import JSZip from 'jszip';
import { LegislativeNode, NodeType, PropositionMetadata, StructuredAmendmentData } from '../core/ast/types';
import { indexToLetter, intToRoman } from '../core/ast/roman';
import { normalizeImportedEpigrafe } from '../core/ast/legislativeFormatting';
import { serializeAst } from '../core/ast/serializer';
import {
  XmlElement,
  findChild,
  findChildren,
  findDescendants,
  getTextContent,
  localTagName,
  parseXml,
} from './xmlDom';

let lexmlNodeSeq = 0;
function nextLexmlNodeId(prefix: string): string {
  lexmlNodeSeq += 1;
  return `${prefix}_lx_${lexmlNodeSeq}`;
}

function decodeNumericOrAlphaSuffix(raw?: string): string | undefined {
  if (!raw) return undefined;
  if (/^\d+$/.test(raw)) {
    const idx = parseInt(raw, 10);
    return indexToLetter(idx).toUpperCase();
  }
  return raw.toUpperCase();
}

function mapLexmlSegmentList(segments: string[]): string[] {
  const mapped: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === 'cpt') continue;
    if (seg === 'epigrafe' || seg === 'ementa' || seg === 'preambulo') {
      mapped.push(seg);
      continue;
    }
    if (seg === 'par1u' || seg === 'parunico') {
      mapped.push('par.unico');
      continue;
    }

    const artMatch = seg.match(/^art(\d+)(?:-([0-9A-Za-z]+))?$/);
    if (artMatch) {
      const suf = decodeNumericOrAlphaSuffix(artMatch[2]);
      mapped.push(`art.${parseInt(artMatch[1], 10)}${suf ? `-${suf}` : ''}`);
      continue;
    }

    const parMatch = seg.match(/^par(\d+)(?:-([0-9A-Za-z]+))?$/);
    if (parMatch) {
      const suf = decodeNumericOrAlphaSuffix(parMatch[2]);
      mapped.push(`par.${parseInt(parMatch[1], 10)}${suf ? `-${suf}` : ''}`);
      continue;
    }

    const incMatch = seg.match(/^inc(\d+)(?:-([0-9A-Za-z]+))?$/);
    if (incMatch) {
      const suf = decodeNumericOrAlphaSuffix(incMatch[2]);
      mapped.push(`inc.${intToRoman(parseInt(incMatch[1], 10))}${suf ? `-${suf}` : ''}`);
      continue;
    }

    const aliMatch = seg.match(/^ali(\d+)(?:-([0-9A-Za-z]+))?$/);
    if (aliMatch) {
      const suf = decodeNumericOrAlphaSuffix(aliMatch[2]);
      mapped.push(`ali.${indexToLetter(parseInt(aliMatch[1], 10))}${suf ? `-${suf}` : ''}`);
      continue;
    }

    const iteMatch = seg.match(/^ite(\d+)(?:-([0-9A-Za-z]+))?$/);
    if (iteMatch) {
      const suf = decodeNumericOrAlphaSuffix(iteMatch[2]);
      mapped.push(`item.${parseInt(iteMatch[1], 10)}${suf ? `-${suf}` : ''}`);
      continue;
    }

    const groupMatch = seg.match(/^(prt|liv|tit|cap|sec|sub)(\d+)(?:-([0-9A-Za-z]+))?$/);
    if (groupMatch) {
      const mapName: Record<string, string> = {
        prt: 'parte',
        liv: 'livro',
        tit: 'titulo',
        cap: 'capitulo',
        sec: 'secao',
        sub: 'subsecao',
      };
      mapped.push(`${mapName[groupMatch[1]]}.${parseInt(groupMatch[2], 10)}`);
      continue;
    }

    mapped.push(seg);
  }
  return mapped;
}

/**
 * Converte um ID canônico LexML (ex.: "art2_cpt_inc7", "art2_par1u", "art1_cpt_alt1_art10_par3")
 * para a `normalizedKey` interna da AST ("art.2.inc.VII", "art.2.par.unico", "art.1.alt.art.10.par.3").
 */
export function lexmlIdToNormalizedKey(lexmlId: string): string {
  const clean = lexmlId.trim();
  if (!clean) return clean;

  const altParts = clean.split(/_alt\d*_/);
  if (altParts.length > 1) {
    const outer = mapLexmlSegmentList(altParts[0].split('_'));
    const inner = mapLexmlSegmentList(altParts.slice(1).join('_').split('_'));
    const outerKey = outer.join('.');
    const innerKey = inner.join('.');
    return outerKey ? `${outerKey}.alt.${innerKey}` : `alt.${innerKey}`;
  }

  return mapLexmlSegmentList(clean.split('_')).join('.');
}

function collectExternalUrns(elem: XmlElement): string[] | undefined {
  const urns: string[] = [];
  for (const span of findDescendants(elem, 'span')) {
    const href = span.attrs['xlink:href'] ?? span.attrs.href;
    if (href && !urns.includes(href)) urns.push(href);
  }
  for (const link of findDescendants(elem, 'a')) {
    const href = link.attrs.href ?? link.attrs['xlink:href'];
    if (href && !urns.includes(href)) urns.push(href);
  }
  return urns.length > 0 ? urns : undefined;
}

function extractParagraphText(container: XmlElement, renderOmissis = false): string {
  const pNodes = findChildren(container, 'p');
  if (pNodes.length > 0) {
    return pNodes
      .map((p) => getTextContent(p, { renderOmissis }).replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  }
  return getTextContent(container, { renderOmissis }).replace(/\s+/g, ' ').trim();
}

function parseUrnInfo(urn?: string): { sigla?: string; numero?: string; ano?: string } {
  if (!urn) return {};
  // Ex.: urn:lex:br:senado.federal:projeto.lei;pl:2026;3760 ou ...;plc:2025;12
  const m = urn.match(/;([a-z0-9]+):(\d{4});(\d+)/i);
  if (m) {
    return {
      sigla: m[1].toUpperCase(),
      ano: m[2],
      numero: String(parseInt(m[3], 10)),
    };
  }
  const siglaOnly = urn.match(/;([a-z0-9]+):/i);
  return siglaOnly ? { sigla: siglaOnly[1].toUpperCase() } : {};
}

const HEADING_MAP: Record<string, NodeType> = {
  Parte: 'parte',
  Livro: 'livro',
  Titulo: 'titulo',
  Capitulo: 'capitulo',
  Secao: 'secao',
  Subsecao: 'subsecao',
};

const CHILD_ELEMENT_NODE_TYPES: Record<string, NodeType> = {
  Paragrafo: 'paragrafo',
  Inciso: 'inciso',
  Alinea: 'alinea',
  Item: 'item',
};

function parseStructuralChildElement(
  el: XmlElement,
  parentKey: string,
  inAmendmentBlock: boolean
): LegislativeNode | null {
  const tag = localTagName(el.tag);

  if (tag === 'Omissis') {
    return {
      id: nextLexmlNodeId('bloco'),
      type: 'bloco_alteracao',
      label: '',
      normalizedKey: `${parentKey}.ellipsis.${lexmlNodeSeq}`,
      text: '................................................................................',
      rawLine: '................................................................................',
      inAmendmentBlock,
      status: 'active',
      lexmlId: el.attrs.id,
      children: [],
      provenance: [
        { sourceType: 'initial_text', sourceId: 'lexml', turnNumber: 0, startOffset: 0, endOffset: 0 },
      ],
    };
  }

  const nodeType = CHILD_ELEMENT_NODE_TYPES[tag];
  if (!nodeType) return null;

  const rotuloEl = findChild(el, 'Rotulo');
  const label = rotuloEl
    ? getTextContent(rotuloEl).replace(/\s+/g, ' ').trim()
    : '';
  const text = extractParagraphText(el, inAmendmentBlock);
  const lexmlId = el.attrs.id;
  const fallbackSegment =
    nodeType === 'paragrafo'
      ? /par[áa]grafo\s+[úu]nico/i.test(label)
        ? 'par.unico'
        : `par.${lexmlNodeSeq}`
      : `${nodeType}.${lexmlNodeSeq}`;
  const normalizedKey = lexmlId
    ? lexmlIdToNormalizedKey(lexmlId)
    : parentKey
      ? `${parentKey}.${fallbackSegment}`
      : fallbackSegment;

  const isUniqueParagraph =
    nodeType === 'paragrafo' &&
    (/par[áa]grafo\s+[úu]nico/i.test(label) || normalizedKey.endsWith('.par.unico'));

  const numMatch =
    label.match(/§\s*(\d+)(?:[º°o])?(?:-([A-Z]+))?/i) ??
    label.match(/^(\d+)\./);
  const ordinalNumber = isUniqueParagraph
    ? 1
    : numMatch
      ? parseInt(numMatch[1], 10)
      : undefined;
  const alphaSuffix = numMatch?.[2]?.toUpperCase();

  const node: LegislativeNode = {
    id: nextLexmlNodeId(nodeType),
    type: nodeType,
    label,
    normalizedKey,
    text,
    rawLine: label ? `${label} ${text}`.trim() : text,
    inAmendmentBlock,
    status: /\(revogad[oa]\)/i.test(text)
      ? 'revoked'
      : /\(vetad[oa]\)/i.test(text)
        ? 'vetoed'
        : 'active',
    hasNR: /\(NR\)\s*["”']?$/.test(text),
    ordinalNumber,
    alphaSuffix,
    isUniqueParagraph,
    lexmlId,
    externalRefUrns: collectExternalUrns(el),
    children: [],
    provenance: [
      { sourceType: 'initial_text', sourceId: 'lexml', turnNumber: 0, startOffset: 0, endOffset: 0 },
    ],
  };

  for (const childEl of findChildren(el)) {
    const childTag = localTagName(childEl.tag);
    if (childTag === 'Rotulo' || childTag === 'p') continue;
    const childNode = parseStructuralChildElement(childEl, node.normalizedKey, inAmendmentBlock);
    if (childNode) {
      node.children.push(childNode);
    }
  }

  return node;
}

function parseArtigoElement(el: XmlElement, inAmendmentBlock: boolean): LegislativeNode {
  const rotuloEl = findChild(el, 'Rotulo');
  const label = rotuloEl
    ? getTextContent(rotuloEl).replace(/\s+/g, ' ').trim()
    : '';
  const caputEl = findChild(el, 'Caput');
  const caputText = caputEl
    ? extractParagraphText(caputEl, inAmendmentBlock)
    : extractParagraphText(el, inAmendmentBlock);

  const lexmlId = el.attrs.id ?? caputEl?.attrs.id;
  const normalizedKey = lexmlId
    ? lexmlIdToNormalizedKey(lexmlId)
    : `art.${lexmlNodeSeq}`;
  const artNumMatch = label.match(/art\.?\s*(\d+)(?:[º°o])?(?:-([A-Z]+))?/i);

  const urnSourceEl = caputEl ?? el;
  const artNode: LegislativeNode = {
    id: nextLexmlNodeId('artigo'),
    type: 'artigo',
    label,
    normalizedKey,
    text: caputText,
    rawLine: label ? `${label} ${caputText}`.trim() : caputText,
    inAmendmentBlock,
    status: /\(revogad[oa]\)/i.test(caputText)
      ? 'revoked'
      : /\(vetad[oa]\)/i.test(caputText)
        ? 'vetoed'
        : 'active',
    hasNR: /\(NR\)\s*["”']?$/.test(caputText),
    ordinalNumber: artNumMatch ? parseInt(artNumMatch[1], 10) : undefined,
    alphaSuffix: artNumMatch?.[2]?.toUpperCase(),
    lexmlId,
    externalRefUrns: collectExternalUrns(urnSourceEl),
    children: [],
    provenance: [
      { sourceType: 'initial_text', sourceId: 'lexml', turnNumber: 0, startOffset: 0, endOffset: 0 },
    ],
  };

  // Filhos dentro de <Caput> (ex.: Incisos do caput) + <Paragrafo> irmãos do Caput + <Alteracao>
  if (caputEl) {
    for (const childEl of findChildren(caputEl)) {
      const cTag = localTagName(childEl.tag);
      if (cTag === 'p' || cTag === 'Rotulo') continue;
      if (cTag === 'Alteracao') {
        const altNodes = parseAlteracaoElement(childEl, artNode.normalizedKey);
        artNode.children.push(...altNodes);
      } else {
        const childNode = parseStructuralChildElement(childEl, artNode.normalizedKey, inAmendmentBlock);
        if (childNode) artNode.children.push(childNode);
      }
    }
  }

  for (const siblingEl of findChildren(el)) {
    const sTag = localTagName(siblingEl.tag);
    if (sTag === 'Rotulo' || sTag === 'Caput' || sTag === 'p') continue;
    if (sTag === 'Alteracao') {
      const altNodes = parseAlteracaoElement(siblingEl, artNode.normalizedKey);
      artNode.children.push(...altNodes);
    } else {
      const childNode = parseStructuralChildElement(siblingEl, artNode.normalizedKey, inAmendmentBlock);
      if (childNode) artNode.children.push(childNode);
    }
  }

  return artNode;
}

function parseAlteracaoElement(altEl: XmlElement, parentArticleKey: string): LegislativeNode[] {
  const results: LegislativeNode[] = [];
  for (const child of findChildren(altEl)) {
    const tag = localTagName(child.tag);
    if (tag === 'Artigo') {
      results.push(parseArtigoElement(child, true));
    } else {
      const node = parseStructuralChildElement(child, `${parentArticleKey}.alt`, true);
      if (node) results.push(node);
    }
  }
  if (results.length > 0) {
    const first = results[0];
    if (!first.quotePrefix && !/^["“']/.test(first.text)) {
      first.quotePrefix = '“';
    }
    const lastContainer = results[results.length - 1];
    const findDeepestLast = (n: LegislativeNode): LegislativeNode =>
      n.children.length > 0 ? findDeepestLast(n.children[n.children.length - 1]) : n;
    const deepest = findDeepestLast(lastContainer);
    if (!deepest.quoteSuffix && !/["”']\s*(?:\(NR\))?$/.test(deepest.text)) {
      deepest.quoteSuffix = '” (NR)';
      deepest.hasNR = true;
    }
  }
  return results;
}

function walkArticulacao(container: XmlElement, outNodes: LegislativeNode[]): void {
  for (const child of findChildren(container)) {
    const tag = localTagName(child.tag);
    if (tag in HEADING_MAP) {
      const hType = HEADING_MAP[tag];
      const rotuloEl = findChild(child, 'Rotulo');
      const nomeEl = findChild(child, 'NomeAgrupador');
      const label = rotuloEl ? getTextContent(rotuloEl).replace(/\s+/g, ' ').trim() : '';
      const text = nomeEl ? getTextContent(nomeEl).replace(/\s+/g, ' ').trim() : '';
      const lexmlId = child.attrs.id;
      outNodes.push({
        id: nextLexmlNodeId(hType),
        type: hType,
        label,
        normalizedKey: lexmlId ? lexmlIdToNormalizedKey(lexmlId) : `${hType}.${lexmlNodeSeq}`,
        text,
        rawLine: text ? `${label}\n${text}` : label,
        inAmendmentBlock: false,
        status: 'active',
        lexmlId,
        children: [],
        provenance: [
          { sourceType: 'initial_text', sourceId: 'lexml', turnNumber: 0, startOffset: 0, endOffset: 0 },
        ],
      });
      walkArticulacao(child, outNodes);
    } else if (tag === 'Artigo') {
      outNodes.push(parseArtigoElement(child, false));
    }
  }
}

export interface LexmlBillParseResult {
  nodes: LegislativeNode[];
  serializedText: string;
  meta: PropositionMetadata;
  suggestedTitle: string;
}

/**
 * Converte XML oficial LexML (`texto.xml` + opcional `proposicao.xml`) em AST estruturada
 * com `lexmlId` canônico e URNs de remissão externa preservadas.
 */
export function parseLexmlBillXml(
  textoXml: string,
  proposicaoXml?: string,
  sourceFormat: 'lexml_zip' | 'lexml_xml' = 'lexml_xml'
): LexmlBillParseResult {
  const root = parseXml(textoXml);
  if (!root || (localTagName(root.tag) !== 'LexML' && !findChild(root, 'Norma') && !findChild(root, 'ProjetoNorma'))) {
    throw new Error('XML inválido: elemento raiz <LexML> não encontrado.');
  }

  let urn: string | undefined;
  const metadado = findChild(root, 'Metadado');
  const identificacao = metadado ? findChild(metadado, 'Identificacao') : undefined;
  if (identificacao?.attrs.URN) {
    urn = identificacao.attrs.URN;
  }

  let sourceSha1: string | undefined;
  let declaredDeviceCount: number | undefined;
  let propEmenta: string | undefined;
  if (proposicaoXml) {
    const propRoot = parseXml(proposicaoXml);
    if (propRoot) {
      const propUrnEl = findChild(propRoot, 'URN');
      if (!urn && propUrnEl?.attrs.href) {
        urn = propUrnEl.attrs.href;
      }
      const propEmentaEl = findChild(propRoot, 'Ementa');
      if (propEmentaEl) {
        propEmenta = getTextContent(propEmentaEl).replace(/\s+/g, ' ').trim();
      }
      const hashEl = findChild(propRoot, 'HashFonte');
      if (hashEl) {
        sourceSha1 = getTextContent(hashEl).trim();
      }
      const qtdeEl = findDescendants(propRoot, 'QtdeDispositivos')[0];
      if (qtdeEl) {
        const n = parseInt(getTextContent(qtdeEl).trim(), 10);
        if (!Number.isNaN(n)) declaredDeviceCount = n;
      }
    }
  }

  const norma =
    findChild(findChild(root, 'ProjetoNorma') ?? root, 'Norma') ??
    findDescendants(root, 'Norma')[0];
  if (!norma) {
    throw new Error('XML LexML sem bloco <Norma>.');
  }

  const nodes: LegislativeNode[] = [];
  const parteInicial = findChild(norma, 'ParteInicial');
  let rawEpigrafeText = '';
  let epigrafeText = '';
  let ementaText = propEmenta ?? '';

  if (parteInicial) {
    const epigEl = findChild(parteInicial, 'Epigrafe');
    if (epigEl) {
      rawEpigrafeText = getTextContent(epigEl).replace(/\s+/g, ' ').trim();
      epigrafeText = rawEpigrafeText ? normalizeImportedEpigrafe(rawEpigrafeText) : '';
      if (epigrafeText) {
        nodes.push({
          id: nextLexmlNodeId('epigrafe'),
          type: 'epigrafe',
          label: '',
          normalizedKey: 'epigrafe',
          text: epigrafeText,
          rawLine: epigrafeText,
          inAmendmentBlock: false,
          status: 'active',
          lexmlId: epigEl.attrs.id ?? 'epigrafe',
          children: [],
          provenance: [
            { sourceType: 'initial_text', sourceId: 'lexml', turnNumber: 0, startOffset: 0, endOffset: 0 },
          ],
        });
      }
    }

    const ementaEl = findChild(parteInicial, 'Ementa');
    if (ementaEl) {
      ementaText = getTextContent(ementaEl).replace(/\s+/g, ' ').trim();
      if (ementaText) {
        nodes.push({
          id: nextLexmlNodeId('ementa'),
          type: 'ementa',
          label: '',
          normalizedKey: 'ementa',
          text: ementaText,
          rawLine: ementaText,
          inAmendmentBlock: false,
          status: 'active',
          lexmlId: ementaEl.attrs.id ?? 'ementa',
          externalRefUrns: collectExternalUrns(ementaEl),
          children: [],
          provenance: [
            { sourceType: 'initial_text', sourceId: 'lexml', turnNumber: 0, startOffset: 0, endOffset: 0 },
          ],
        });
      }
    }

    const preambEl = findChild(parteInicial, 'Preambulo');
    if (preambEl) {
      const preText = extractParagraphText(preambEl);
      if (preText) {
        nodes.push({
          id: nextLexmlNodeId('preambulo'),
          type: 'preambulo',
          label: '',
          normalizedKey: 'preambulo',
          text: preText,
          rawLine: preText,
          inAmendmentBlock: false,
          status: 'active',
          lexmlId: preambEl.attrs.id ?? 'preambulo',
          children: [],
          provenance: [
            { sourceType: 'initial_text', sourceId: 'lexml', turnNumber: 0, startOffset: 0, endOffset: 0 },
          ],
        });
      }
    }
  }

  const articulacao = findChild(norma, 'Articulacao');
  if (articulacao) {
    walkArticulacao(articulacao, nodes);
  }

  const hasMissingEpigrafeParts =
    epigrafeText.length > 0 &&
    (!/(?:N[º°o\.]?\s*\d+|\b\d+(?:\.\d+)*\s*\/\s*\d{4})/i.test(epigrafeText) ||
      !/\b(?:19|20)\d{2}\b/.test(epigrafeText));
  const hasPlaceholderEpigrafe =
    /LEXML_EPIGRAFE/i.test(rawEpigrafeText) ||
    /LEXML_URN_ID/i.test(urn ?? '') ||
    hasMissingEpigrafeParts;
  const urnInfo = parseUrnInfo(urn);

  let numero = urnInfo.numero;
  let ano = urnInfo.ano;
  let sigla = urnInfo.sigla;
  if (!hasPlaceholderEpigrafe && epigrafeText) {
    const epigNumMatch = epigrafeText.match(/N[º°o\.]?\s*([\d.]+)\s*(?:,\s*)?(?:DE\s+)?(\d{4})/i);
    if (epigNumMatch) {
      numero = numero ?? String(parseInt(epigNumMatch[1].replace(/\./g, ''), 10));
      ano = ano ?? epigNumMatch[2];
    }
  }

  const meta: PropositionMetadata = {
    sourceFormat,
    urn,
    sigla,
    numero,
    ano,
    ementa: ementaText || undefined,
    sourceSha1,
    declaredDeviceCount,
    hasPlaceholderEpigrafe,
  };

  let suggestedTitle = 'Proposição Legislativa';
  if (sigla && numero && ano) {
    suggestedTitle = `${sigla} ${numero}/${ano}`;
  } else if (hasPlaceholderEpigrafe && ementaText) {
    const shortEmenta = ementaText.length > 68 ? `${ementaText.slice(0, 65)}...` : ementaText;
    suggestedTitle = `Minuta ${sigla ?? 'PL'} — ${shortEmenta}`;
  } else if (epigrafeText) {
    suggestedTitle = epigrafeText;
  }

  return {
    nodes,
    serializedText: serializeAst(nodes),
    meta,
    suggestedTitle,
  };
}

/**
 * Importa arquivo `.zip` (pacote LexML `proposicao.xml` + `texto.xml`, inclusive `.zip.zip`)
 * ou `.xml` (`<LexML>`) no navegador 100% offline.
 */
export async function importLexmlInitialPackage(file: File): Promise<LexmlBillParseResult> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.xml')) {
    const xmlText = await file.text();
    return parseLexmlBillXml(xmlText, undefined, 'lexml_xml');
  }

  if (lower.endsWith('.zip')) {
    let zip = await JSZip.loadAsync(await file.arrayBuffer());
    const entries = Object.values(zip.files).filter((f) => !f.dir);
    // Desenrola .zip.zip se contiver um único arquivo .zip interno
    if (entries.length === 1 && entries[0].name.toLowerCase().endsWith('.zip')) {
      const innerBuf = await entries[0].async('arraybuffer');
      zip = await JSZip.loadAsync(innerBuf);
    }

    const findEntryByName = (name: string) => {
      const target = name.toLowerCase();
      return Object.values(zip.files).find(
        (f) => !f.dir && (f.name.toLowerCase() === target || f.name.toLowerCase().endsWith(`/${target}`))
      );
    };

    const propEntry = findEntryByName('proposicao.xml');
    const propXml = propEntry ? await propEntry.async('string') : undefined;

    let textoFileName = 'texto.xml';
    if (propXml) {
      const propRoot = parseXml(propXml);
      const nomeArqEl = propRoot ? findDescendants(propRoot, 'NomeArquivo')[0] : undefined;
      if (nomeArqEl) {
        const candidate = getTextContent(nomeArqEl).trim();
        if (candidate) textoFileName = candidate;
      }
    }

    let textoEntry = findEntryByName(textoFileName) ?? findEntryByName('texto.xml');
    if (!textoEntry) {
      for (const f of Object.values(zip.files)) {
        if (!f.dir && f.name.toLowerCase().endsWith('.xml')) {
          const content = await f.async('string');
          if (content.includes('<LexML') || content.includes('<ProjetoNorma')) {
            textoEntry = f;
            break;
          }
        }
      }
    }

    if (!textoEntry) {
      throw new Error('Pacote .zip não contém arquivo texto.xml no padrão LexML.');
    }

    const textoXml = await textoEntry.async('string');
    return parseLexmlBillXml(textoXml, propXml, 'lexml_zip');
  }

  throw new Error('Formato não suportado para importação estruturada. Utilize .zip ou .xml LexML.');
}

function normalizeBillNumber(raw?: string): string | undefined {
  if (!raw) return undefined;
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return undefined;
  return String(parseInt(digits, 10));
}

function normalizeEmentaForComparison(text?: string): string {
  return (text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function extractBillIdentityFromInitialText(initialText: string): {
  sigla?: string;
  numero?: string;
  ano?: string;
} {
  const firstLines = initialText.split(/\r?\n/).slice(0, 4).join(' ');
  const m = firstLines.match(
    /\b(PROJETO DE LEI COMPLEMENTAR|PROJETO DE LEI|MEDIDA PROVIS[ÓO]RIA|PROPOSTA DE EMENDA [ÀA] CONSTITUI[ÇC][ÃA]O|DECRETO LEGISLATIVO|RESOLU[ÇC][ÃA]O)\s*(?:N[º°o\.]?\s*([\d.]+)\s*(?:,\s*)?(?:DE\s+|\/)?(\d{4}))/i
  );
  if (!m) return {};
  const kind = m[1].toUpperCase();
  const sigla = kind.includes('COMPLEMENTAR')
    ? 'PLP'
    : kind.includes('MEDIDA')
      ? 'MPV'
      : kind.includes('CONSTITUIÇÃO') || kind.includes('CONSTITUICAO')
        ? 'PEC'
        : kind.includes('DECRETO')
          ? 'PDL'
          : kind.includes('RESOLU')
            ? 'PRS'
            : 'PL';
  return {
    sigla,
    numero: normalizeBillNumber(m[2]),
    ano: m[3],
  };
}

/**
 * Compara os metadados da proposição-alvo de uma emenda ETA com o texto inicial carregado,
 * emitindo aviso apenas quando houver divergência real (tratando zeros à esquerda e minutas não numeradas).
 */
export function checkPropositionCompatibility(
  initialMeta: PropositionMetadata | undefined,
  initialText: string,
  amendment: StructuredAmendmentData
): string | null {
  const target = amendment.targetProposition;
  if (!target) return null;

  const amendNum = normalizeBillNumber(target.numero);
  const amendAno = target.ano?.trim();
  const amendSigla = target.sigla?.trim().toUpperCase();

  let initNum = normalizeBillNumber(initialMeta?.numero);
  let initAno = initialMeta?.ano?.trim();
  let initSigla = initialMeta?.sigla?.trim().toUpperCase();

  if (!initNum || !initAno) {
    const parsedFromText = extractBillIdentityFromInitialText(initialText);
    initNum = initNum ?? parsedFromText.numero;
    initAno = initAno ?? parsedFromText.ano;
    initSigla = initSigla ?? parsedFromText.sigla;
  }

  if (initNum && initAno && amendNum && amendAno) {
    const sameNumber = initNum === amendNum && initAno === amendAno;
    const sameSigla = !initSigla || !amendSigla || initSigla === amendSigla;
    if (!sameNumber || !sameSigla) {
      const amendLabel = [amendSigla, `${amendNum}/${amendAno}`].filter(Boolean).join(' ');
      const initLabel = [initSigla, `${initNum}/${initAno}`].filter(Boolean).join(' ');
      return `Divergência de proposição: a emenda aponta para "${amendLabel}", mas o texto inicial indica "${initLabel}".`;
    }
    return null;
  }

  // Minuta inicial ainda não numerada (ex.: LEXML_URN_ID): compara a ementa quando ambas existem
  const normInitEmenta = normalizeEmentaForComparison(initialMeta?.ementa);
  const normAmendEmenta = normalizeEmentaForComparison(target.ementa);
  if (normInitEmenta && normAmendEmenta && normInitEmenta !== normAmendEmenta) {
    return `Atenção: a ementa referenciada na emenda ("${target.ementa}") difere da ementa da minuta inicial carregada.`;
  }

  return null;
}
