import { AuditFinding, LegislativeNode } from '../ast/types';
import { flattenAst } from '../ast/parser';
import { isValidRoman } from '../ast/roman';

const VAGUE_REF_REGEX =
  /\b(?:artigo|art\.|par[áa]grafo|inciso|al[íi]nea|item|cap[íi]tulo|se[çc][ãa]o)\s+(?:anterior|seguinte|supra|infra|retro|acima|abaixo)\b/i;

const IGNORED_ACRONYMS = new Set([
  'NR',
  'PL',
  'PLC',
  'PLP',
  'PEC',
  'MP',
  'DOU',
  'CF',
  'UF',
  'CPF',
  'CNPJ',
  'RG',
  'CEP',
  'STF',
  'STJ',
  'TCU',
  'MPF',
  'OAB',
  'SUS',
  'IBGE',
  'INSS',
  'FGTS',
  'IPTU',
  'ICMS',
  'ISS',
  'IRPF',
]);

/**
 * Camada 2: Alertas Formais e de Remissão (Art. 11 da LC 95/1998 + Pontuação de Enumerações).
 */
export function runDraftingAudit(ast: LegislativeNode[]): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const flat = flattenAst(ast);

  // Conjunto de chaves existentes de artigos próprios para checar remissões quebradas
  const existingArticleNumbers = new Set<string>();
  for (const n of flat) {
    if (!n.inAmendmentBlock && n.type === 'artigo' && n.ordinalNumber !== undefined) {
      const key = `${n.ordinalNumber}${n.alphaSuffix ? `-${n.alphaSuffix}` : ''}`;
      existingArticleNumbers.add(key);
    }
  }

  // Controle de siglas já explicitadas no texto
  const explainedAcronyms = new Set<string>();

  for (const node of flat) {
    const text = node.text;
    if (!text) continue;

    // 1. Art. 11, II, "g": Remissões vagas proibidas ("artigo anterior", "inciso seguinte")
    const vagueMatch = text.match(VAGUE_REF_REGEX);
    if (vagueMatch) {
      findings.push({
        ruleId: 'LC95-ART11-IIG-REMISSAO-VAGA',
        layer: 'drafting_art11',
        severity: 'warning',
        lc95Reference: 'LC 95/1998, art. 11, II, "g"',
        nodeId: node.id,
        nodeLabel: node.label || node.type,
        message: `Remissão vaga detectada ("${vagueMatch[0]}"): indique expressamente o dispositivo objeto de remissão.`,
      });
    }

    // 2. Remissões internas potencialmente quebradas (ex.: "do art. 9º desta Lei")
    if (!node.inAmendmentBlock && existingArticleNumbers.size > 0) {
      const refRegex = /\bart\.?\s*(\d+)(?:[º°o])?(?:-([A-Z]+))?\s+(?:desta\s+(?:Lei|Resolu[çc][ãa]o|Norma)|deste\s+(?:Decreto|Projeto|C[óo]digo))/gi;
      let m: RegExpExecArray | null;
      while ((m = refRegex.exec(text)) !== null) {
        const refKey = `${parseInt(m[1], 10)}${m[2] ? `-${m[2].toUpperCase()}` : ''}`;
        if (!existingArticleNumbers.has(refKey)) {
          findings.push({
            ruleId: 'LC95-ART11-REMISSAO-QUEBRADA',
            layer: 'drafting_art11',
            severity: 'error',
            lc95Reference: 'LC 95/1998, art. 11, II, "g"',
            nodeId: node.id,
            nodeLabel: node.label || node.type,
            message: `Remissão interna quebrada em ${node.label || node.type}: referência a "${m[0]}", mas o Art. ${refKey} não existe no texto consolidado.`,
          });
        }
      }
    }

    // 3. Art. 11, II, "e": Siglas usadas sem explicitação prévia
    if (
      node.type !== 'epigrafe' &&
      node.type !== 'preambulo' &&
      node.type !== 'parte' &&
      node.type !== 'livro' &&
      node.type !== 'titulo' &&
      node.type !== 'capitulo'
    ) {
      // Marca siglas explicitadas entre parênteses ou após travessão: "Sistema Único de Saúde (SUS)" ou "... - SUS"
      const explicitMatches = text.matchAll(/(?:\(([A-Z]{2,8})\)|[-–—]\s*([A-Z]{2,8})(?![\p{L}\p{N}]))/gu);
      for (const em of explicitMatches) {
        const sig = em[1] || em[2];
        if (sig) explainedAcronyms.add(sig);
      }

      const rawAcronyms = text.match(/(?<![\p{L}\p{N}])[A-Z]{2,8}(?![\p{L}\p{N}])/gu) ?? [];
      for (const sig of rawAcronyms) {
        if (
          IGNORED_ACRONYMS.has(sig) ||
          isValidRoman(sig) ||
          explainedAcronyms.has(sig)
        ) {
          continue;
        }
        // Evita duplicar alerta para a mesma sigla
        explainedAcronyms.add(sig);
        findings.push({
          ruleId: 'LC95-ART11-IIE-SIGLA',
          layer: 'drafting_art11',
          severity: 'warning',
          lc95Reference: 'LC 95/1998, art. 11, II, "e"',
          nodeId: node.id,
          nodeLabel: node.label || node.type,
          message: `Sigla "${sig}" utilizada em ${node.label || node.type} sem explicitação prévia de seu significado por extenso.`,
        });
      }
    }

    // 4. Art. 11, II, "f": Percentuais ou números em algarismos fora de data/número de lei
    if (node.type === 'artigo' || node.type === 'paragrafo' || node.type === 'inciso' || node.type === 'alinea') {
      const pctMatch = text.match(/\b\d+(?:,\d+)?%/);
      if (pctMatch) {
        findings.push({
          ruleId: 'LC95-ART11-IIF-PERCENTUAL',
          layer: 'drafting_art11',
          severity: 'warning',
          lc95Reference: 'LC 95/1998, art. 11, II, "f"',
          nodeId: node.id,
          nodeLabel: node.label || node.type,
          message: `Percentual "${pctMatch[0]}" em algarismo em ${node.label || node.type}; a LC 95/98 recomenda grafar por extenso (salvo prejuízo à compreensão).`,
        });
      }
    }

    // 5. Pontuação de encerramento em enumerações (incisos, alíneas, itens)
    const enumChildren = node.children.filter(
      (c) => c.type === 'inciso' || c.type === 'alinea' || c.type === 'item'
    );
    if (enumChildren.length > 0 && !node.inAmendmentBlock) {
      // Cabeça da enumeração deve terminar em ":"
      const trimmedHead = text.trim();
      if (trimmedHead && !trimmedHead.endsWith(':')) {
        findings.push({
          ruleId: 'LC95-PONTUACAO-DOIS-PONTOS',
          layer: 'drafting_art11',
          severity: 'warning',
          lc95Reference: 'Técnica Legislativa (LC 95/1998, art. 11, I, "e")',
          nodeId: node.id,
          nodeLabel: node.label || node.type,
          message: `${node.label || node.type} desdobra-se em enumeração mas não termina com dois-pontos (":").`,
        });
      }

      for (let i = 0; i < enumChildren.length; i++) {
        const child = enumChildren[i];
        const isLast = i === enumChildren.length - 1;
        const childText = child.text.trim();
        const hasSubEnum = child.children.some(
          (gc) => gc.type === 'alinea' || gc.type === 'item'
        );
        if (!childText || hasSubEnum) continue;

        if (!isLast && !/[;]$|;\s*(?:e|ou)$/i.test(childText)) {
          findings.push({
            ruleId: 'LC95-PONTUACAO-ENUM-INTERMEDIARIO',
            layer: 'drafting_art11',
            severity: 'warning',
            lc95Reference: 'Técnica Legislativa (LC 95/1998, art. 11, I, "e")',
            nodeId: child.id,
            nodeLabel: `${node.label} ${child.label}`,
            message: `Item intermediário de enumeração (${node.label} ${child.label}) não encerra com ponto-e-vírgula (";").`,
          });
        } else if (isLast && !childText.endsWith('.')) {
          findings.push({
            ruleId: 'LC95-PONTUACAO-ENUM-FINAL',
            layer: 'drafting_art11',
            severity: 'warning',
            lc95Reference: 'Técnica Legislativa (LC 95/1998, art. 11, I, "e")',
            nodeId: child.id,
            nodeLabel: `${node.label} ${child.label}`,
            message: `Último item de enumeração (${node.label} ${child.label}) não encerra com ponto final (".").`,
          });
        }
      }
    }
  }

  return findings;
}
