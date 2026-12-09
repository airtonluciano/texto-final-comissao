import {
  AmendmentInput,
  StructuredAmendmentData,
  StructuredDeviceInstruction,
} from '../core/ast/types';
import { findVerbatimSpan } from '../core/verbatim/verbatimLock';
import { extractEmbeddedXmlFromPdf } from './pdfEmbeddedXml';
import {
  XmlElement,
  findChild,
  findChildren,
  findDescendants,
  getTextContent,
  htmlSnippetToPlainLines,
  localTagName,
  parseXml,
} from './xmlDom';

function collectAnchorUrns(elem: XmlElement): string[] | undefined {
  const urns: string[] = [];
  for (const a of findDescendants(elem, 'a')) {
    const href = a.attrs.href ?? a.attrs['xlink:href'];
    if (href && !urns.includes(href)) urns.push(href);
  }
  for (const s of findDescendants(elem, 'span')) {
    const href = s.attrs['xlink:href'] ?? s.attrs.href;
    if (href && !urns.includes(href)) urns.push(href);
  }
  return urns.length > 0 ? urns : undefined;
}

function serializeAddedLexmlElement(deviceEl: XmlElement): {
  lexmlType: string;
  newLexmlId?: string;
  label: string;
  text: string;
  externalRefUrns?: string[];
} {
  const lexmlType = localTagName(deviceEl.tag);
  const newLexmlId = deviceEl.attrs.id;
  const rotuloEl = findChild(deviceEl, 'Rotulo');
  const label = rotuloEl ? getTextContent(rotuloEl).replace(/\s+/g, ' ').trim() : '';

  const lines: string[] = [];
  const caputEl = findChild(deviceEl, 'Caput');

  if (caputEl) {
    const pTexts = findChildren(caputEl, 'p')
      .map((p) => getTextContent(p, { renderOmissis: true }).replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const body = pTexts.join(' ');
    lines.push(label ? `${label} ${body}`.trim() : body);

    for (const c of findChildren(caputEl)) {
      const cTag = localTagName(c.tag);
      if (cTag === 'p' || cTag === 'Rotulo') continue;
      lines.push(serializeAddedLexmlElement(c).text);
    }
  } else {
    const pTexts = findChildren(deviceEl, 'p')
      .map((p) => getTextContent(p, { renderOmissis: true }).replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const textoEl = findChild(deviceEl, 'Texto');
    const body = textoEl
      ? getTextContent(textoEl, { renderOmissis: true }).replace(/\s+/g, ' ').trim()
      : pTexts.join(' ');
    lines.push(label ? `${label} ${body}`.trim() : body);
  }

  for (const child of findChildren(deviceEl)) {
    const tag = localTagName(child.tag);
    if (tag === 'Rotulo' || tag === 'Caput' || tag === 'p' || tag === 'Texto') continue;
    lines.push(serializeAddedLexmlElement(child).text);
  }

  return {
    lexmlType,
    newLexmlId,
    label,
    text: lines.filter(Boolean).join('\n'),
    externalRefUrns: collectAnchorUrns(deviceEl),
  };
}

function serializeComandoEmenda(comandoEmendaEl?: XmlElement): {
  rawText: string;
  cabecalhos: string[];
} {
  if (!comandoEmendaEl) return { rawText: '', cabecalhos: [] };
  const items = findChildren(comandoEmendaEl, 'ItemComandoEmenda');
  const blocks: string[] = [];
  const cabecalhos: string[] = [];

  for (const item of items) {
    const cabEl = findChild(item, 'Cabecalho');
    const citEl = findChild(item, 'Citacao');
    const itemLines: string[] = [];

    if (cabEl) {
      const cabText = getTextContent(cabEl, { renderOmissis: true })
        .replace(/\s+/g, ' ')
        .trim();
      if (cabText) {
        cabecalhos.push(cabText);
        itemLines.push(cabText);
      }
    }

    if (citEl) {
      const pList = findChildren(citEl, 'p');
      if (pList.length > 0) {
        for (const p of pList) {
          const line = getTextContent(p, { renderOmissis: true })
            .replace(/\s+/g, ' ')
            .trim();
          if (line) itemLines.push(line);
        }
      } else {
        const fallbackCit = getTextContent(citEl, { renderOmissis: true }).trim();
        if (fallbackCit) itemLines.push(fallbackCit);
      }
    }

    if (itemLines.length > 0) {
      blocks.push(itemLines.join('\n'));
    }
  }

  return { rawText: blocks.join('\n\n'), cabecalhos };
}

/**
 * Converte XML oficial de emenda do Editor de Emendas (ETA / `<Emenda>`) em `AmendmentInput`,
 * descartando `<Justificativa>` e preservando 100% verbatim o comando/dispositivos.
 */
export function parseEtaAmendmentXml(
  xmlString: string,
  sourceFormat: 'eta_pdf' | 'eta_xml',
  fallbackLabel?: string
): AmendmentInput {
  const root = parseXml(xmlString);
  if (!root || localTagName(root.tag) !== 'Emenda') {
    throw new Error('XML inválido: elemento raiz <Emenda> não encontrado.');
  }

  const metadados = findChild(root, 'Metadados');
  const modoRaw = findChild(metadados ?? root, 'ModoEdicao');
  const modoText = modoRaw ? getTextContent(modoRaw).trim() : '';
  const editMode: StructuredAmendmentData['editMode'] =
    modoText === 'emenda' ||
    modoText === 'emendaTextoLivre' ||
    modoText === 'substituicaoTermo'
      ? modoText
      : 'unknown';

  const propEl = findChild(root, 'Proposicao');
  const targetProposition = propEl
    ? {
        urn: propEl.attrs.urn,
        sigla: propEl.attrs.sigla,
        numero: propEl.attrs.numero,
        ano: propEl.attrs.ano,
        ementa: propEl.attrs.ementa,
      }
    : undefined;

  const colEl = findChild(root, 'ColegiadoApreciador');
  const commissionAcronym = colEl?.attrs.siglaComissao?.trim() || undefined;

  const epigEl = findChild(root, 'Epigrafe');
  const epigrafeTexto = epigEl?.attrs.texto?.replace(/\s+/g, ' ').trim();
  const epigrafeComplemento = epigEl?.attrs.complemento?.replace(/\s+/g, ' ').trim();

  const autoriaEl = findChild(root, 'Autoria');
  const parlEl = autoriaEl ? findChild(autoriaEl, 'Parlamentar') : undefined;
  const authorName = parlEl?.attrs.nome?.trim() || undefined;
  const authorParty = parlEl?.attrs.siglaPartido?.trim() || undefined;
  const authorState = parlEl?.attrs.siglaUF?.trim() || undefined;
  const authorTreatment = parlEl?.attrs.tratamento?.trim() || '';

  const compEl = findChild(root, 'Componente');
  const dispEl = compEl ? findChild(compEl, 'Dispositivos') : undefined;

  const instructions: StructuredDeviceInstruction[] = [];
  if (dispEl) {
    for (const child of findChildren(dispEl)) {
      const tag = localTagName(child.tag);
      if (tag === 'DispositivoModificado') {
        const textoEl = findChild(child, 'Texto') ?? findChild(child, 'p') ?? child;
        const text = getTextContent(textoEl, { renderOmissis: true })
          .replace(/\s+/g, ' ')
          .trim();
        instructions.push({
          kind: 'modify',
          lexmlType: child.attrs.tipo,
          targetLexmlId: child.attrs.id,
          label: (child.attrs.rotulo ?? '').trim(),
          text,
          externalRefUrns: collectAnchorUrns(textoEl),
        });
      } else if (tag === 'DispositivoAdicionado') {
        const addedEl = findChildren(child)[0];
        if (!addedEl) continue;
        const ser = serializeAddedLexmlElement(addedEl);
        instructions.push({
          kind: 'add',
          lexmlType: ser.lexmlType,
          afterSiblingLexmlId: child.attrs.idIrmaoAnterior,
          beforeSiblingLexmlId: child.attrs.idIrmaoPosterior,
          parentLexmlId: child.attrs.idPai,
          newLexmlId: ser.newLexmlId,
          label: ser.label,
          text: ser.text,
          externalRefUrns: ser.externalRefUrns,
        });
      } else if (tag === 'DispositivoSuprimido') {
        instructions.push({
          kind: 'delete',
          lexmlType: child.attrs.tipo,
          targetLexmlId: child.attrs.id,
          label: (child.attrs.rotulo ?? '').trim(),
          text: '',
          existsInModifiedNorm:
            child.attrs.existeNaNormaAlterada === undefined
              ? undefined
              : child.attrs.existeNaNormaAlterada === 'true',
        });
      }
    }
  }

  // Substituição de termo (<SubstituicaoTermo>)
  let termReplacement: StructuredAmendmentData['termReplacement'];
  const subTermEl =
    findDescendants(root, 'SubstituicaoTermo')[0] ??
    findDescendants(root, 'substituicaoTermo')[0];
  if (subTermEl) {
    const fromTerm =
      subTermEl.attrs.termo ??
      subTermEl.attrs.termoSubstituido ??
      (findChild(subTermEl, 'TermoSubstituido')
        ? getTextContent(findChild(subTermEl, 'TermoSubstituido')!).trim()
        : '');
    const toTerm =
      subTermEl.attrs.novoTermo ??
      (findChild(subTermEl, 'NovoTermo')
        ? getTextContent(findChild(subTermEl, 'NovoTermo')!).trim()
        : '');
    if (fromTerm) {
      termReplacement = { fromTerm, toTerm };
    }
  }

  const comandoEmendaEl = findChild(root, 'ComandoEmenda');
  const comandoLivreEl = findChild(root, 'ComandoEmendaTextoLivre');

  const { rawText: comandoRawText, cabecalhos } = serializeComandoEmenda(comandoEmendaEl);
  const livreText = comandoLivreEl
    ? htmlSnippetToPlainLines(getTextContent(comandoLivreEl))
    : '';

  let rawText = comandoRawText || livreText;

  // Garante que todos os textos das instruções estruturadas estejam literalmente contidos em rawText
  // para auditoria integral pela Trava Verbatim
  const missingTexts: string[] = [];
  for (const instr of instructions) {
    if ((instr.kind === 'modify' || instr.kind === 'add') && instr.text.trim()) {
      if (!rawText || !findVerbatimSpan(rawText, instr.text)) {
        missingTexts.push(instr.text);
      }
    }
  }
  if (missingTexts.length > 0) {
    rawText = [rawText, ...missingTexts].filter(Boolean).join('\n\n');
  }

  const authorBadge = authorName
    ? `${authorTreatment ? `${authorTreatment} ` : ''}${authorName}${authorParty ? ` (${authorParty}${authorState ? `/${authorState}` : ''})` : ''}`
    : '';

  const baseLabel =
    epigrafeTexto && !/^EMENDA N[º°o\.]?$/i.test(epigrafeTexto)
      ? epigrafeTexto
      : fallbackLabel || epigrafeTexto || 'Emenda ETA';

  const label = authorBadge
    ? `${baseLabel} — ${authorBadge}`
    : baseLabel;

  const resolvedMode: StructuredAmendmentData['editMode'] =
    instructions.length > 0
      ? 'emenda'
      : termReplacement
        ? 'substituicaoTermo'
        : livreText
          ? 'emendaTextoLivre'
          : editMode;

  const structured: StructuredAmendmentData = {
    sourceFormat,
    editMode: resolvedMode,
    epigrafeTexto,
    epigrafeComplemento,
    authorName,
    authorParty,
    authorState,
    commissionAcronym,
    targetProposition,
    commandSummary: cabecalhos.join(' ') || undefined,
    instructions,
    termReplacement,
  };

  return {
    id: `amend_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    label,
    rawText,
    structured,
  };
}

/**
 * Importa arquivo de emenda `.pdf` (extraindo `emenda.xml` embutido) ou `.xml` (`<Emenda>`)
 * 100% no navegador.
 */
export async function importEtaAmendmentFile(file: File): Promise<AmendmentInput> {
  const lower = file.name.toLowerCase();
  const baseName = file.name.replace(/\.(emenda\.)?(pdf|xml)$/i, '');

  if (lower.endsWith('.xml')) {
    const xmlText = await file.text();
    const parsed = parseEtaAmendmentXml(xmlText, 'eta_xml', baseName);
    if (parsed.structured) parsed.structured.sourceFilename = file.name;
    return parsed;
  }

  if (lower.endsWith('.pdf')) {
    const buffer = await file.arrayBuffer();
    const embedded = await extractEmbeddedXmlFromPdf(buffer);
    if (!embedded) {
      throw new Error(
        `O PDF "${file.name}" não contém XML estruturado embutido (emenda.xml do Editor de Emendas).`
      );
    }
    const parsed = parseEtaAmendmentXml(embedded.xml, 'eta_pdf', baseName);
    if (parsed.structured) parsed.structured.sourceFilename = embedded.filename;
    return parsed;
  }

  throw new Error('Formato não suportado para importação estruturada de emenda.');
}
