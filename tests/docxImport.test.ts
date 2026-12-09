import { describe, expect, it } from 'vitest';
import { extractTextFromDocxXml } from '../src/io/docxImport';

describe('Importação DOCX com preservação de <w:caps/> (Todas em Maiúsculas)', () => {
  it('converte para maiúsculas runs com <w:caps/> mantendo texto normal preservado', () => {
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p>
            <w:r>
              <w:rPr><w:caps/></w:rPr>
              <w:t>Projeto de Lei Nº 2.511, DE 2019</w:t>
            </w:r>
          </w:p>
          <w:p>
            <w:r>
              <w:t>Art. 1º Esta Lei dispõe sobre preservação ambiental &amp; proteção.</w:t>
            </w:r>
          </w:p>
        </w:body>
      </w:document>`;

    const text = extractTextFromDocxXml(documentXml);
    const lines = text.split('\n');
    expect(lines[0]).toBe('PROJETO DE LEI Nº 2.511, DE 2019');
    expect(lines[1]).toBe('Art. 1º Esta Lei dispõe sobre preservação ambiental & proteção.');
  });

  it('resolve <w:caps/> herdado de styles.xml (basedOn) e respeita override <w:caps w:val="0"/>', () => {
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:style w:type="paragraph" w:styleId="BaseCaps">
          <w:rPr><w:caps w:val="1"/></w:rPr>
        </w:style>
        <w:style w:type="paragraph" w:styleId="EpigrafeEstilo">
          <w:basedOn w:val="BaseCaps"/>
        </w:style>
      </w:styles>`;

    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p>
            <w:pPr><w:pStyle w:val="EpigrafeEstilo"/></w:pPr>
            <w:r><w:t>Projeto de Lei Complementar nº 95</w:t></w:r>
            <w:r>
              <w:rPr><w:caps w:val="0"/></w:rPr>
              <w:t> (Texto Misto)</w:t>
            </w:r>
          </w:p>
        </w:body>
      </w:document>`;

    const text = extractTextFromDocxXml(documentXml, stylesXml);
    expect(text).toBe('PROJETO DE LEI COMPLEMENTAR Nº 95 (Texto Misto)');
  });
});
