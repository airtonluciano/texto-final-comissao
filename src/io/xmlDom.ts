export interface XmlText {
  kind: 'text';
  text: string;
}

export interface XmlElement {
  kind: 'element';
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}

export type XmlNode = XmlElement | XmlText;

const HTML_ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ordm: 'º',
  ordf: 'ª',
  sect: '§',
  ndash: '–',
  mdash: '—',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  laquo: '«',
  raquo: '»',
  ccedil: 'ç',
  Ccedil: 'Ç',
  aacute: 'á',
  Aacute: 'Á',
  agrave: 'à',
  Agrave: 'À',
  acirc: 'â',
  Acirc: 'Â',
  atilde: 'ã',
  Atilde: 'Ã',
  eacute: 'é',
  Eacute: 'É',
  ecirc: 'ê',
  Ecirc: 'Ê',
  iacute: 'í',
  Iacute: 'Í',
  oacute: 'ó',
  Oacute: 'Ó',
  ocirc: 'ô',
  Ocirc: 'Ô',
  otilde: 'õ',
  Otilde: 'Õ',
  uacute: 'ú',
  Uacute: 'Ú',
  uuml: 'ü',
  Uuml: 'Ü',
  deg: '°',
};

export function decodeXmlEntities(str: string): string {
  return str.replace(/&([a-zA-Z]+|#x[0-9a-fA-F]+|#\d+);/g, (full, entity: string) => {
    if (entity in HTML_ENTITY_MAP) {
      return HTML_ENTITY_MAP[entity];
    }
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = parseInt(entity.slice(2), 16);
      return Number.isNaN(code) ? full : String.fromCodePoint(code);
    }
    if (entity.startsWith('#')) {
      const code = parseInt(entity.slice(1), 10);
      return Number.isNaN(code) ? full : String.fromCodePoint(code);
    }
    return full;
  });
}

export function localTagName(tag: string): string {
  const colonIdx = tag.indexOf(':');
  return colonIdx >= 0 ? tag.slice(colonIdx + 1) : tag;
}

function parseAttributes(attrRaw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRegex.exec(attrRaw)) !== null) {
    const val = m[2] !== undefined ? m[2] : (m[3] ?? '');
    attrs[m[1]] = decodeXmlEntities(val);
  }
  return attrs;
}

/**
 * Parser XML puro em TypeScript (funciona em navegador e Node sem dependências externas).
 */
