import { AuditFinding, LegislativeNode, NodeType } from '../ast/types';
import { flattenAst } from '../ast/parser';
import { formatNodeLine } from '../ast/serializer';
import { isValidRoman } from '../ast/roman';
import { isOmissionLine } from '../ast/legislativeFormatting';

const VALID_PARENT_MAP: Partial<Record<NodeType, NodeType[]>> = {
  paragrafo: ['artigo'],
  inciso: ['artigo', 'paragrafo'],
  alinea: ['inciso'],
  item: ['alinea'],
};

const UPPERCASE_GROUPINGS = new Set<NodeType>(['parte', 'livro', 'titulo', 'capitulo']);

/**
 * Camada 1: Conformidade Estrutural Obrigatória conforme a LC nº 95/1998 (Arts. 3º–10º e 12º).
 */
export function runStructuralAudit(ast: LegislativeNode[]): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const flat = flattenAst(ast);
  const ownNodes = flat.filter((n) => !n.inAmendmentBlock);

  // 1. Parte Preliminar (Arts. 3º, 4º, 5º, 6º, 7º)
  const epigrafe = ownNodes.find((n) => n.type === 'epigrafe');
  if (!epigrafe) {
    findings.push({
      ruleId: 'LC95-ART4-EPIGRAFE',
      layer: 'structural_lc95',
      severity: 'error',
      lc95Reference: 'LC 95/1998, art. 3º, I e art. 4º',
      message: 'Ausência de epígrafe identificando espécie normativa, número e ano.',
      recommendation: 'Inclua epígrafe em letras maiúsculas (ex.: "PROJETO DE LEI Nº 123, DE 2026").',
    });
  } else {
    const isUpper = epigrafe.text === epigrafe.text.toUpperCase();
    const hasPlaceholder = /LEXML_EPIGRAFE/i.test(epigrafe.text);
    const hasNumber = /(?:N[º°o\.]?\s*\d+|\b\d+(?:\.\d+)*\s*\/\s*\d{4})/i.test(epigrafe.text);
    const hasYear = /\b(?:19|20)\d{2}\b/.test(epigrafe.text);
    const isIncomplete = hasPlaceholder || !hasNumber || !hasYear;

    if (!isUpper) {
      findings.push({
        ruleId: 'LC95-ART4-EPIGRAFE-CAIXA',
        layer: 'structural_lc95',
        severity: 'warning',
        lc95Reference: 'LC 95/1998, art. 4º',
        nodeId: epigrafe.id,
        nodeLabel: 'Epígrafe',
        message: 'A epígrafe deve ser grafada integralmente em caracteres maiúsculos.',
      });
    }

    if (isIncomplete) {
      const missingParts =
        !hasNumber && !hasYear
          ? 'número e ano'
          : !hasNumber
            ? 'número'
            : !hasYear
              ? 'ano'
              : 'identificação oficial';
      findings.push({
        ruleId: 'LC95-ART4-EPIGRAFE',
        layer: 'structural_lc95',
        severity: 'error',
        lc95Reference: 'LC 95/1998, art. 3º, I e art. 4º',
        nodeId: epigrafe.id,
        nodeLabel: 'Epígrafe',
        message: `Epígrafe incompleta: falta preencher ${missingParts} da proposição ("${epigrafe.text}").`,
        recommendation:
          'Preencha a identificação oficial completa na epígrafe (ex.: "PROJETO DE LEI Nº 123, DE 2026").',
      });
    } else if (isUpper) {
      findings.push({
        ruleId: 'LC95-ART4-EPIGRAFE',
        layer: 'structural_lc95',
        severity: 'ok',
        lc95Reference: 'LC 95/1998, art. 4º',
        nodeId: epigrafe.id,
        nodeLabel: 'Epígrafe',
        message: 'Epígrafe presente e grafada em caracteres maiúsculos.',
      });
    }
  }

  const ementa = ownNodes.find((n) => n.type === 'ementa');
  if (!ementa) {
    findings.push({
      ruleId: 'LC95-ART5-EMENTA',
      layer: 'structural_lc95',
      severity: 'error',
      lc95Reference: 'LC 95/1998, art. 3º, I e art. 5º',
      message: 'Ausência de ementa explicitando de modo conciso o objeto da proposição.',
    });
  } else {
    findings.push({
      ruleId: 'LC95-ART5-EMENTA',
      layer: 'structural_lc95',
      severity: 'ok',
      lc95Reference: 'LC 95/1998, art. 5º',
      nodeId: ementa.id,
      nodeLabel: 'Ementa',
      message: 'Ementa presente.',
    });
  }

  const preambulo = ownNodes.find((n) => n.type === 'preambulo');
  if (!preambulo) {
    findings.push({
      ruleId: 'LC95-ART6-PREAMBULO',
      layer: 'structural_lc95',
      severity: 'error',
      lc95Reference: 'LC 95/1998, art. 3º, I e art. 6º',
      message: 'Ausência de preâmbulo indicando o órgão competente e a fórmula de decretação/promulgação.',
    });
  } else {
    findings.push({
      ruleId: 'LC95-ART6-PREAMBULO',
      layer: 'structural_lc95',
      severity: 'ok',
      lc95Reference: 'LC 95/1998, art. 6º',
      nodeId: preambulo.id,
      nodeLabel: 'Preâmbulo',
      message: 'Preâmbulo presente.',
    });
  }

  // 2. Artigos próprios & Art. 1º (Objeto)
  const ownArticles = ownNodes.filter((n) => n.type === 'artigo');
  if (ownArticles.length === 0) {
    findings.push({
      ruleId: 'LC95-ART10-I-SEM-ARTIGOS',
      layer: 'structural_lc95',
      severity: 'error',
      lc95Reference: 'LC 95/1998, art. 10, I',
      message: 'Nenhum artigo encontrado na parte normativa da proposição.',
    });
  } else {
    const firstArt = ownArticles[0];
    if (firstArt.ordinalNumber !== 1) {
      findings.push({
        ruleId: 'LC95-ART7-ART1',
        layer: 'structural_lc95',
        severity: 'error',
        lc95Reference: 'LC 95/1998, art. 7º',
        nodeId: firstArt.id,
        nodeLabel: firstArt.label,
        message: `O texto inicia em "${firstArt.label}" em vez de "Art. 1º".`,
      });
    } else {
      findings.push({
        ruleId: 'LC95-ART7-ART1',
        layer: 'structural_lc95',
        severity: 'ok',
        lc95Reference: 'LC 95/1998, art. 7º',
        nodeId: firstArt.id,
        nodeLabel: firstArt.label,
        message: 'Art. 1º presente abrindo a parte normativa.',
      });
    }

    // Verifica sequência contínua dos artigos próprios
    let expectedNum = 1;
    let seqErrorFound = false;
    for (const art of ownArticles) {
      if (art.ordinalNumber !== undefined && !art.alphaSuffix) {
        if (art.ordinalNumber !== expectedNum) {
          seqErrorFound = true;
          findings.push({
            ruleId: 'LC95-ART10-SEQ-ARTIGO',
            layer: 'structural_lc95',
            severity: 'error',
            lc95Reference: 'LC 95/1998, art. 10, I',
            nodeId: art.id,
            nodeLabel: art.label,
            message: `Quebra ou duplicidade na numeração de artigos: esperado Art. ${expectedNum}, encontrado "${art.label}".`,
            recommendation: 'Avalie a renumeração controlada da proposição (se norma nova).',
          });
          expectedNum = art.ordinalNumber + 1;
        } else {
          expectedNum += 1;
        }
      }
    }
    if (!seqErrorFound) {
      findings.push({
        ruleId: 'LC95-ART10-SEQ-ARTIGO',
        layer: 'structural_lc95',
        severity: 'ok',
        lc95Reference: 'LC 95/1998, art. 10, I',
        message: `Numeração sequencial dos ${ownArticles.length} artigos íntegra (sem saltos ou duplicidades).`,
      });
    }
  }

  // 3. Regras de articulação por nó (Art. 10, I–VII) e Hierarquia
  const checkNodeAndChildren = (node: LegislativeNode, parent: LegislativeNode | null) => {
    // 3a. Hierarquia válida de desdobramento (Art. 10, II)
    const allowedParents = VALID_PARENT_MAP[node.type];
    if (allowedParents && (!parent || !allowedParents.includes(parent.type))) {
      findings.push({
        ruleId: 'LC95-ART10-II-HIERARQUIA',
        layer: 'structural_lc95',
        severity: 'error',
        lc95Reference: 'LC 95/1998, art. 10, II',
        nodeId: node.id,
        nodeLabel: node.label || node.type,
        message: `Desdobramento hierárquico inválido: "${node.type}" (${node.label}) subordinado a "${parent?.type ?? 'raiz'}".`,
      });
    }

    // 3b. Art. 10, I: Artigo ordinal até 9º e cardinal a partir de 10
    if (node.type === 'artigo' && node.ordinalNumber !== undefined) {
      const hasOrdinalSign = /[º°o]/.test(node.label);
      if (node.ordinalNumber <= 9 && !hasOrdinalSign) {
        findings.push({
          ruleId: 'LC95-ART10-I-ORDINAL',
          layer: 'structural_lc95',
          severity: 'warning',
          lc95Reference: 'LC 95/1998, art. 10, I',
          nodeId: node.id,
          nodeLabel: node.label,
          message: `Artigos de 1 a 9 devem usar numeração ordinal ("Art. ${node.ordinalNumber}º"), encontrado "${node.label}".`,
        });
      } else if (node.ordinalNumber >= 10 && hasOrdinalSign) {
        findings.push({
          ruleId: 'LC95-ART10-I-CARDINAL',
          layer: 'structural_lc95',
          severity: 'warning',
          lc95Reference: 'LC 95/1998, art. 10, I',
          nodeId: node.id,
          nodeLabel: node.label,
          message: `Artigos a partir do 10 devem usar numeração cardinal ("Art. ${node.ordinalNumber}"), encontrado "${node.label}".`,
        });
      }
    }

    // 3c. Art. 10, III: Parágrafo ordinal até 9º, cardinal a partir de 10
    if (node.type === 'paragrafo' && !node.isUniqueParagraph && node.ordinalNumber !== undefined) {
      const hasOrdinalSign = /[º°o]/.test(node.label);
      if (node.ordinalNumber <= 9 && !hasOrdinalSign) {
        findings.push({
          ruleId: 'LC95-ART10-III-ORDINAL',
          layer: 'structural_lc95',
          severity: 'warning',
          lc95Reference: 'LC 95/1998, art. 10, III',
          nodeId: node.id,
          nodeLabel: node.label,
          message: `Parágrafos de 1 a 9 devem usar numeração ordinal ("§ ${node.ordinalNumber}º"), encontrado "${node.label}".`,
        });
      } else if (node.ordinalNumber >= 10 && hasOrdinalSign) {
        findings.push({
          ruleId: 'LC95-ART10-III-CARDINAL',
          layer: 'structural_lc95',
          severity: 'warning',
          lc95Reference: 'LC 95/1998, art. 10, III',
          nodeId: node.id,
          nodeLabel: node.label,
          message: `Parágrafos a partir do 10 devem usar numeração cardinal ("§ ${node.ordinalNumber}"), encontrado "${node.label}".`,
        });
      }
    }

    // 3d. Art. 10, III: Parágrafo único vs § 1º isolado (para artigos fora de bloco alterador parcial)
    if (node.type === 'artigo' && !node.inAmendmentBlock) {
      const pars = node.children.filter((c) => c.type === 'paragrafo');
      if (pars.length === 1 && !pars[0].isUniqueParagraph) {
        findings.push({
          ruleId: 'LC95-ART10-III-PARAGRAFO-UNICO',
          layer: 'structural_lc95',
          severity: 'error',
          lc95Reference: 'LC 95/1998, art. 10, III',
          nodeId: pars[0].id,
          nodeLabel: `${node.label} ${pars[0].label}`,
          message: `O ${node.label} possui apenas um parágrafo ("${pars[0].label}"), devendo utilizar a expressão "Parágrafo único" por extenso.`,
        });
      } else if (pars.length > 1 && pars.some((p) => p.isUniqueParagraph)) {
        findings.push({
          ruleId: 'LC95-ART10-III-PARAGRAFO-UNICO-CONFLITO',
          layer: 'structural_lc95',
          severity: 'error',
          lc95Reference: 'LC 95/1998, art. 10, III',
          nodeId: node.id,
          nodeLabel: node.label,
          message: `O ${node.label} combina "Parágrafo único" com outros parágrafos numerados.`,
        });
      }
    }

    // 3e. Art. 10, IV: Sequência de incisos, alíneas e itens
    if (!node.inAmendmentBlock) {
      const incisos = node.children.filter((c) => c.type === 'inciso' && !c.alphaSuffix);
      for (let i = 0; i < incisos.length; i++) {
        if (incisos[i].ordinalNumber !== i + 1) {
          findings.push({
            ruleId: 'LC95-ART10-IV-SEQ-INCISO',
            layer: 'structural_lc95',
            severity: 'error',
            lc95Reference: 'LC 95/1998, art. 10, IV',
            nodeId: incisos[i].id,
            nodeLabel: `${node.label} ${incisos[i].label}`,
            message: `Quebra de sequência nos incisos de ${node.label}: encontrado "${incisos[i].label}" na posição ${i + 1}.`,
          });
          break;
        }
      }

      const alineas = node.children.filter((c) => c.type === 'alinea' && !c.alphaSuffix);
      for (let i = 0; i < alineas.length; i++) {
        if (alineas[i].ordinalNumber !== i + 1) {
          findings.push({
            ruleId: 'LC95-ART10-IV-SEQ-ALINEA',
            layer: 'structural_lc95',
            severity: 'error',
            lc95Reference: 'LC 95/1998, art. 10, IV',
            nodeId: alineas[i].id,
            nodeLabel: `${node.label} ${alineas[i].label}`,
            message: `Quebra de sequência nas alíneas de ${node.label}: encontrado "${alineas[i].label}" na posição ${i + 1}.`,
          });
          break;
        }
      }

      const itens = node.children.filter((c) => c.type === 'item');
      for (let i = 0; i < itens.length; i++) {
        if (itens[i].ordinalNumber !== i + 1) {
          findings.push({
            ruleId: 'LC95-ART10-IV-SEQ-ITEM',
            layer: 'structural_lc95',
            severity: 'error',
            lc95Reference: 'LC 95/1998, art. 10, IV',
            nodeId: itens[i].id,
            nodeLabel: `${node.label} ${itens[i].label}`,
            message: `Quebra de sequência nos itens de ${node.label}: encontrado "${itens[i].label}" na posição ${i + 1}.`,
          });
          break;
        }
      }
    }

    // 3f. Art. 10, VI e VII: Agrupamentos superiores (maiúsculas + romanos para Parte/Livro/Título/Capítulo)
    if (UPPERCASE_GROUPINGS.has(node.type)) {
      const isUpper = node.label === node.label.toUpperCase();
      if (!isUpper) {
        findings.push({
          ruleId: 'LC95-ART10-VI-CAIXA',
          layer: 'structural_lc95',
          severity: 'warning',
          lc95Reference: 'LC 95/1998, art. 10, VI',
          nodeId: node.id,
          nodeLabel: node.label,
          message: `Agrupamento "${node.label}" deve ser grafado em letras maiúsculas.`,
        });
      }
      const romanToken = node.label.split(/\s+/)[1]?.split('-')[0];
      if (
        node.type !== 'parte' &&
        romanToken &&
        !isValidRoman(romanToken)
      ) {
        findings.push({
          ruleId: 'LC95-ART10-VI-ROMANO',
          layer: 'structural_lc95',
          severity: 'error',
          lc95Reference: 'LC 95/1998, art. 10, VI',
          nodeId: node.id,
          nodeLabel: node.label,
          message: `Agrupamento "${node.label}" deve ser identificado por algarismo romano.`,
        });
      }
    }

    // 3g. Art. 12, III, "d": Artigos alteradores em bloco entre aspas devem ter (NR) ao final.
    // Exceção (art. 12, III, "b"): artigos novos acrescidos com sufixo alfabético (ex.: Art. 10-A) não levam "(NR)".
    if (node.inAmendmentBlock && node.type === 'artigo') {
      const subtree = flattenAst([node]);
      const nrCount = subtree.reduce(
        (acc, n) => acc + (formatNodeLine(n).match(/\(NR\)/g)?.length ?? 0),
        0
      );
      if (nrCount === 0) {
        if (!node.alphaSuffix) {
          findings.push({
            ruleId: 'LC95-ART12-IIID-NR-AUSENTE',
            layer: 'structural_lc95',
            severity: 'warning',
            lc95Reference: 'LC 95/1998, art. 12, III, "d"',
            nodeId: node.id,
            nodeLabel: node.label,
            message: `Artigo em bloco alterador de lei vigente (${node.label}) sem a indicação "(NR)" ao final.`,
            recommendation: 'Se houver alteração de redação ou acréscimo em artigo preexistente, encerre-o com "(NR)" uma única vez.',
          });
        }
      } else if (nrCount > 1) {
        findings.push({
          ruleId: 'LC95-ART12-IIID-NR-DUPLICADO',
          layer: 'structural_lc95',
          severity: 'error',
          lc95Reference: 'LC 95/1998, art. 12, III, "d"',
          nodeId: node.id,
          nodeLabel: node.label,
          message: `A indicação "(NR)" aparece ${nrCount} vezes em ${node.label}; deve constar uma única vez ao final do artigo alterado.`,
        });
      } else {
        findings.push({
          ruleId: 'LC95-ART12-IIID-NR',
          layer: 'structural_lc95',
          severity: 'ok',
          lc95Reference: 'LC 95/1998, art. 12, III, "d"',
          nodeId: node.id,
          nodeLabel: node.label,
          message: `Indicação "(NR)" corretamente posicionada uma única vez em ${node.label}.`,
        });
      }

      // Verifica se fechamento de aspas ou (NR) aparece em dispositivo intermediário do artigo alterado
      for (let idx = 0; idx < subtree.length - 1; idx++) {
        const sub = subtree[idx];
        const subLine = formatNodeLine(sub);
        const hasEarlyClose =
          Boolean(sub.quoteSuffix) ||
          /["”]\s*(?:\(NR\))?\s*$/.test(sub.text) ||
          /\(NR\)/.test(subLine);
        if (hasEarlyClose) {
          const nextSub = subtree[idx + 1];
          findings.push({
            ruleId: 'LC95-ART12-FECHAMENTO-POSICAO',
            layer: 'structural_lc95',
            severity: 'error',
            lc95Reference: 'LC 95/1998, art. 12, III, "d"',
            nodeId: node.id,
            nodeLabel: node.label,
            message: `Fechamento de bloco alterador (aspas e/ou "(NR)") posicionado em dispositivo intermediário (${sub.label || sub.type}), deixando dispositivos posteriores (${nextSub.label || nextSub.type}) fora das aspas do artigo.`,
            recommendation:
              'Mova as aspas de fechamento e a indicação "(NR)" para o final do último dispositivo alterado deste artigo.',
          });
          break;
        }
      }
    }

    // 3h. Marcadores de omissão (".....") indevidos em texto próprio de norma nova (Art. 12, III)
    if (!node.inAmendmentBlock && (isOmissionLine(node.text) || /\.{5,}/.test(node.text))) {
      findings.push({
        ruleId: 'LC95-OMISSAO-EM-NORMA-NOVA',
        layer: 'structural_lc95',
        severity: 'error',
        lc95Reference: 'LC 95/1998, art. 12, III',
        nodeId: node.id,
        nodeLabel: node.label || node.type,
        message:
          'Marcador gráfico de omissão/manutenção (".....") detectado no texto de norma nova; linhas pontilhadas só são admitidas em blocos alteradores de leis vigentes (art. 12).',
        recommendation:
          'Remova a linha pontilhada, mantendo integralmente os desdobramentos preservados do dispositivo.',
      });
    }

    // 3i. Linhas não classificadas (texto_livre)
    if (node.type === 'texto_livre') {
      findings.push({
        ruleId: 'LC95-TEXTO-NAO-ARTICULADO',
        layer: 'structural_lc95',
        severity: 'warning',
        lc95Reference: 'LC 95/1998, art. 10',
        nodeId: node.id,
        nodeLabel: 'Texto livre',
        message: `Trecho preservado sem classificação estrutural padrão: "${node.text.slice(0, 70)}..."`,
      });
    }

    for (const child of node.children) {
      checkNodeAndChildren(child, node);
    }
  };

  for (const root of ast) {
    checkNodeAndChildren(root, null);
  }

  // 4. Parte Final: Cláusula de Vigência (Art. 8º) e Cláusula de Revogação (Art. 9º)
  const vigenciaNode = ownNodes.find(
    (n) => n.type === 'artigo' && /\bentra\s+em\s+vigor\b/i.test(n.text)
  );
  if (!vigenciaNode) {
    findings.push({
      ruleId: 'LC95-ART8-VIGENCIA',
      layer: 'structural_lc95',
      severity: 'error',
      lc95Reference: 'LC 95/1998, art. 3º, III e art. 8º',
      message: 'Cláusula de vigência expressa não localizada na parte final da proposição.',
    });
  } else {
    const hasVacatioDias = /\b\d+\s*\(?[^)]*\)?\s*dias\b|\b(?:trinta|sessenta|noventa|cento\s+e\s+oitenta)\s+dias\b/i.test(
      vigenciaNode.text
    );
    const matchesArt8Par2 = /entra\s+em\s+vigor\s+ap[óo]s\s+decorridos\b/i.test(vigenciaNode.text);
    if (hasVacatioDias && !matchesArt8Par2) {
      findings.push({
        ruleId: 'LC95-ART8-PAR2-VACANCIA',
        layer: 'structural_lc95',
        severity: 'warning',
        lc95Reference: 'LC 95/1998, art. 8º, § 2º',
        nodeId: vigenciaNode.id,
        nodeLabel: vigenciaNode.label,
        message:
          'Cláusula de vigência com vacância em dias fora da fórmula padrão: "esta Lei entra em vigor após decorridos (número) dias de sua publicação oficial".',
      });
    } else {
      findings.push({
        ruleId: 'LC95-ART8-VIGENCIA',
        layer: 'structural_lc95',
        severity: 'ok',
        lc95Reference: 'LC 95/1998, art. 8º',
        nodeId: vigenciaNode.id,
        nodeLabel: vigenciaNode.label,
        message: `Cláusula de vigência expressa presente em ${vigenciaNode.label}.`,
      });
    }
  }

  // Cláusula de revogação genérica (Art. 9º)
  const genericRevocationNode = ownNodes.find((n) =>
    /revogam-se\s+as\s+disposi[çc][õo]es\s+em\s+contr[áa]rio/i.test(n.text)
  );
  if (genericRevocationNode) {
    findings.push({
      ruleId: 'LC95-ART9-REVOGACAO-GENERICA',
      layer: 'structural_lc95',
      severity: 'error',
      lc95Reference: 'LC 95/1998, art. 9º',
      nodeId: genericRevocationNode.id,
      nodeLabel: genericRevocationNode.label,
      message:
        'Cláusula de revogação genérica ("revogam-se as disposições em contrário") é vedada; as normas revogadas devem ser enumeradas expressamente.',
    });
  }

  return findings;
}
