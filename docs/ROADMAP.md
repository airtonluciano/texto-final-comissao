# Roadmap Geral — Construtor de Texto Final

> Visão consolidada das etapas do projeto. Detalhes técnicos de cada etapa ficam em documentos próprios dentro de `docs/`.

| Etapa | Escopo | Status | Documento |
|---|---|---|---|
| **v1** | Construtor de Texto Final (consolidação em turnos, Trava Verbatim, Auditor LC nº 95/1998, importação/exportação offline) | ✅ Implantada no GitHub Pages | `README.md` |
| **v1.1** | Testes com humanos + estabilização dos ajustes prioritários | ⏳ Em andamento | — |
| **v1.2** | **Onboarding & Documentação:** assistente de primeiro uso, manual do usuário e guias de API Key | 📋 Planejada | Este documento (seção 2) |
| **v2** | Verificação contra Norma Vigente (`normas.leg.br` / Senado Federal) | 📋 Planejada | [`ROADMAP-NORMA-VIGENTE.md`](ROADMAP-NORMA-VIGENTE.md) |

**Ordem de execução:** v1.1 → v1.2 → v2. A v1.2 pode começar em paralelo à coleta de feedback da v1.1, mas o conteúdo do manual só deve ser finalizado após estabilizar os ajustes de fluxo decorrentes dos testes humanos (para evitar retrabalho de capturas de tela e textos).

---

## 1. v1.1 — Testes com Humanos e Estabilização

- Consolidar o feedback da rodada de testes da v1 (importação, turnos, interpretador determinístico, exportação `.docx`/`.pdf`).
- Corrigir ajustes prioritários sem violar as invariantes do `AGENTS.md`.
- Higiene técnica oportunista: revisar `npm audit`, avaliar code-splitting do bundle principal (~900 kB).

---

## 2. v1.2 — Onboarding & Documentação do Usuário

### 2.1. Princípios

1. **Offline-first preservado:** o assistente e o manual devem funcionar sem rede após a instalação da PWA (o manual entra no precache do Service Worker ou é empacotado junto ao build).
2. **Sem impacto no core:** nenhuma alteração em `turnEngine`, `verbatimLock`, `lc95Auditor`, interpretadores ou exportadores.
3. **Idioma:** `pt-BR` em todo o conteúdo.
4. **Segurança BYOK coerente com o `AGENTS.md` (seção 2.4):** os guias de API Key reforçam que a chave fica apenas no navegador do usuário (RAM ou cofre cifrado por PIN), nunca em arquivos de sessão.

### 2.2. Fase A — Assistente de Primeiro Uso (in-app)

- **Gatilho:** exibido automaticamente na primeira abertura (flag não sensível em `localStorage`, ex.: `onboarding.v1.concluido`), com opção *"Não mostrar novamente"* e botão **"Rever tour"** / **"Ajuda"** no cabeçalho.
- **Roteiro sugerido (5–7 passos curtos):**
  1. O que é o Construtor de Texto Final e o princípio da **fidelidade literal** (0 palavras externas).
  2. **Passo 1 — Entrada:** texto inicial (colado, `.txt`, `.docx`, LexML) e emendas (colado, `.txt`, ETA `.pdf`/`.xml`).
  3. **Passo 2 — Turnos:** uma emenda por vez, prévia em diff, aprovação, rollback; o que significa o alerta de **modo manual**.
  4. **Mapeador Manual Assistido** e o **conector LLM opcional (BYOK)** — com link para o guia de API Key.
  5. **Passo 3 — Relatório:** auditoria LC nº 95/1998, filtro *"Alertas & Erros"*, correções assistidas e certificado de integridade.
  6. **Exportação** (`.docx`, PDF, `.txt`, sessão `.json`) e salvamento automático.
  7. Instalação como aplicativo (PWA) e uso offline.
- **Implementação:** componente próprio leve (`src/components/onboarding/`) com destaque de elementos da interface, sem dependências pesadas; acessível via teclado (`Esc`, setas) e com `aria-*` adequados.
- **Testes:** renderização condicional da flag e navegação entre passos.

### 2.3. Fase B — Manual do Usuário com Gerador de Documentação

