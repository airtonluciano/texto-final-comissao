import { isValidRoman } from './roman';

/**
 * Identifica linhas compostas exclusivamente por marcadores legislativos de manutenção/omissão
 * (ex.: "...", ".....", "................................................", "…", ". . . ."),
 * opcionalmente acompanhadas de aspas de abertura/fechamento.
 */
export function isOmissionLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  return /^["“']?\s*(?:\.{3,}|…+|(?:\.\s+){2,}\.)\s*["”']?$/.test(trimmed);
}

export interface StripOmissionResult {
  cleanedText: string;
  hasLeadingOmission: boolean;
  hasTrailingOmission: boolean;
  removedOmissionLines: number;
}

/**
 * Remove marcadores de manutenção/omissão (ex.: "...........") quando aplicados ao
 * texto próprio de uma proposição de norma nova (!inAmendmentBlock), preservando
 * integralmente reticências inline no meio de frases (ex.: "... ...até o ponto 1").
 */
export function stripOmissionMarkersForOwnNorm(text: string): StripOmissionResult {
  const lines = text.split(/\r?\n/);
  const kept: string[] = [];
  let hasLeadingOmission = false;
  let hasTrailingOmission = false;
  let removedOmissionLines = 0;
  let seenContent = false;

  for (const rawLine of lines) {
    if (isOmissionLine(rawLine)) {
      removedOmissionLines += 1;
      if (!seenContent) {
        hasLeadingOmission = true;
      } else {
        hasTrailingOmission = true;
      }
      continue;
    }

    let processedLine = rawLine;
    // Caso o texto tenha chegado achatado em uma única linha com pontilhado longo (5+ pontos) ao final
    const flatSuffixMatch = processedLine.match(/(?:[ \t]+|(?<=[.;:]))\.{5,}\s*["”']?$/);
    if (flatSuffixMatch) {
      processedLine = processedLine.slice(0, flatSuffixMatch.index).trimEnd();
      removedOmissionLines += 1;
      hasTrailingOmission = true;
    }

    if (processedLine.trim().length > 0) {
      seenContent = true;
      // Se havia marcador entre blocos e surgiu mais conteúdo depois, mantém flag apenas se houver marcador após o último conteúdo
      hasTrailingOmission = false;
    }
    kept.push(processedLine);
  }

  let cleanedText = kept.join('\n').trim();

  // Se uma aspa de abertura externa ficou órfã porque a aspa de fechamento estava na linha pontilhada removida
  if (
    removedOmissionLines > 0 &&
    /^[“"]\s*(?:Art\.|§|Par[áa]grafo|[IVXLCDM]+\s*[–—-]|[a-z]\))/i.test(cleanedText) &&
    !/[”"]\s*$/.test(cleanedText)
  ) {
    cleanedText = cleanedText.slice(1).trim();
  }

  return {
    cleanedText,
    hasLeadingOmission,
    hasTrailingOmission,
    removedOmissionLines,
  };
}

/**
 * Garante que dispositivos legislativos concatenados em uma mesma linha (comum ao copiar de PDFs,
 * editores ou retorno JSON de LLM) iniciem em linha própria ("\n"), sem alterar nenhuma palavra
 * ou sinal de pontuação.
 */
export function splitInlineDevices(text: string): string {
  let result = text;

  // 1. Incisos romanos inline após ":", ";" ou "." (ex.: "objetivos: I – ...; II – ...")
  result = result.replace(
    /([:;.])([ \t]+)([IVXLCDM]+(?:-[A-Z]+)?\s*[–—-]\s+)/g,
    (full, punct: string, _ws: string, marker: string) => {
      const romanCore = marker.trim().split(/[\s–—-]/)[0].split('-')[0];
      if (!isValidRoman(romanCore)) {
        return full;
      }
      return `${punct}\n${marker}`;
    }
  );

  // 2. Alíneas inline após ":" ou ";" (ex.: "requisitos: a) ...; b) ...")
  result = result.replace(/([:;])([ \t]+)([a-z](?:-[A-Z]+)?\)\s+)/g, '$1\n$3');

  // 3. Parágrafos inline após ".", ";" ou ":" (case-sensitive em "Parágrafo" para não quebrar remissões)
  result = result.replace(
    /([.;:])([ \t]+)((?:Par[áa]grafo\s+[úu]nico\.?|§\s*\d+(?:[º°o])?(?:-[A-Z]+)?\.?)\s+)/g,
    '$1\n$3'
  );

  // 4. Artigos inline após "." (case-sensitive em "Art." para não quebrar remissões "do art. 3º")
  result = result.replace(
    /(\.)([ \t]+)(Art\.?\s*\d+(?:[º°o])?(?:-[A-Z]+)?\.?\s+)/g,
    '$1\n$3'
  );

  return result;
}

export const EPIGRAFE_LINE_REGEX =
  /^(PROJETO DE LEI(?:\s+COMPLEMENTAR)?|PROPOSTA DE EMENDA [ÀA] CONSTITUI[ÇC][ÃA]O|MEDIDA PROVIS[ÓO]RIA|DECRETO(?:\s+LEGISLATIVO)?|RESOLU[ÇC][ÃA]O|LEI(?:\s+COMPLEMENTAR|\s+ORDIN[ÁA]RIA|\s+DELEGADA)?|EMENDA CONSTITUCIONAL)\s*(?:N[º°o\.]?\s*(?:[\d\.\/-]+.*|(?:LEXML_[A-Z0-9_]+|[_…-]+)?(?:\s*,?\s*DE(?:\s+(?:\d{4}|LEXML_[A-Z0-9_]+|[_…-]+))?|\s*\/\s*(?:\d{4}|LEXML_[A-Z0-9_]+|[_…-]+)?)?))?$/i;

/**
 * Normaliza epígrafe importada convertendo-a para MAIÚSCULAS e removendo
 * placeholders LexML (LEXML_EPIGRAFE_*), lacunas com sublinhados e espaços estranhos.
 */
export function normalizeImportedEpigrafe(rawLine: string): string {
  return rawLine
    .replace(/\bLEXML_EPIGRAFE(?:_[A-Z0-9]+)*\b/gi, '')
    .replace(/_{2,}/g, '')
    .replace(/[\s\u00A0\u2000-\u200B\uFEFF]+/g, ' ')
    .replace(/\s+,/g, ',')
    .trim()
    .toLocaleUpperCase('pt-BR');
}

/**
 * Normaliza apenas a linha de epígrafe (primeira linha não vazia, se corresponder a
 * uma espécie normativa reconhecida) na importação do texto inicial da proposição.
 */
export function normalizeInitialBillEpigrafe(text: string): string {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (EPIGRAFE_LINE_REGEX.test(trimmed)) {
      lines[i] = normalizeImportedEpigrafe(trimmed);
      return lines.join('\n');
    }
    break;
  }
  return text;
}

