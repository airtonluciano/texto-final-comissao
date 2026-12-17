import {
  AlignmentType,
  Document,
  LineRuleType,
  Packer,
  PageOrientation,
  Paragraph,
  TextRun,
  convertMillimetersToTwip,
} from 'docx';
import { LegislativeNode } from '../core/ast/types';
import { flattenAst } from '../core/ast/parser';
import { formatLegislativeRuns } from '../core/ast/inlineFormatting';
import { formatNodeLine } from '../core/ast/serializer';

const DOCX_FONT = 'Arial';
const DOCX_COLOR = '000000';

const A4_WIDTH = convertMillimetersToTwip(210);
const A4_HEIGHT = convertMillimetersToTwip(297);
const MARGIN_TOP = convertMillimetersToTwip(30);
const MARGIN_LEFT = convertMillimetersToTwip(30);
const MARGIN_RIGHT = convertMillimetersToTwip(25);
const MARGIN_BOTTOM = convertMillimetersToTwip(25);
const FIRST_LINE_INDENT = convertMillimetersToTwip(25);
const AMENDMENT_BLOCK_LEFT_INDENT = convertMillimetersToTwip(20);
const AMENDMENT_BLOCK_RIGHT_INDENT = convertMillimetersToTwip(20);
const AMENDMENT_BLOCK_FIRST_LINE_INDENT = convertMillimetersToTwip(15);
const EMENTA_LEFT_INDENT = convertMillimetersToTwip(75);
const LINE_SPACING_1_5 = { line: 360, lineRule: LineRuleType.AUTO };
const LINE_SPACING_SINGLE = { line: 240, lineRule: LineRuleType.AUTO };

const SIZE_BODY = 24; // 12pt
const SIZE_EMENTA = 22; // 11pt
const SIZE_EPIGRAFE = 26; // 13pt

function buildTextRuns(node: LegislativeNode, size: number): TextRun[] {
  return formatLegislativeRuns(node).map(
    (seg) =>
      new TextRun({
        text: seg.text,
        font: DOCX_FONT,
        size,
        color: DOCX_COLOR,
        ...(seg.italics ? { italics: true } : {}),
        ...(seg.bold ? { bold: true } : {}),
      })
  );
}

/**
 * Exporta a AST consolidada para um arquivo .docx formatado no padrão Senado/CLG (A4, Arial),
 * conforme a LC nº 95/1998, preservando 100% verbatim todas as palavras e pontuações.
 */
export async function exportAstToDocxBlob(ast: LegislativeNode[]): Promise<Blob> {
  const flat = flattenAst(ast);
  const paragraphs: Paragraph[] = [];

  for (const node of flat) {
    if (node.type === 'epigrafe') {
      paragraphs.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          keepNext: true,
          spacing: { before: 0, after: 360, ...LINE_SPACING_1_5 },
          children: buildTextRuns(node, SIZE_EPIGRAFE),
        })
      );
      continue;
    }

    if (node.type === 'ementa') {
      paragraphs.push(
        new Paragraph({
          alignment: AlignmentType.JUSTIFIED,
          indent: { left: EMENTA_LEFT_INDENT },
          spacing: { before: 0, after: 360, ...LINE_SPACING_SINGLE },
          children: buildTextRuns(node, SIZE_EMENTA),
        })
      );
      continue;
    }

    if (node.type === 'preambulo') {
      paragraphs.push(
        new Paragraph({
          alignment: AlignmentType.JUSTIFIED,
          keepNext: true,
          indent: { firstLine: FIRST_LINE_INDENT },
          spacing: { before: 0, after: 240, ...LINE_SPACING_1_5 },
          children: buildTextRuns(node, SIZE_BODY),
        })
      );
      continue;
    }

    if (
      node.type === 'parte' ||
      node.type === 'livro' ||
      node.type === 'titulo' ||
      node.type === 'capitulo' ||
      node.type === 'secao' ||
      node.type === 'subsecao'
    ) {
      const subLines = formatNodeLine(node).split('\n');
      for (let i = 0; i < subLines.length; i++) {
        paragraphs.push(
          new Paragraph({
            alignment: AlignmentType.CENTER,
            keepNext: true,
            spacing: {
              before: i === 0 ? 360 : 0,
              after: i === subLines.length - 1 ? 200 : 0,
              ...LINE_SPACING_1_5,
            },
            children: [
              new TextRun({
                text: subLines[i],
                bold: true,
                font: DOCX_FONT,
                size: SIZE_BODY,
                color: DOCX_COLOR,
              }),
            ],
          })
        );
      }
      continue;
    }

    if (node.type === 'fecho') {
      paragraphs.push(
        new Paragraph({
          alignment: AlignmentType.LEFT,
          indent: { firstLine: FIRST_LINE_INDENT },
          spacing: { before: 360, after: 120, ...LINE_SPACING_1_5 },
          children: buildTextRuns(node, SIZE_BODY),
        })
      );
      continue;
    }

    // Dispositivos normativos (Artigo, Parágrafo, Inciso, Alínea, Item, Bloco Art. 12, Texto livre)
    const indent = node.inAmendmentBlock
      ? node.type === 'bloco_alteracao'
        ? { left: AMENDMENT_BLOCK_LEFT_INDENT, right: AMENDMENT_BLOCK_RIGHT_INDENT }
        : {
            left: AMENDMENT_BLOCK_LEFT_INDENT,
            right: AMENDMENT_BLOCK_RIGHT_INDENT,
            firstLine: AMENDMENT_BLOCK_FIRST_LINE_INDENT,
          }
      : { firstLine: FIRST_LINE_INDENT };

    paragraphs.push(
      new Paragraph({
        alignment: AlignmentType.JUSTIFIED,
        indent,
        spacing: { before: 0, after: 120, ...LINE_SPACING_1_5 },
        children: buildTextRuns(node, SIZE_BODY),
      })
    );
  }

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: {
            font: DOCX_FONT,
            size: SIZE_BODY,
            color: DOCX_COLOR,
          },
          paragraph: {
            spacing: { before: 0, after: 120, ...LINE_SPACING_1_5 },
          },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: {
              width: A4_WIDTH,
              height: A4_HEIGHT,
              orientation: PageOrientation.PORTRAIT,
            },
            margin: {
              top: MARGIN_TOP,
              left: MARGIN_LEFT,
              right: MARGIN_RIGHT,
              bottom: MARGIN_BOTTOM,
            },
          },
        },
        children: paragraphs,
      },
    ],
  });

  return Packer.toBlob(doc);
}
