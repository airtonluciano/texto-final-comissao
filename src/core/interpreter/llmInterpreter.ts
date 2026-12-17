import { ASTOperation, LegislativeNode, LlmConfig } from '../ast/types';
import { findNodeByIdOrKey, flattenAst } from '../ast/parser';
import { verifyOperationsVerbatim } from '../verbatim/verbatimLock';
import { InterpretationResult } from './deterministicInterpreter';

/**
 * SYSTEM PROMPT 100% IMUTÁVEL (LOCKED).
 * O usuário não edita este prompt; o LLM atua exclusivamente como extrator de comandos estruturados
 * e toda saída passa obrigatoriamente pela Trava Verbatim determinística.
 */
const LOCKED_SYSTEM_PROMPT = `Você é um extrator determinístico de comandos de emendas legislativas brasileiras (LC nº 95/1998).
REGRA ABSOLUTA E INVIOLÁVEL:
- Você NUNCA pode reescrever, corrigir ortografia, ajustar pontuação, resumir ou acrescentar nenhuma palavra fora do texto literal da emenda recebida.
- Todo texto colocado em "newText", "newLabel" ou "replacementSubstring" DEVE ser cópia CARACTERE POR CARACTERE (verbatim) de um trecho existente no texto da emenda fornecida.
- PRESERVE SEMPRE as quebras de linha ("\\n") entre artigo, parágrafos, incisos, alíneas e itens em "newText" — NUNCA junte múltiplos dispositivos na mesma linha.
- SEPARAÇÃO POR DISPOSITIVO (REGRA ESTRUTURAL OBRIGATÓRIA):
  * Em "replace_node", coloque em "newText" APENAS o texto do próprio dispositivo-alvo (e eventuais filhos diretos se substituídos). NUNCA inclua um dispositivo irmão novo dentro do "newText" de um "replace_node" (ex.: NUNCA coloque o texto do § 3º dentro do "replace_node" do § 2º).
  * Quando a emenda alterar um dispositivo existente (ex.: § 2º) E acrescentar um dispositivo irmão novo (ex.: § 3º), emita DUAS operações separadas: (1) "replace_node" no § 2º apenas com o texto do § 2º, e (2) "insert_after" no § 2º apenas com o texto do § 3º (sem duplicar aspas/"(NR)" no § 2º; o motor transfere automaticamente o fechamento do bloco alterador para o novo dispositivo final).
  * Em alterações parciais de artigo com [ART12_ALTERACAO] que usem linhas pontilhadas para preservar caput, incisos ou parágrafos anteriores (ex.: "Art. 6º ....." / "....." seguidas de § 2º e § 3º), NUNCA emita "replace_node" no artigo inteiro sobrescrevendo os filhos preservados; emita operações cirúrgicas diretamente nos subdispositivos alterados ou acrescidos.
- Marcadores de manutenção/omissão em linha própria (ex.: ".....", "...................................", "…"):
  * Se o dispositivo-alvo NÃO tiver a marcação [ART12_ALTERACAO] (proposição de norma nova), NUNCA inclua essas linhas pontilhadas em "newText", pois elas apenas sinalizam a manutenção dos desdobramentos existentes (como parágrafos ou incisos não alterados pela emenda). Não remova reticências no meio de frases.
  * Se o dispositivo-alvo TIVER a marcação [ART12_ALTERACAO] (alteração de lei vigente sob o art. 12), preserve os marcadores pontilhados internos conforme constam na emenda; porém, quando a emenda alterar APENAS o caput (ou um único subdispositivo) e trouxer uma linha pontilhada final (".....") apenas indicando manutenção de parágrafos/incisos já existentes na AST, NÃO inclua essa linha pontilhada no "newText" do "replace_node" do caput.
- Todo texto colocado em "targetSubstring" DEVE ser cópia literal de um trecho existente no dispositivo-alvo da proposição. Ao suprimir expressão com "replacementSubstring": "", copie apenas o trecho exato citado na emenda (sem englobar o ponto final "." ou ";" de encerramento da frase, salvo se constar explicitamente dentro das aspas da emenda).
- Se a emenda mandar expressamente incluir um dispositivo em posição ocupada e "renumerando-se" os subsequentes (apenas quando o alvo NÃO tiver [ART12_ALTERACAO]), emita "insert_before" no alvo seguido de uma operação "renumber_siblings" no mesmo alvo.
- Se a emenda tentar alterar um dispositivo que já não existe na AST atual, retorne uma única operação com type "mark_prejudicada".
- Responda EXCLUSIVAMENTE com um objeto JSON válido no formato:
{
  "explanation": "Resumo curto em português do comando identificado",
  "operations": [
    {
      "type": "replace_node" | "replace_substring" | "insert_after" | "insert_before" | "insert_first_child" | "delete_node" | "renumber_siblings" | "mark_prejudicada",
      "targetNodeId": "ID exato do nó da AST fornecida",
      "newText": "Cópia LITERAL exata da emenda com quebras de linha preservadas (apenas se replace_node/insert_*)",
      "newLabel": "Opcional: preencha APENAS se newText não começar com o rótulo do dispositivo (se newText já começar com '§ 4º' ou 'Art. 3º', omita newLabel)",
      "targetSubstring": "Trecho LITERAL exato do nó atual (apenas se replace_substring)",
      "replacementSubstring": "Trecho LITERAL exato da emenda ou string vazia para supressão (apenas se replace_substring)",
      "reason": "Justificativa curta"
    }
  ]
}`;

