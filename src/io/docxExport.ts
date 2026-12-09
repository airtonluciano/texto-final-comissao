import {
  AlignmentType,
  Document,
  Packer,
  Paragraph,
  TextRun,
  convertInchesToTwip,
} from 'docx';
import { LegislativeNode } from '../core/ast/types';
import { flattenAst } from '../core/ast/parser';
import { formatNodeLine } from '../core/ast/serializer';

const DOCX_FONT = 'Arial';

/**
 * Exporta a AST consolidada para um arquivo .docx formatado segundo a LC nº 95/1998,
 * preservando 100% verbatim todas as palavras e pontuações.
 */
export async function exportAstToDocxBlob(ast: LegislativeNode[]): Promise<Blob> {
  const flat = flattenAst(ast);
  const paragraphs: Paragraph[] = [];

  for (const node of flat) {
    const line = formatNodeLine(node);

    if (node.type === 'epigrafe') {
      paragraphs.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 240 },
          children: [new TextRun({ text: line, bold: true, font: DOCX_FONT, size: 24 })],
        })
      );
      continue;
    }

    if (node.type === 'ementa') {
      paragraphs.push(
        new Paragraph({
          alignment: AlignmentType.JUSTIFIED,
          indent: { left: convertInchesToTwip(2.8) },
          spacing: { after: 240 },
          children: [new TextRun({ text: line, italics: true, font: DOCX_FONT, size: 22 })],
        })
      );
      continue;
    }

    if (node.type === 'preambulo') {
      paragraphs.push(
        new Paragraph({
          alignment: AlignmentType.JUSTIFIED,
          spacing: { before: 120, after: 200 },
          children: [new TextRun({ text: line, font: DOCX_FONT, size: 24 })],
        })
      );
      continue;
    }

    if (
      node.type === 'parte' ||
      node.type === 'livro' ||
      node.type === 'titulo' ||
      node.type === 'capitulo'
    ) {
      const subLines = line.split('\n');
      for (const sl of subLines) {
        paragraphs.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 200, after: 80 },
            children: [new TextRun({ text: sl, bold: true, font: DOCX_FONT, size: 24 })],
          })
        );
      }
      continue;
    }

    if (node.type === 'secao' || node.type === 'subsecao') {
      const subLines = line.split('\n');
      for (const sl of subLines) {
        paragraphs.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 160, after: 80 },
            children: [new TextRun({ text: sl, bold: true, font: DOCX_FONT, size: 24 })],
          })
        );
      }
      continue;
    }

    if (node.type === 'fecho') {
      paragraphs.push(
        new Paragraph({
          alignment: AlignmentType.LEFT,
          spacing: { before: 320, after: 120 },
          children: [new TextRun({ text: line, font: DOCX_FONT, size: 24 })],
        })
      );
      continue;
    }

    // Dispositivos normativos (Artigo, Parágrafo, Inciso, Alínea, Item, Bloco Art. 12)
    const indentInches =
      node.type === 'inciso'
        ? 0.4
        : node.type === 'alinea'
          ? 0.75
          : node.type === 'item'
            ? 1.1
            : 0;

    paragraphs.push(
      new Paragraph({
        alignment: AlignmentType.JUSTIFIED,
        indent: indentInches > 0 ? { left: convertInchesToTwip(indentInches) } : { firstLine: convertInchesToTwip(0.5) },
        spacing: { after: 120 },
        children: [new TextRun({ text: line, font: DOCX_FONT, size: 24 })],
      })
    );
  }

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: {
            font: DOCX_FONT,
          },
        },
      },
    },
    sections: [{ properties: {}, children: paragraphs }],
  });

  return Packer.toBlob(doc);
}
