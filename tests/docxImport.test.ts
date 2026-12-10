import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { formatLegislativeRuns } from '../src/core/ast/inlineFormatting';
import { flattenAst, parseLegislativeText } from '../src/core/ast/parser';
import { formatNodeLine } from '../src/core/ast/serializer';
import {
  extractTextFromDocxXml,
  readTextOrDocxFile,
  stripNonSubstantiveBillTail,
} from '../src/io/docxImport';
import { exportAstToDocxBlob } from '../src/io/docxExport';
import { findChild, findChildren, getTextContent, parseXml } from '../src/io/xmlDom';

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

  it('materializa alíneas de numeração automática do Word reiniciando em a) entre incisos e gera AST sem texto_livre', () => {
    const numberingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:abstractNum w:abstractNumId="0">
          <w:lvl w:ilvl="0">
            <w:start w:val="1"/>
            <w:numFmt w:val="lowerLetter"/>
            <w:lvlText w:val="%1)"/>
          </w:lvl>
        </w:abstractNum>
        <w:abstractNum w:abstractNumId="1">
          <w:lvl w:ilvl="0">
            <w:start w:val="1"/>
            <w:numFmt w:val="lowerLetter"/>
            <w:lvlText w:val="%1)"/>
          </w:lvl>
        </w:abstractNum>
        <w:abstractNum w:abstractNumId="2">
          <w:lvl w:ilvl="0">
            <w:start w:val="1"/>
            <w:numFmt w:val="lowerLetter"/>
            <w:lvlText w:val="%1)"/>
          </w:lvl>
        </w:abstractNum>
        <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
        <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
        <w:num w:numId="3"><w:abstractNumId w:val="2"/></w:num>
      </w:numbering>`;

    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:r><w:t>Art. 6º Constituem eixos estruturantes:</w:t></w:r></w:p>
          <w:p><w:r><w:t>I – governança para a aprendizagem, por meio de:</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>fomento de rede nacional;</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>apoio à formulação de diagnósticos;</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>sistematização de dados.</w:t></w:r></w:p>
          <w:p><w:r><w:t>II – desenvolvimento profissional, por meio de:</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>formação continuada;</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>promoção da intersetorialidade.</w:t></w:r></w:p>
          <w:p><w:r><w:t>III – organização curricular, por meio de:</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>identificação de prioridades;</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>pesquisas aplicadas.</w:t></w:r></w:p>
          <w:p><w:r><w:t>Art. 7º Esta Lei entra em vigor na data de sua publicação.</w:t></w:r></w:p>
        </w:body>
      </w:document>`;

    const text = extractTextFromDocxXml(documentXml, undefined, numberingXml);
    expect(text).toBe([
      'Art. 6º Constituem eixos estruturantes:',
      'I – governança para a aprendizagem, por meio de:',
      'a) fomento de rede nacional;',
      'b) apoio à formulação de diagnósticos;',
      'c) sistematização de dados.',
      'II – desenvolvimento profissional, por meio de:',
      'a) formação continuada;',
      'b) promoção da intersetorialidade.',
      'III – organização curricular, por meio de:',
      'a) identificação de prioridades;',
      'b) pesquisas aplicadas.',
      'Art. 7º Esta Lei entra em vigor na data de sua publicação.',
    ].join('\n'));

    const ast = parseLegislativeText(text, 'initial', 0, { assumeNormativeContext: true });
    const flat = flattenAst(ast);
    expect(flat.filter((n) => n.type === 'texto_livre')).toHaveLength(0);
    const alineas = flat.filter((n) => n.type === 'alinea');
    expect(alineas).toHaveLength(7);
    expect(alineas.map((n) => n.normalizedKey)).toEqual([
      'art.6.inc.I.ali.a',
      'art.6.inc.I.ali.b',
      'art.6.inc.I.ali.c',
      'art.6.inc.II.ali.a',
      'art.6.inc.II.ali.b',
      'art.6.inc.III.ali.a',
      'art.6.inc.III.ali.b',
    ]);
  });

  it('aplica lvlOverride e startOverride em numIds compartilhando o mesmo abstractNumId', () => {
    const numberingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:abstractNum w:abstractNumId="10">
          <w:lvl w:ilvl="0">
            <w:start w:val="1"/>
            <w:numFmt w:val="lowerLetter"/>
            <w:lvlText w:val="%1)"/>
          </w:lvl>
        </w:abstractNum>
        <w:num w:numId="1"><w:abstractNumId w:val="10"/></w:num>
        <w:num w:numId="2">
          <w:abstractNumId w:val="10"/>
          <w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>
        </w:num>
        <w:num w:numId="3">
          <w:abstractNumId w:val="10"/>
          <w:lvlOverride w:ilvl="0"><w:startOverride w:val="3"/></w:lvlOverride>
        </w:num>
      </w:numbering>`;

    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>primeiro;</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>segundo.</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>reiniciado;</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>continua.</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>terceiro;</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>quarto.</w:t></w:r></w:p>
        </w:body>
      </w:document>`;

    const text = extractTextFromDocxXml(documentXml, undefined, numberingXml);
    expect(text.split('\n')).toEqual([
      'a) primeiro;',
      'b) segundo.',
      'a) reiniciado;',
      'b) continua.',
      'c) terceiro;',
      'd) quarto.',
    ]);
  });

  it('resolve lista multinível com reinício automático, lvlRestart=0 e isLgl', () => {
    const numberingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:abstractNum w:abstractNumId="20">
          <w:lvl w:ilvl="0">
            <w:start w:val="1"/>
            <w:numFmt w:val="upperRoman"/>
            <w:lvlText w:val="%1 –"/>
          </w:lvl>
          <w:lvl w:ilvl="1">
            <w:start w:val="1"/>
            <w:numFmt w:val="lowerLetter"/>
            <w:lvlText w:val="%2)"/>
          </w:lvl>
          <w:lvl w:ilvl="2">
            <w:start w:val="1"/>
            <w:numFmt w:val="decimal"/>
            <w:lvlText w:val="%3."/>
          </w:lvl>
        </w:abstractNum>
        <w:abstractNum w:abstractNumId="21">
          <w:lvl w:ilvl="0">
            <w:start w:val="1"/>
            <w:numFmt w:val="upperRoman"/>
            <w:lvlText w:val="%1."/>
          </w:lvl>
          <w:lvl w:ilvl="1">
            <w:start w:val="1"/>
            <w:lvlRestart w:val="0"/>
            <w:numFmt w:val="decimal"/>
            <w:isLgl/>
            <w:lvlText w:val="%1.%2."/>
          </w:lvl>
        </w:abstractNum>
        <w:num w:numId="1"><w:abstractNumId w:val="20"/></w:num>
        <w:num w:numId="2"><w:abstractNumId w:val="21"/></w:num>
      </w:numbering>`;

    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>inciso um:</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>alínea um:</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="2"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>item um;</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="2"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>item dois;</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>alínea dois:</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="2"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>item reiniciado.</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>inciso dois:</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>nova alínea.</w:t></w:r></w:p>

          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>seção um</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>subitem A</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>subitem B</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>seção dois</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>subitem sem reinício</w:t></w:r></w:p>
        </w:body>
      </w:document>`;

    const text = extractTextFromDocxXml(documentXml, undefined, numberingXml);
    expect(text.split('\n')).toEqual([
      'I – inciso um:',
      'a) alínea um:',
      '1. item um;',
      '2. item dois;',
      'b) alínea dois:',
      '1. item reiniciado.',
      'II – inciso dois:',
      'a) nova alínea.',
      'I. seção um',
      '1.1. subitem A',
      '1.2. subitem B',
      'II. seção dois',
      '2.3. subitem sem reinício',
    ]);
  });

  it('resolve numPr herdado via styles.xml (basedOn e pStyle), cancela com numId=0, omite bullet e ignora parágrafo vazio', () => {
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:style w:type="paragraph" w:styleId="ListaBase">
          <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
        </w:style>
        <w:style w:type="paragraph" w:styleId="ListaFilho">
          <w:basedOn w:val="ListaBase"/>
        </w:style>
        <w:style w:type="paragraph" w:styleId="ListaCancelada">
          <w:basedOn w:val="ListaBase"/>
          <w:pPr><w:numPr><w:numId w:val="0"/></w:numPr></w:pPr>
        </w:style>
        <w:style w:type="paragraph" w:styleId="EstiloPorLvl"/>
      </w:styles>`;

    const numberingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:abstractNum w:abstractNumId="30">
          <w:lvl w:ilvl="0">
            <w:start w:val="1"/>
            <w:numFmt w:val="lowerLetter"/>
            <w:lvlText w:val="%1)"/>
          </w:lvl>
        </w:abstractNum>
        <w:abstractNum w:abstractNumId="31">
          <w:lvl w:ilvl="0">
            <w:start w:val="1"/>
            <w:numFmt w:val="decimal"/>
            <w:lvlText w:val="%1."/>
            <w:pStyle w:val="EstiloPorLvl"/>
          </w:lvl>
        </w:abstractNum>
        <w:abstractNum w:abstractNumId="32">
          <w:lvl w:ilvl="0">
            <w:start w:val="1"/>
            <w:numFmt w:val="bullet"/>
            <w:lvlText w:val="&#xF0B7;"/>
          </w:lvl>
        </w:abstractNum>
        <w:num w:numId="1"><w:abstractNumId w:val="30"/></w:num>
        <w:num w:numId="2"><w:abstractNumId w:val="31"/></w:num>
        <w:num w:numId="3"><w:abstractNumId w:val="32"/></w:num>
      </w:numbering>`;

    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:pPr><w:pStyle w:val="ListaFilho"/></w:pPr><w:r><w:t>herdado um;</w:t></w:r></w:p>
          <w:p><w:pPr><w:pStyle w:val="ListaFilho"/></w:pPr><w:r><w:t>   </w:t></w:r></w:p>
          <w:p><w:pPr><w:pStyle w:val="ListaFilho"/></w:pPr><w:r><w:t>herdado dois.</w:t></w:r></w:p>
          <w:p><w:pPr><w:pStyle w:val="ListaFilho"/><w:numPr><w:numId w:val="0"/></w:numPr></w:pPr><w:r><w:t>sem lista por numId zero</w:t></w:r></w:p>
          <w:p><w:pPr><w:pStyle w:val="ListaCancelada"/></w:pPr><w:r><w:t>sem lista por estilo</w:t></w:r></w:p>
          <w:p><w:pPr><w:pStyle w:val="EstiloPorLvl"/></w:pPr><w:r><w:t>vinculado por pStyle</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>item com marcador omitido</w:t></w:r></w:p>
        </w:body>
      </w:document>`;

    const text = extractTextFromDocxXml(documentXml, stylesXml, numberingXml);
    expect(text).not.toContain('\uF0B7');
    expect(text.split('\n')).toEqual([
      'a) herdado um;',
      '   ',
      'b) herdado dois.',
      'sem lista por numId zero',
      'sem lista por estilo',
      '1. vinculado por pStyle',
      'item com marcador omitido',
    ]);
  });

  it('lê pacote .docx sintético via readTextOrDocxFile resolvendo word/styles.xml e word/numbering.xml', async () => {
    const zip = new JSZip();
    zip.file(
      'word/styles.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
       <w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
         <w:style w:type="paragraph" w:styleId="Epigrafe"><w:rPr><w:caps/></w:rPr></w:style>
       </w:styles>`
    );
    zip.file(
      'word/numbering.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
       <w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
         <w:abstractNum w:abstractNumId="0">
           <w:lvl w:ilvl="0">
             <w:start w:val="1"/>
             <w:numFmt w:val="lowerLetter"/>
             <w:lvlText w:val="%1)"/>
           </w:lvl>
         </w:abstractNum>
         <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
       </w:numbering>`
    );
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
       <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
         <w:body>
           <w:p><w:pPr><w:pStyle w:val="Epigrafe"/></w:pPr><w:r><w:t>Projeto de Lei nº 42, de 2026</w:t></w:r></w:p>
           <w:p><w:r><w:t>Art. 1º São estratégias:</w:t></w:r></w:p>
           <w:p><w:r><w:t>I – diretrizes iniciais:</w:t></w:r></w:p>
           <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>primeira estratégia;</w:t></w:r></w:p>
           <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>segunda estratégia.</w:t></w:r></w:p>
         </w:body>
       </w:document>`
    );

    const bytes = await zip.generateAsync({ type: 'arraybuffer' });
    const file = new File([bytes], 'proposicao-sintetica.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });

    const extracted = await readTextOrDocxFile(file);
    expect(extracted).toBe([
      'PROJETO DE LEI Nº 42, DE 2026',
      'Art. 1º São estratégias:',
      'I – diretrizes iniciais:',
      'a) primeira estratégia;',
      'b) segunda estratégia.',
    ].join('\n'));
  });

  it('normaliza epígrafe sem número removendo espaços estranhos e convertendo para maiúsculas em readTextOrDocxFile', async () => {
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
       <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
         <w:body>
           <w:p><w:r><w:t>Projeto de Lei nº       , de 2026</w:t></w:r></w:p>
           <w:p><w:r><w:t>Institui programa educacional.</w:t></w:r></w:p>
           <w:p><w:r><w:t>O CONGRESSO NACIONAL decreta:</w:t></w:r></w:p>
           <w:p><w:r><w:t>Art. 1º Fica instituído o programa.</w:t></w:r></w:p>
         </w:body>
       </w:document>`
    );

    const bytes = await zip.generateAsync({ type: 'arraybuffer' });
    const file = new File([bytes], 'minuta-sem-numero.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });

    const extracted = await readTextOrDocxFile(file);
    expect(extracted.split('\n')).toEqual([
      'PROJETO DE LEI Nº, DE 2026',
      'Institui programa educacional.',
      'O CONGRESSO NACIONAL decreta:',
      'Art. 1º Fica instituído o programa.',
    ]);
  });

  it('segmenta formatação inline (alíneas e expressões latinas) preservando 100% verbatim', () => {
    const sample = `PROJETO DE LEI Nº 42, DE 2026

Dispõe sobre critérios per capita e pro rata.

O CONGRESSO NACIONAL decreta:

Art. 1º Regras gerais:
I – critérios básicos:
a) verificação da cota per capita e pro rata sem decaputamento;
b) observância do caput do art. 2º.
“c) alínea em bloco alterador.” (NR)
Parágrafo único. Sem prejuízo do disposto no caput, aplica-se a regra.`;

    const ast = parseLegislativeText(sample);
    const flat = flattenAst(ast);

    for (const node of flat) {
      const segments = formatLegislativeRuns(node);
      expect(segments.map((s) => s.text).join('')).toBe(formatNodeLine(node));
    }

    const alineaA = flat.find((n) => n.normalizedKey === 'art.1.inc.I.ali.a')!;
    const segsA = formatLegislativeRuns(alineaA);
    expect(segsA.filter((s) => s.italics).map((s) => s.text)).toEqual([
      'a)',
      'per capita',
      'pro rata',
    ]);
    expect(segsA.some((s) => s.italics && s.text.includes('decaputamento'))).toBe(false);

    const alineaQuoted = flat.find((n) => n.type === 'alinea' && n.quotePrefix === '“')!;
    const segsQuoted = formatLegislativeRuns(alineaQuoted);
    expect(segsQuoted[0]).toEqual({ text: '“' });
    expect(segsQuoted[1]).toEqual({ text: 'c)', italics: true });

    const parUnico = flat.find((n) => n.type === 'paragrafo')!;
    const segsPar = formatLegislativeRuns(parUnico);
    expect(segsPar.filter((s) => s.italics).map((s) => s.text)).toEqual(['caput']);
  });

  it('exporta .docx no padrão A4 Senado/CLG com recuo uniforme de 2,5cm na 1ª linha e itálico apenas em alíneas/latim', async () => {
    const sample = `PROJETO DE LEI Nº 42, DE 2026