export function parseXml(xmlString: string): XmlElement | null {
  const root: XmlElement = { kind: 'element', tag: '__root__', attrs: {}, children: [] };
  const stack: XmlElement[] = [root];

  const len = xmlString.length;
  let pos = 0;

  while (pos < len) {
    const ltIdx = xmlString.indexOf('<', pos);
    if (ltIdx === -1) {
      const tail = xmlString.slice(pos);
      if (tail) {
        stack[stack.length - 1].children.push({
          kind: 'text',
          text: decodeXmlEntities(tail),
        });
      }
      break;
    }

    if (ltIdx > pos) {
      const textChunk = xmlString.slice(pos, ltIdx);
      stack[stack.length - 1].children.push({
        kind: 'text',
        text: decodeXmlEntities(textChunk),
      });
    }

    // Comentário XML <!-- ... -->
    if (xmlString.startsWith('<!--', ltIdx)) {
      const endComment = xmlString.indexOf('-->', ltIdx + 4);
      pos = endComment === -1 ? len : endComment + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (xmlString.startsWith('<![CDATA[', ltIdx)) {
      const endCdata = xmlString.indexOf(']]>', ltIdx + 9);
      const cdataText =
        endCdata === -1 ? xmlString.slice(ltIdx + 9) : xmlString.slice(ltIdx + 9, endCdata);
      stack[stack.length - 1].children.push({ kind: 'text', text: cdataText });
      pos = endCdata === -1 ? len : endCdata + 3;
      continue;
    }

    // Declaração <?...?> ou <!DOCTYPE ...>
    if (xmlString.startsWith('<?', ltIdx)) {
      const endPi = xmlString.indexOf('?>', ltIdx + 2);
      pos = endPi === -1 ? len : endPi + 2;
      continue;
    }
    if (xmlString.startsWith('<!', ltIdx)) {
      const endDecl = xmlString.indexOf('>', ltIdx + 2);
      pos = endDecl === -1 ? len : endDecl + 1;
      continue;
    }

    // Localiza ">" respeitando aspas em atributos
    let gtIdx = ltIdx + 1;
    let inQuote: '"' | "'" | null = null;
    while (gtIdx < len) {
      const ch = xmlString[gtIdx];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        break;
      }
      gtIdx += 1;
    }
    if (gtIdx >= len) break;

    const tagContent = xmlString.slice(ltIdx + 1, gtIdx).trim();
    pos = gtIdx + 1;
    if (!tagContent) continue;

    // Tag de fechamento </Tag>
    if (tagContent.startsWith('/')) {
      const closeName = tagContent.slice(1).trim();
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === closeName || localTagName(stack[i].tag) === localTagName(closeName)) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const selfClosing = tagContent.endsWith('/');
    const body = selfClosing ? tagContent.slice(0, -1).trim() : tagContent;
    const spaceMatch = body.match(/^([^\s/]+)([\s\S]*)$/);
    if (!spaceMatch) continue;

    const tagName = spaceMatch[1];
    const attrs = parseAttributes(spaceMatch[2] ?? '');
    const elem: XmlElement = { kind: 'element', tag: tagName, attrs, children: [] };
    stack[stack.length - 1].children.push(elem);

    if (!selfClosing) {
      stack.push(elem);
    }
  }

  return root.children.find((c): c is XmlElement => c.kind === 'element') ?? null;
}

export function findChild(elem: XmlElement, localName: string): XmlElement | undefined {
  return elem.children.find(
    (c): c is XmlElement => c.kind === 'element' && localTagName(c.tag) === localName
  );
}

export function findChildren(elem: XmlElement, localName?: string): XmlElement[] {
  return elem.children.filter(
    (c): c is XmlElement =>
      c.kind === 'element' && (!localName || localTagName(c.tag) === localName)
  );
}

export function findDescendants(elem: XmlElement, localName: string): XmlElement[] {
  const out: XmlElement[] = [];
  const walk = (node: XmlElement) => {
    for (const child of node.children) {
      if (child.kind !== 'element') continue;
      if (localTagName(child.tag) === localName) {
        out.push(child);
      }
      walk(child);
    }
  };
  walk(elem);
  return out;
}

export function getTextContent(
  node: XmlNode,
  options: { renderOmissis?: boolean } = {}
): string {
  if (node.kind === 'text') return node.text;
  if (localTagName(node.tag) === 'Omissis') {
    return options.renderOmissis
      ? '................................................................................'
      : '';
  }
  return node.children.map((c) => getTextContent(c, options)).join('');
}

/**
 * Converte trechos HTML vindos de <ComandoEmendaTextoLivre> ou <Justificativa>
 * em linhas limpas preservando integralmente todas as palavras e pontuações.
 */
export function htmlSnippetToPlainLines(html: string): string {
  if (!html) return '';
  const withNewlines = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<\/?(?:b|strong|i|em|u|span|a|p|div|ul|ol|li|h[1-6]|table|tr|td|th)\b[^>]*>/gi, '');

  const decoded = decodeXmlEntities(withNewlines);
  return decoded
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\t ]+|[\t ]+$/g, ''))
    .filter((line, idx, arr) => {
      if (line.length > 0) return true;
      // Preserva no máximo 1 linha vazia entre blocos não vazios
      return idx > 0 && idx < arr.length - 1 && arr[idx - 1].length > 0;
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
