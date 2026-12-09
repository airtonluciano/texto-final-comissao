import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { parseLegislativeText } from '../src/core/ast/parser';
import {
  extractTextFromDocxXml,
  stripNonSubstantiveBillTail,
} from '../src/io/docxImport';
import { exportAstToDocxBlob } from '../src/io/docxExport';

describe('Importação e Exportação DOCX', () => {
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

  it('exporta .docx usando fonte Arial nos runs e no estilo padrão (sem Calibri)', async () => {
    const sample = `PROJETO DE LEI Nº 1.799, DE 2025

Dispõe sobre normas procedimentais.

O CONGRESSO NACIONAL decreta:

Art. 1º Esta Lei entra em vigor na data de sua publicação.`;

    const blob = await exportAstToDocxBlob(parseLegislativeText(sample));
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const documentXml = await zip.file('word/document.xml')!.async('string');
    const stylesXml = await zip.file('word/styles.xml')!.async('string');

    expect(documentXml).toContain('Arial');
    expect(stylesXml).toContain('Arial');
    expect(documentXml).not.toContain('Calibri');
    expect(stylesXml).not.toContain('Calibri');
  });

  it('descarta JUSTIFICAÇÃO e tudo após na importação do texto inicial mantendo texto substantivo íntegro', () => {
    const fullBill = `PROJETO DE LEI Nº 1.799, DE 2025

Institui diretrizes gerais.

O CONGRESSO NACIONAL decreta:

Art. 1º Ficam estabelecidas diretrizes gerais.

Art. 2º Esta Lei entra em vigor na data de sua publicação.

JUSTIFICAÇÃO

O presente projeto visa atender demanda antiga da sociedade.
Sala das Sessões, em 10 de maio de 2025.
Deputado Fulano de Tal

LEGISLAÇÃO CITADA
Lei nº 9.999, de 2000`;

    const res = stripNonSubstantiveBillTail(fullBill);
    expect(res.discardedHeading).toBe('JUSTIFICAÇÃO');
    expect(res.discardedLinesCount).toBe(6);
    expect(res.text).toBe(`PROJETO DE LEI Nº 1.799, DE 2025

Institui diretrizes gerais.

O CONGRESSO NACIONAL decreta:

Art. 1º Ficam estabelecidas diretrizes gerais.

Art. 2º Esta Lei entra em vigor na data de sua publicação.`);
  });

  it('reconhece variantes Justificativa:, EXPOSIÇÃO DE MOTIVOS, LEGISLAÇÃO CITADA e cabeçalho inline após artigos', () => {
    const withExposicao = `PROJETO DE LEI Nº 10, DE 2026

Ementa.

O CONGRESSO NACIONAL decreta:

Art. 1º Regra única.

EXPOSIÇÃO DE MOTIVOS
Texto explicativo.`;
    expect(stripNonSubstantiveBillTail(withExposicao).discardedHeading).toBe(
      'EXPOSIÇÃO DE MOTIVOS'
    );
    expect(stripNonSubstantiveBillTail(withExposicao).text).not.toContain('Texto explicativo');

    const withLegCitada = `PROJETO DE LEI Nº 10, DE 2026

Art. 1º Regra única.

LEGISLAÇÃO CITADA
Art. 5º da Constituição Federal.`;
    expect(stripNonSubstantiveBillTail(withLegCitada).discardedHeading).toBe(
      'LEGISLAÇÃO CITADA'
    );
    expect(stripNonSubstantiveBillTail(withLegCitada).text).not.toContain('Constituição Federal');

    const withInlineJust = `PROJETO DE LEI Nº 10, DE 2026

Art. 1º Regra única.

Justificativa: O presente projeto dispõe sobre medidas urgentes.`;
    const inlineRes = stripNonSubstantiveBillTail(withInlineJust);
    expect(inlineRes.discardedHeading).toBe('Justificativa');
    expect(inlineRes.text).toBe('PROJETO DE LEI Nº 10, DE 2026\n\nArt. 1º Regra única.');
  });

  it('preserva integralmente artigo que menciona "justificação" no meio do texto', () => {
    const billWithWordInArticle = `PROJETO DE LEI Nº 10, DE 2026

Dispõe sobre processo administrativo.

O CONGRESSO NACIONAL decreta:

Art. 1º O requerimento será instruído com justificação técnica e documentos.

Art. 2º Esta Lei entra em vigor na data de sua publicação.`;

    const res = stripNonSubstantiveBillTail(billWithWordInArticle);
    expect(res.discardedHeading).toBeUndefined();
    expect(res.discardedLinesCount).toBe(0);
    expect(res.text).toBe(billWithWordInArticle);
  });
});