Dispõe sobre a Política Nacional de Fomento Educacional e dá outras providências.

O CONGRESSO NACIONAL decreta:

CAPÍTULO I
DAS DISPOSIÇÕES GERAIS

Art. 1º Esta Lei institui o programa nacional:
I – diretriz inicial de governança para aprendizagem;
a) fomento à rede de articulação federativa;
1. apoio técnico contínuo aos entes federativos.
Parágrafo único. A adesão prevista no caput depende de regulamento.

Art. 2º Esta Lei entra em vigor na data de sua publicação.`;

    const blob = await exportAstToDocxBlob(parseLegislativeText(sample));
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const documentXml = await zip.file('word/document.xml')!.async('string');
    const stylesXml = await zip.file('word/styles.xml')!.async('string');

    expect(documentXml).toContain('Arial');
    expect(stylesXml).toContain('Arial');
    expect(documentXml).not.toContain('Calibri');
    expect(stylesXml).not.toContain('Calibri');

    const root = parseXml(documentXml)!;
    const body = findChild(root, 'body')!;
    const sectPr = findChild(body, 'sectPr')!;
    const pgSz = findChild(sectPr, 'pgSz')!;
    const pgMar = findChild(sectPr, 'pgMar')!;

    expect(pgSz.attrs['w:w']).toBe('11905');
    expect(pgSz.attrs['w:h']).toBe('16837');
    expect(pgMar.attrs['w:top']).toBe('1700');
    expect(pgMar.attrs['w:left']).toBe('1700');
    expect(pgMar.attrs['w:right']).toBe('1417');
    expect(pgMar.attrs['w:bottom']).toBe('1417');

    const paragraphs = findChildren(body, 'p');
    const byStartsWith = (prefix: string) =>
      paragraphs.find((p) => getTextContent(p).startsWith(prefix))!;

    const epigP = byStartsWith('PROJETO DE LEI');
    const epigRunPr = findChild(findChild(epigP, 'r')!, 'rPr')!;
    expect(findChild(epigRunPr, 'sz')?.attrs['w:val']).toBe('26');
    expect(findChild(epigRunPr, 'b')).toBeDefined();
    expect(findChild(findChild(epigP, 'pPr')!, 'jc')?.attrs['w:val']).toBe('center');

    const ementaP = byStartsWith('Dispõe sobre');
    const ementaPpr = findChild(ementaP, 'pPr')!;
    expect(findChild(ementaPpr, 'ind')?.attrs['w:left']).toBe('4251');
    const ementaRuns = findChildren(ementaP, 'r');
    for (const r of ementaRuns) {
      const rPr = findChild(r, 'rPr');
      expect(findChild(rPr!, 'sz')?.attrs['w:val']).toBe('22');
      expect(findChild(rPr!, 'i')).toBeUndefined();
    }

    const capLine1 = byStartsWith('CAPÍTULO I');
    const capLine2 = byStartsWith('DAS DISPOSIÇÕES GERAIS');
    expect(findChild(findChild(capLine1, 'pPr')!, 'spacing')?.attrs['w:before']).toBe('360');
    expect(findChild(findChild(capLine2, 'pPr')!, 'spacing')?.attrs['w:before']).toBe('0');
    expect(findChild(findChild(capLine2, 'pPr')!, 'spacing')?.attrs['w:after']).toBe('200');

    for (const prefix of [
      'O CONGRESSO NACIONAL',
      'Art. 1º',
      'I –',
      'a)',
      '1.',
      'Parágrafo único.',
      'Art. 2º',
    ]) {
      const p = byStartsWith(prefix);
      const pPr = findChild(p, 'pPr')!;
      const ind = findChild(pPr, 'ind')!;
      expect(ind.attrs['w:firstLine']).toBe('1417');
      expect(ind.attrs['w:left']).toBeUndefined();

      const spacing = findChild(pPr, 'spacing')!;
      expect(spacing.attrs['w:line']).toBe('360');
      if (prefix !== 'O CONGRESSO NACIONAL') {
        expect(spacing.attrs['w:after']).toBe('120');
      }
    }

    const alineaP = byStartsWith('a)');
    const alineaRuns = findChildren(alineaP, 'r');
    expect(getTextContent(alineaRuns[0])).toBe('a)');
    expect(findChild(findChild(alineaRuns[0], 'rPr')!, 'i')).toBeDefined();
    expect(findChild(findChild(alineaRuns[1], 'rPr')!, 'i')).toBeUndefined();

    const parP = byStartsWith('Parágrafo único.');
    const parRuns = findChildren(parP, 'r');
    const italicParRuns = parRuns.filter((r) => findChild(findChild(r, 'rPr')!, 'i'));
    expect(italicParRuns.map((r) => getTextContent(r))).toEqual(['caput']);
  });
});
