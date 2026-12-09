function indexOfBytes(haystack: Uint8Array, needle: Uint8Array, fromIndex = 0): number {
  const limit = haystack.length - needle.length;
  for (let i = fromIndex; i <= limit; i++) {
    let matched = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

async function inflateBytes(raw: Uint8Array, format: 'deflate' | 'deflate-raw'): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream não está disponível neste ambiente.');
  }
  const ds = new DecompressionStream(format);
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  void writer.write(copy).then(() => writer.close());
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function tryDecompressPdfStream(
  raw: Uint8Array,
  expectsFlate: boolean
): Promise<Uint8Array> {
  const looksZlib =
    raw.length >= 2 &&
    raw[0] === 0x78 &&
    (raw[1] === 0x01 || raw[1] === 0x5e || raw[1] === 0x9c || raw[1] === 0xda);

  if (expectsFlate || looksZlib) {
    try {
      return await inflateBytes(raw, 'deflate');
    } catch {
      try {
        return await inflateBytes(raw, 'deflate-raw');
      } catch {
        return raw;
      }
    }
  }
  return raw;
}

function extractEmbeddedFilename(latin1: string): string {
  const match =
    latin1.match(/\/UF\s*\(([^)]+\.xml)\)/i) ??
    latin1.match(/\/F\s*\(([^)]+\.xml)\)/i) ??
    latin1.match(/\/Desc\s*\(([^)]+\.xml)\)/i);
  return match ? match[1] : 'emenda.xml';
}

function extractStreamCandidates(
  bytes: Uint8Array,
  latin1: string
): Array<{ dictPrefix: string; rawStream: Uint8Array; isEmbeddedDict: boolean }> {
  const endstreamBytes = new Uint8Array([
    101, 110, 100, 115, 116, 114, 101, 97, 109,
  ]); // "endstream"
  const streamKeywordRegex = /stream(?:\r\n|\n|\r)/g;
  const candidates: Array<{ dictPrefix: string; rawStream: Uint8Array; isEmbeddedDict: boolean }> = [];

  let m: RegExpExecArray | null;
  while ((m = streamKeywordRegex.exec(latin1)) !== null) {
    const streamStart = m.index + m[0].length;
    const prefixStart = Math.max(0, m.index - 600);
    const dictRaw = latin1.slice(prefixStart, m.index);
    const lastDictIdx = dictRaw.lastIndexOf('<<');
    const dictPrefix = lastDictIdx >= 0 ? dictRaw.slice(lastDictIdx) : dictRaw;

    const isEmbeddedDict =
      /\/EmbeddedFile\b/i.test(dictPrefix) ||
      /\/Subtype\s*\/(?:text|application)(?:#2f|\/)xml/i.test(dictPrefix);

    let rawStream: Uint8Array | null = null;
    const lenMatch = dictPrefix.match(/\/Length\s+(\d+)\b/);
    if (lenMatch) {
      const declaredLen = parseInt(lenMatch[1], 10);
      const afterPos = streamStart + declaredLen;
      if (afterPos > streamStart && afterPos <= bytes.length) {
        const trailing = latin1.slice(afterPos, Math.min(bytes.length, afterPos + 16));
        if (/^(?:\r\n|\n|\r)?endstream/.test(trailing)) {
          rawStream = bytes.subarray(streamStart, afterPos);
        }
      }
    }

    if (!rawStream) {
      const endPos = indexOfBytes(bytes, endstreamBytes, streamStart);
      if (endPos === -1) continue;
      let streamEnd = endPos;
      if (streamEnd >= 2 && bytes[streamEnd - 2] === 13 && bytes[streamEnd - 1] === 10) {
        streamEnd -= 2;
      } else if (streamEnd >= 1 && (bytes[streamEnd - 1] === 10 || bytes[streamEnd - 1] === 13)) {
        streamEnd -= 1;
      }
      rawStream = bytes.subarray(streamStart, streamEnd);
    }

    candidates.push({ dictPrefix, rawStream, isEmbeddedDict });
  }

  return candidates;
}

/**
 * Extrai o XML estruturado (`emenda.xml` ou `<LexML>`) embutido em arquivos PDF
 * gerados pelo Editor de Emendas (ETA / Apache FOP) diretamente no navegador, 100% offline.
 */
export async function extractEmbeddedXmlFromPdf(
  buffer: ArrayBuffer
): Promise<{ filename: string; xml: string } | null> {
  const bytes = new Uint8Array(buffer);
  const latin1 = new TextDecoder('latin1').decode(bytes);
  const utf8 = new TextDecoder('utf-8');
  const filename = extractEmbeddedFilename(latin1);

  const candidates = extractStreamCandidates(bytes, latin1);
  // Ordena priorizando streams marcados como EmbeddedFile / text#2fxml
  const ordered = [
    ...candidates.filter((c) => c.isEmbeddedDict),
    ...candidates.filter((c) => !c.isEmbeddedDict),
  ];

  for (const cand of ordered) {
    const expectsFlate = /\/FlateDecode\b/i.test(cand.dictPrefix);
    const decodedBytes = await tryDecompressPdfStream(cand.rawStream, expectsFlate);
    const text = utf8.decode(decodedBytes).trim();
    if (
      text.includes('<Emenda') ||
      text.includes('<LexML') ||
      text.includes('<Proposicao')
    ) {
      return { filename, xml: text };
    }
  }

  return null;
}