function buildCompactAstContext(ast: LegislativeNode[]): string {
  const flat = flattenAst(ast);
  return flat
    .map((n) => {
      const snippet = n.text.length > 220 ? `${n.text.slice(0, 220)}...` : n.text;
      const altTag = n.inAmendmentBlock ? ' [ART12_ALTERACAO]' : '';
      return `- id="${n.id}" key="${n.normalizedKey}" type="${n.type}" label="${n.label}"${altTag}: ${snippet}`;
    })
    .join('\n');
}

function parseJsonFromLlm(rawContent: string): {
  explanation?: string;
  operations?: Array<Record<string, unknown>>;
} {
  const cleaned = rawContent
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  return JSON.parse(cleaned) as {
    explanation?: string;
    operations?: Array<Record<string, unknown>>;
  };
}

async function callProviderRaw(
  config: LlmConfig,
  apiKey: string,
  userMessage: string
): Promise<string> {
  if (config.provider === 'gemini') {
    const model = config.model || 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: LOCKED_SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: userMessage }] }],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Gemini API HTTP ${resp.status}: ${errText.slice(0, 200)}`);
    }
    const data = (await resp.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error('Resposta vazia da Gemini API.');
    return text;
  }

  // OpenAI-compatible (OpenAI, OpenRouter, Groq, Ollama local)
  const baseUrl = (config.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }

  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: config.model || 'gpt-4o-mini',
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: LOCKED_SYSTEM_PROMPT },
        { role: 'user', content: userMessage },
      ],
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`API LLM HTTP ${resp.status}: ${errText.slice(0, 200)}`);
  }
  const data = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error('Resposta vazia do endpoint LLM.');
  return text;
}

/**
 * Chama o LLM BYOK como extrator de comandos estruturados e aplica a Trava Verbatim
 * (com até 1 retry corretivo automático caso o modelo viole a literalidade).
 */
export async function interpretAmendmentWithLlm(
  amendmentRawText: string,
  currentAst: LegislativeNode[],
  config: LlmConfig,
  apiKey: string
): Promise<InterpretationResult> {
  const astSummary = buildCompactAstContext(currentAst);
  let userPrompt = `AST ATUAL DA PROPOSIÇÃO:\n${astSummary}\n\nTEXTO LITERAL DA EMENDA DESTE TURNO:\n"""\n${amendmentRawText}\n"""\n\nExtraia as operações JSON copiando literalmente os trechos da emenda.`;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const raw = await callProviderRaw(config, apiKey, userPrompt);
    const parsed = parseJsonFromLlm(raw);
    const rawOps = Array.isArray(parsed.operations) ? parsed.operations : [];

    const operations: ASTOperation[] = rawOps.map((item, idx) => {
      const targetNodeId = typeof item.targetNodeId === 'string' ? item.targetNodeId : undefined;
      const resolvedTarget = targetNodeId ? findNodeByIdOrKey(currentAst, targetNodeId) : null;
      return {
        id: `op_llm_${attempt}_${idx + 1}`,
        type: item.type as ASTOperation['type'],
        targetNodeId,
        targetDescription: resolvedTarget
          ? resolvedTarget.label || resolvedTarget.type
          : undefined,
        newText: typeof item.newText === 'string' ? item.newText : undefined,
        newLabel: typeof item.newLabel === 'string' ? item.newLabel : undefined,
        targetSubstring:
          typeof item.targetSubstring === 'string' ? item.targetSubstring : undefined,
        replacementSubstring:
          typeof item.replacementSubstring === 'string' ? item.replacementSubstring : undefined,
        reason: typeof item.reason === 'string' ? item.reason : undefined,
        proposedBy: 'llm_byok',
        confidence: 0.9,
      };
    });

    const check = verifyOperationsVerbatim(operations, amendmentRawText, currentAst);
    if (check.valid) {
      return {
        operations,
        confidence: 0.92,
        explanation:
          parsed.explanation ||
          'Operações extraídas via LLM BYOK e 100% aprovadas pela Trava Verbatim.',
        requiresManualReview: true, // Sempre revisado pelo operador antes de efetivar o turno
      };
    }

    if (attempt === 1) {
      const violationSummary = check.violations
        .map((v) => `${v.field}: ${v.message} ("${v.offendingText.slice(0, 80)}")`)
        .join('\n');
      userPrompt += `\n\nATENÇÃO: Sua resposta anterior foi BLOQUEADA pela Trava Verbatim:\n${violationSummary}\nCorrija copiando EXATAMENTE os caracteres presentes na emenda, sem alterar uma única letra ou pontuação.`;
    } else {
      throw new Error(
        `LLM bloqueado pela Trava Verbatim após 2 tentativas: ${check.violations
          .map((v) => v.message)
          .join(' | ')}`
      );
    }
  }

  return {
    operations: [],
    confidence: 0,
    explanation: 'Nenhuma operação válida produzida.',
    requiresManualReview: true,
  };
}
