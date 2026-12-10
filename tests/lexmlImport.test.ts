import { describe, it, expect } from 'vitest';
import { deflateSync } from 'node:zlib';
import { parseLegislativeText, flattenAst } from '../src/core/ast/parser';
import { serializeAst } from '../src/core/ast/serializer';
import { executeTurn } from '../src/core/engine/turnEngine';
import { generateQualityReport } from '../src/core/auditor/lc95Auditor';
import { interpretStructuredEtaAmendment } from '../src/core/interpreter/structuredEtaInterpreter';
import {
  lexmlIdToNormalizedKey,
  parseLexmlBillXml,
  checkPropositionCompatibility,
} from '../src/io/lexmlImport';
import { extractEmbeddedXmlFromPdf } from '../src/io/pdfEmbeddedXml';
import { parseEtaAmendmentXml } from '../src/io/etaAmendmentImport';

const SAMPLE_PROPOSICAO_XML = `<?xml version="1.0" encoding="UTF-8"?>
<Proposicao>
  <URN href="urn:lex:br:senado.federal:projeto.lei;pl:2026;03760"/>
  <Ementa>Dispõe sobre diretrizes gerais.</Ementa>
  <HashFonte>abc123sha1</HashFonte>
  <QtdeDispositivos>8</QtdeDispositivos>
</Proposicao>`;

const SAMPLE_DRAFT_BILL_XML = `<?xml version="1.0" encoding="UTF-8"?>
<LexML xmlns="http://www.lexml.gov.br/1.0" xmlns:xlink="http://www.w3.org/1999/xlink">
  <Metadado>
    <Identificacao URN="urn:lex:br:senado.federal:projeto.lei;pl:2026;LEXML_URN_ID"/>
  </Metadado>
  <ProjetoNorma>
    <Norma>
      <ParteInicial>
        <Epigrafe id="epigrafe">PROJETO DE LEI Nº LEXML_EPIGRAFE_NUMERO, DE LEXML_EPIGRAFE_DATA</Epigrafe>
        <Ementa id="ementa">Dispõe sobre diretrizes com base na <a href="urn:lex:br:federal:lei:1998-02-26;95">Lei Complementar nº 95, de 1998</a>.</Ementa>
      </ParteInicial>
      <Articulacao>
        <Artigo id="art1">
          <Rotulo>Art. 1º</Rotulo>
          <Caput id="art1_cpt">
            <p>Esta Lei estabelece diretrizes gerais para a política pública regional.</p>
          </Caput>
        </Artigo>
        <Artigo id="art2">
          <Rotulo>Art. 2º</Rotulo>
          <Caput id="art2_cpt">
            <p>São princípios fundamentais da política regional:</p>
            <Inciso id="art2_cpt_inc1">
              <Rotulo>I –</Rotulo>
              <p>a sustentabilidade ambiental;</p>
            </Inciso>
            <Inciso id="art2_cpt_inc2">
              <Rotulo>II –</Rotulo>
              <p>a inclusão social e produtiva;</p>
            </Inciso>
            <Inciso id="art2_cpt_inc3">
              <Rotulo>III –</Rotulo>
              <p>o desenvolvimento econômico local.</p>
            </Inciso>
          </Caput>
        </Artigo>
        <Artigo id="art3">
          <Rotulo>Art. 3º</Rotulo>
          <Caput id="art3_cpt">
            <p>Esta Lei entra em vigor na data de sua publicação.</p>
          </Caput>
        </Artigo>
      </Articulacao>
    </Norma>
  </ProjetoNorma>
</LexML>`;

const SAMPLE_NUMBERED_BILL_XML = SAMPLE_DRAFT_BILL_XML
  .replace('urn:lex:br:senado.federal:projeto.lei;pl:2026;LEXML_URN_ID', 'urn:lex:br:senado.federal:projeto.lei;pl:2026;03760')
  .replace('PROJETO DE LEI Nº LEXML_EPIGRAFE_NUMERO, DE LEXML_EPIGRAFE_DATA', 'PROJETO DE LEI Nº 3.760, DE 2026');