- **Gerador escolhido: [Starlight (Astro)](https://starlight.astro.build/)** — a validar em prova de conceito no início da fase.
  - **Motivos:** interface nativa em `pt-BR`, busca estática offline (Pagefind), Markdown/MDX, build leve (Astro usa Vite) e possibilidade de reutilizar componentes React do app via `@astrojs/react` quando necessário.
  - **Prova de conceito (critério de aceite):** build no GitHub Actions junto com o app, publicação em `/texto-final-comissao/manual/` (`base` configurado), busca funcionando offline após precache pelo Service Worker da PWA e tempo de CI aceitável.
  - **Plano B:** VitePress (caso a prova de conceito falhe). Descartados: Docusaurus (versionamento/i18n desnecessários aqui, busca offline só via plugin da comunidade, build mais pesado) e MkDocs Material (em modo de manutenção, com suporte apenas a correções críticas até maio de 2027; sucessor é o Zensical).
- **Estrutura proposta:** pasta `manual/` na raiz, publicada em `https://airtonluciano.github.io/texto-final-comissao/manual/` pelo mesmo workflow `deploy-pages.yml` (build do app + build do manual no mesmo artefato).
- **Sumário inicial:**
  1. Introdução e conceitos (turnos, fidelidade literal, LC nº 95/1998).
  2. Instalação como aplicativo (PWA) e uso offline.
  3. Importando o texto inicial (texto, `.txt`, `.docx`, LexML).
  4. Importando emendas (texto, `.txt`, ETA `.pdf`/`.xml`).
  5. Processando turnos: diff, aprovação, emenda prejudicada, rollback.
  6. Modo manual e Mapeador Manual Assistido.
  7. Conector LLM (BYOK) — ver seção 2.4.
  8. Relatório de qualidade e correções assistidas.
  9. Exportação e sessões.
  10. Perguntas frequentes e solução de problemas.
  11. Privacidade e segurança dos dados.
- **Capturas de tela:** geradas de forma reprodutível (ex.: script Playwright) a partir de textos fictícios — **nunca** usar proposições/emendas reais versionadas (regra de higiene do `AGENTS.md`).
- **Integração com o app:** links contextuais (ícone **?**) em cada passo apontando para a seção correspondente do manual.

### 2.4. Fase C — Guias de Obtenção e Configuração de API Key

Uma página por provedor no manual (e atalho **"Como obter minha chave?"** dentro do `LlmSettingsModal`), cobrindo: criação de conta, geração da chave, limites/custos do plano gratuito, valores exatos a preencher no app (Provedor, URL Base, Modelo) e teste de conexão.

| Provedor | Opção no app | URL Base | Observações a documentar |
|---|---|---|---|
| **Google Gemini** (Google AI Studio) | `Google Gemini API` | — | Recomendado; plano gratuito; geração da chave em aistudio.google.com |
| **OpenAI** | `Endpoint OpenAI-compatível` | `https://api.openai.com/v1` | Requer créditos pré-pagos |
| **OpenRouter** | `Endpoint OpenAI-compatível` | `https://openrouter.ai/api/v1` | Acesso a vários modelos (inclusive gratuitos) com uma única chave |
| **Groq** | `Endpoint OpenAI-compatível` | `https://api.groq.com/openai/v1` | Plano gratuito com limites de taxa |
| **Ollama (local)** | `Endpoint OpenAI-compatível` | `http://localhost:11434/v1` | Sem chave; dados não saem da máquina; exige configurar `OLLAMA_ORIGINS` para permitir a origem do GitHub Pages (CORS) |
| **Anthropic (Claude)** | `Anthropic Claude API` *(novo provedor dedicado — ver abaixo)* | — | Requer créditos pré-pagos; chamada direta do navegador exige o cabeçalho `anthropic-dangerous-direct-browser-access: true`; organizações podem bloquear CORS nas configurações do console |

- **Novo provedor dedicado `anthropic` (pré-requisito do guia do Claude):**
  - Adicionar `'anthropic'` em `LlmProviderType` (`src/core/ast/types.ts`), opção no `LlmSettingsModal` e ramo próprio em `callProviderRaw` (`src/core/interpreter/llmInterpreter.ts`) via `fetch` para `https://api.anthropic.com/v1/messages`, com cabeçalhos `x-api-key`, `anthropic-version` e `anthropic-dangerous-direct-browser-access: true` (sem SDK, para não inflar o bundle).
  - Mantém o mesmo System Prompt imutável e a validação obrigatória na Trava Verbatim; a chave segue as regras BYOK do `AGENTS.md` (RAM ou cofre cifrado por PIN).
  - Mensagem de erro amigável em `pt-BR` quando a organização bloquear CORS, apontando para a seção do guia.
  - Testes unitários do montador da requisição e do parser da resposta (sem chamadas de rede).

- **Conteúdo transversal:** boas práticas (chave dedicada para o app, limite de gastos no painel do provedor, revogação em caso de vazamento), funcionamento do cofre cifrado por PIN e o que acontece com os dados enviados ao provedor.
- **Validação:** cada guia testado ponta a ponta antes da publicação, com data de verificação no rodapé (as interfaces dos provedores mudam com frequência).

### 2.5. Critérios de Saída da v1.2

- Assistente exibido no primeiro uso, reabrível pelo cabeçalho e coberto por testes.
- Manual publicado com Starlight no GitHub Pages, disponível offline e com busca.
- Guias de API Key validados para Gemini, OpenAI, Anthropic (Claude), OpenRouter, Groq e Ollama; provedor `anthropic` implementado e testado.
- `npm test && npm run build` com 0 falhas; nenhuma invariante do `AGENTS.md` alterada.

---

## 3. v2 — Verificação contra Norma Vigente

Ver [`ROADMAP-NORMA-VIGENTE.md`](ROADMAP-NORMA-VIGENTE.md). Início condicionado à conclusão da v1.1 e, preferencialmente, da v1.2.