describe('Importação Estruturada LexML e ETA (100% Offline)', () => {
  it('converte IDs canônicos LexML para normalizedKey compatível com a AST', () => {
    expect(lexmlIdToNormalizedKey('art2_cpt_inc7')).toBe('art.2.inc.VII');
    expect(lexmlIdToNormalizedKey('art10_par1u')).toBe('art.10.par.unico');
    expect(lexmlIdToNormalizedKey('art212-1')).toBe('art.212-A');
    expect(lexmlIdToNormalizedKey('art1_par2_inc1_ali2')).toBe('art.1.par.2.inc.I.ali.b');
  });

  it('parseia texto.xml LexML preservando lexmlId, URNs externas e placeholders', async () => {
    const draft = parseLexmlBillXml(SAMPLE_DRAFT_BILL_XML, SAMPLE_PROPOSICAO_XML, 'lexml_zip');

    expect(draft.meta.hasPlaceholderEpigrafe).toBe(true);
    expect(draft.meta.sourceSha1).toBe('abc123sha1');
    expect(draft.meta.declaredDeviceCount).toBe(8);
    expect(draft.suggestedTitle).toContain('Minuta');
    const draftEpig = draft.nodes.find((n) => n.type === 'epigrafe');
    expect(draftEpig?.text).toBe('PROJETO DE LEI Nº, DE');
    expect(draftEpig?.text).not.toContain('LEXML_EPIGRAFE');

    const draftReport = await generateQualityReport({
      initialText: draft.serializedText,
      finalAst: draft.nodes,
      turns: [],
    });
    const epigError = draftReport.findings.find((f) => f.ruleId === 'LC95-ART4-EPIGRAFE');
    expect(epigError?.severity).toBe('error');
    expect(draftReport.findings.find((f) => f.ruleId === 'LC95-ART5-EMENTA')?.severity).toBe('ok');

    const numbered = parseLexmlBillXml(SAMPLE_NUMBERED_BILL_XML, SAMPLE_PROPOSICAO_XML, 'lexml_zip');
    expect(numbered.meta.sigla).toBe('PL');
    expect(numbered.meta.numero).toBe('3760');
    expect(numbered.meta.ano).toBe('2026');
    expect(numbered.meta.hasPlaceholderEpigrafe).toBe(false);
    expect(numbered.suggestedTitle).toBe('PL 3760/2026');

    const flat = flattenAst(numbered.nodes);
    const ementaNode = flat.find((n) => n.type === 'ementa');
    expect(ementaNode?.externalRefUrns).toContain('urn:lex:br:federal:lei:1998-02-26;95');

    const inc2 = flat.find((n) => n.lexmlId === 'art2_cpt_inc2');
    expect(inc2).toBeDefined();
    expect(inc2?.normalizedKey).toBe('art.2.inc.II');
  });

  it('extrai XML embutido comprimido com FlateDecode de arquivo PDF do Editor de Emendas', async () => {
    const innerXml = '<?xml version="1.0" encoding="UTF-8"?><Emenda><Metadados><ModoEdicao>emenda</ModoEdicao></Metadados></Emenda>';
    const compressed = deflateSync(Buffer.from(innerXml, 'utf8'));

    const header = Buffer.from(
      '%PDF-1.4\n1 0 obj\n<< /Type /Filespec /F (emenda.xml) /UF (emenda.xml) /EF << /F 2 0 R >> >>\nendobj\n' +
        `2 0 obj\n<< /Type /EmbeddedFile /Subtype /text#2fxml /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`,
      'latin1'
    );
    const footer = Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1');
    const pdfBytes = Buffer.concat([header, compressed, footer]);
    const arrayBuf = pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength);

    const extracted = await extractEmbeddedXmlFromPdf(arrayBuf);
    expect(extracted).not.toBeNull();
    expect(extracted?.filename).toBe('emenda.xml');
    expect(extracted?.xml).toBe(innerXml);
  });

  it('executa turno completo com proposição LexML e emenda estruturada ETA preservando 100% da Trava Verbatim e LC 95', async () => {
    const bill = parseLexmlBillXml(SAMPLE_NUMBERED_BILL_XML, SAMPLE_PROPOSICAO_XML, 'lexml_zip');

    const emendaXml = `<?xml version="1.0" encoding="UTF-8"?>
<Emenda>
  <Metadados>
    <ModoEdicao>emenda</ModoEdicao>
    <ColegiadoApreciador siglaComissao="CCJ"/>
    <Epigrafe texto="EMENDA Nº 1 - CCJ"/>
    <Autoria>
      <Parlamentar nome="Senador Teste" siglaPartido="ABC" siglaUF="DF" tratamento="Senador"/>
    </Autoria>
  </Metadados>
  <Proposicao urn="urn:lex:br:senado.federal:projeto.lei;pl:2026;03760" sigla="PL" numero="03760" ano="2026"/>
  <Componente>
    <Dispositivos>
      <DispositivoModificado tipo="Inciso" id="art2_cpt_inc2" rotulo="II –">
        <Texto>a inclusão social, produtiva e tecnológica;</Texto>
      </DispositivoModificado>
      <DispositivoAdicionado idIrmaoAnterior="art2_cpt_inc3">
        <Inciso id="art2_cpt_inc4">
          <Rotulo>IV –</Rotulo>
          <p>a governança participativa e transparente.</p>
        </Inciso>
      </DispositivoAdicionado>
    </Dispositivos>
  </Componente>
  <ComandoEmenda>
    <ItemComandoEmenda>
      <Cabecalho>Dê-se ao inciso II do caput do art. 2º e acrescente-se o inciso IV ao art. 2º do Projeto de Lei nº 3.760, de 2026:</Cabecalho>
      <Citacao>
        <p>“Art. 2º ..................................................................................</p>
        <p>II – a inclusão social, produtiva e tecnológica;</p>
        <p>IV – a governança participativa e transparente.”</p>
      </Citacao>
    </ItemComandoEmenda>
  </ComandoEmenda>
  <Justificativa>Texto longo que jamais deve vazar para o comando nem para a consolidação.</Justificativa>
</Emenda>`;

    const amendment = parseEtaAmendmentXml(emendaXml, 'eta_xml', 'Emenda 1');
    expect(amendment.rawText).not.toContain('jamais deve vazar');
    expect(amendment.structured?.editMode).toBe('emenda');

    const interp = interpretStructuredEtaAmendment(amendment, bill.nodes);
    expect(interp).not.toBeNull();
    expect(interp?.requiresManualReview).toBe(false);
    expect(interp?.operations).toHaveLength(2);
    expect(interp?.operations[0].proposedBy).toBe('lexml_structured');

    const turnRes = await executeTurn({
      turnNumber: 1,
      amendment,
      currentAst: bill.nodes,
      operations: interp!.operations,
      interpreterMode: 'lexml_structured',
    });

    expect(turnRes.ok).toBe(true);
    expect(turnRes.snapshot).toBeDefined();

    const resultingAst = turnRes.snapshot!.astAfter;
    const flatAfter = flattenAst(resultingAst);
    const modifiedInc2 = flatAfter.find((n) => n.lexmlId === 'art2_cpt_inc2');
    const addedInc4 = flatAfter.find((n) => n.lexmlId === 'art2_cpt_inc4');
    expect(modifiedInc2?.text).toBe('a inclusão social, produtiva e tecnológica;');
    expect(addedInc4).toBeDefined();
    expect(addedInc4?.label).toBe('IV –');
    expect(addedInc4?.text).toBe('a governança participativa e transparente.');

    const serializedFinal = serializeAst(resultingAst);
    const inc3Idx = serializedFinal.indexOf('III – o desenvolvimento econômico local.');
    const inc4Idx = serializedFinal.indexOf('IV – a governança participativa e transparente.');
    expect(inc3Idx).toBeGreaterThan(-1);
    expect(inc4Idx).toBeGreaterThan(inc3Idx);

    const report = await generateQualityReport({
      initialText: bill.serializedText,
      finalAst: resultingAst,
      turns: [turnRes.snapshot!],
    });
    expect(report.certificate.passed).toBe(true);
    expect(report.certificate.externalWordsCount).toBe(0);
  });

  it('aplica emenda estruturada ETA sobre texto inicial em texto plano (cross-format via normalizedKey)', async () => {
    const plainBill = [
      'PROJETO DE LEI Nº 3.760, DE 2026',
      'Institui diretrizes gerais.',
      'Art. 1º Esta Lei institui diretrizes gerais.',
      'Art. 2º São princípios:',
      'I – a eficiência;',
      'II – a transparência.',
      'Art. 3º Esta Lei entra em vigor na data de sua publicação.',
    ].join('\n');

    const initialAst = parseLegislativeText(plainBill);
    const emendaXml = `<?xml version="1.0" encoding="UTF-8"?>
<Emenda>
  <Metadados><ModoEdicao>emenda</ModoEdicao></Metadados>
  <Componente>
    <Dispositivos>
      <DispositivoModificado tipo="Inciso" id="art2_cpt_inc2" rotulo="II –">
        <Texto>a transparência e o controle social.</Texto>
      </DispositivoModificado>
    </Dispositivos>
  </Componente>
  <ComandoEmenda>
    <ItemComandoEmenda>
      <Cabecalho>Altere-se o inciso II do art. 2º:</Cabecalho>
      <Citacao><p>“II – a transparência e o controle social.”</p></Citacao>
    </ItemComandoEmenda>
  </ComandoEmenda>
</Emenda>`;

    const amendment = parseEtaAmendmentXml(emendaXml, 'eta_xml');
    const interp = interpretStructuredEtaAmendment(amendment, initialAst);
    expect(interp).not.toBeNull();
    expect(interp?.operations).toHaveLength(1);

    const turnRes = await executeTurn({
      turnNumber: 1,
      amendment,
      currentAst: initialAst,
      operations: interp!.operations,
      interpreterMode: 'lexml_structured',
    });

    expect(turnRes.ok).toBe(true);
    expect(serializeAst(turnRes.snapshot!.astAfter)).toContain('a transparência e o controle social.');
  });

  it('suporta inserção encadeada, insert_first_child (idPai) e supressão com renumeração', async () => {
    const bill = parseLexmlBillXml(SAMPLE_NUMBERED_BILL_XML, SAMPLE_PROPOSICAO_XML, 'lexml_zip');

    const emendaXml = `<?xml version="1.0" encoding="UTF-8"?>
<Emenda>
  <Metadados><ModoEdicao>emenda</ModoEdicao></Metadados>
  <Componente>
    <Dispositivos>
      <DispositivoAdicionado idPai="art1">
        <Paragrafo id="art1_par1">
          <Rotulo>§ 1º</Rotulo>
          <p>As diretrizes observarão o pacto federativo.</p>
        </Paragrafo>
      </DispositivoAdicionado>
      <DispositivoAdicionado idIrmaoAnterior="art1_par1">
        <Paragrafo id="art1_par2">
          <Rotulo>§ 2º</Rotulo>
          <p>Os entes federados cooperarão tecnicamente.</p>
        </Paragrafo>
      </DispositivoAdicionado>
      <DispositivoSuprimido tipo="Inciso" id="art2_cpt_inc1" rotulo="I –"/>
    </Dispositivos>
  </Componente>
  <ComandoEmenda>
    <ItemComandoEmenda>
      <Cabecalho>Acrescentem-se os §§ 1º e 2º ao art. 1º e suprima-se o inciso I do art. 2º, renumerando-se os incisos subsequentes:</Cabecalho>
      <Citacao>
        <p>“§ 1º As diretrizes observarão o pacto federativo.</p>
        <p>§ 2º Os entes federados cooperarão tecnicamente.”</p>
      </Citacao>
    </ItemComandoEmenda>
  </ComandoEmenda>
</Emenda>`;

    const amendment = parseEtaAmendmentXml(emendaXml, 'eta_xml');
    const interp = interpretStructuredEtaAmendment(amendment, bill.nodes);
    expect(interp).not.toBeNull();
    expect(interp!.operations.some((op) => op.type === 'insert_first_child')).toBe(true);
    expect(interp!.operations.some((op) => op.type === 'insert_after')).toBe(true);
    expect(interp!.operations.some((op) => op.type === 'delete_node')).toBe(true);
    expect(interp!.operations.some((op) => op.type === 'renumber_siblings')).toBe(true);

    const turnRes = await executeTurn({
      turnNumber: 1,
      amendment,
      currentAst: bill.nodes,
      operations: interp!.operations,
      interpreterMode: 'lexml_structured',
    });

    expect(turnRes.ok).toBe(true);
    expect(turnRes.snapshot).toBeDefined();

    const serialized = serializeAst(turnRes.snapshot!.astAfter);
    expect(serialized).toContain('§ 1º As diretrizes observarão o pacto federativo.');
    expect(serialized).toContain('§ 2º Os entes federados cooperarão tecnicamente.');
    expect(serialized).not.toContain('a sustentabilidade ambiental;');
    // Após suprimir inciso I e renumerar, II vira I e III vira II
    expect(serialized).toContain('I – a inclusão social e produtiva;');
    expect(serialized).toContain('II – o desenvolvimento econômico local.');
  });

  it('descarta <Justificativa> em emendaTextoLivre e delega ao interpretador textual determinístico', () => {
    const livreXml = `<?xml version="1.0" encoding="UTF-8"?>
<Emenda>
  <Metadados>
    <ModoEdicao>emendaTextoLivre</ModoEdicao>
    <Epigrafe texto="EMENDA Nº   - CAE"/>
  </Metadados>
  <Proposicao urn="urn:lex:br:senado.federal:projeto.lei;pl:2026;3760" sigla="PL" numero="3760" ano="2026"/>
  <ComandoEmendaTextoLivre>&lt;p&gt;Suprima-se o art. 2º do Projeto de Lei nº 3.760, de 2026.&lt;/p&gt;</ComandoEmendaTextoLivre>
  <Justificativa>Esta justificativa longa contém argumentos políticos que não integram o comando da emenda.</Justificativa>
</Emenda>`;

    const amendment = parseEtaAmendmentXml(livreXml, 'eta_pdf', 'emenda1');
    expect(amendment.structured?.editMode).toBe('emendaTextoLivre');
    expect(amendment.rawText).toContain('Suprima-se o art. 2º do Projeto de Lei nº 3.760, de 2026.');
    expect(amendment.rawText).not.toContain('argumentos políticos');

    const bill = parseLexmlBillXml(SAMPLE_NUMBERED_BILL_XML, SAMPLE_PROPOSICAO_XML, 'lexml_zip');
    expect(interpretStructuredEtaAmendment(amendment, bill.nodes)).toBeNull();
  });

  it('valida compatibilidade de proposição com zeros à esquerda, placeholders e divergência', () => {
    const numberedBill = parseLexmlBillXml(SAMPLE_NUMBERED_BILL_XML, SAMPLE_PROPOSICAO_XML, 'lexml_zip');

    // Compatível (03760 == 3760, 2026 == 2026)
    expect(
      checkPropositionCompatibility(numberedBill.meta, numberedBill.serializedText, {
        sourceFormat: 'eta_pdf',
        editMode: 'emenda',
        instructions: [],
        targetProposition: { sigla: 'PL', numero: '03760', ano: '2026' },
      })
    ).toBeNull();

    // Divergente (PL 3517/2024 aplicado sobre PL 3760/2026)
    const mismatch = checkPropositionCompatibility(numberedBill.meta, numberedBill.serializedText, {
      sourceFormat: 'eta_pdf',
      editMode: 'emenda',
      instructions: [],
      targetProposition: { sigla: 'PL', numero: '3517', ano: '2024' },
    });
    expect(mismatch).not.toBeNull();
    expect(mismatch).toContain('3517');
    expect(mismatch).toContain('3760');

    // Minuta com placeholder (LEXML_URN_ID) compatível se mesma ementa
    const draftBill = parseLexmlBillXml(SAMPLE_DRAFT_BILL_XML, undefined, 'lexml_xml');
    expect(
      checkPropositionCompatibility(draftBill.meta, draftBill.serializedText, {
        sourceFormat: 'eta_pdf',
        editMode: 'emenda',
        instructions: [],
        targetProposition: {
          sigla: 'PL',
          numero: '03760',
          ano: '2026',
          ementa: draftBill.meta.ementa,
        },
      })
    ).toBeNull();

    // Minuta com placeholder divergindo pela ementa
    const ementaMismatch = checkPropositionCompatibility(draftBill.meta, draftBill.serializedText, {
      sourceFormat: 'eta_pdf',
      editMode: 'emenda',
      instructions: [],
      targetProposition: {
        sigla: 'PL',
        numero: '03760',
        ano: '2026',
        ementa: 'Altera totalmente outro assunto legislativo.',
      },
    });
    expect(ementaMismatch).not.toBeNull();
    expect(ementaMismatch).toContain('ementa');
  });
});
