# Roadmap Geral — Construtor de Texto Final

> Visão consolidada das etapas do projeto. Detalhes técnicos de cada etapa ficam em documentos próprios dentro de `docs/`.

| Etapa | Escopo | Status | Documento |
|---|---|---|---|
| **0.1** | **Piloto & Estabilização:** núcleo completo (consolidação em turnos, Trava Verbatim, Auditor LC nº 95/1998, importação/exportação offline incl. LexML/ETA e listas `.docx`), assistente interativo de primeiro uso + testes com humanos | ⏳ Em andamento (`v0.1.1`) | `README.md` + seção 1 |
| **0.2** | **Manual do Usuário & Guias de API Key:** manual offline com Starlight, guias por provedor e novo provedor dedicado Anthropic (Claude) | 📋 Planejada | Este documento (seção 2) |
| **1.0** | **Lançamento Oficial Estável:** consolidação final pós-piloto pronta para uso amplo nas comissões | 📋 Planejada | Este documento (seção 3) |
| **2.0** | **Verificação contra Norma Vigente** (`normas.leg.br` / Dados Abertos do Senado Federal) | 📋 Planejada | [`ROADMAP-NORMA-VIGENTE.md`](ROADMAP-NORMA-VIGENTE.md) |

**Ordem de execução:** `0.1 → 0.2 → 1.0 → 2.0`. A etapa **0.2** pode avançar em paralelo à coleta de feedback da **0.1**, mas os textos e capturas finais do manual devem ser fechados após estabilizar os fluxos testados com humanos (para evitar retrabalho).

---

## Política de Versionamento (`a.b.c` — SemVer)

O número de versão exibido discretamente ao lado do título na barra superior (`src/version.ts`, `APP_VERSION`) segue o padrão **`a.b.c`**:

- **`a` (`MAJOR` — Geração / Marco):**
  - `0.x.y` identifica a fase **piloto** com testes humanos e maturação dos fluxos.
  - **`1.0.0`** marca a primeira versão oficial estável para adoção ampla nas comissões.
  - **`2.0.0`** marca grandes saltos de arquitetura/produto (ex.: módulo de Verificação contra Norma Vigente).
  - *Quem decide:* alteração explícita do responsável pelo projeto.
- **`b` (`MINOR` — Etapa do Roadmap):**
  - Muda ao iniciar/concluir uma etapa do roadmap (`0.1`, `0.2`, `1.0`, `2.0`), sem quebrar compatibilidade dentro da geração atual.
  - Sempre que **`a` ou `b` sobe, `c` retorna para `0`** (ex.: `0.1.8` → `0.2.0`).
  - *Quem decide:* alteração explícita do responsável pelo projeto.
- **`c` (`PATCH` / Build — Ajustes contínuos):**
  - Incrementado a cada novo push publicado em `main` que altere o aplicativo (`src/`, build PWA) com correções, depuração ou incrementos dentro da mesma etapa `a.b` (ex.: `0.1.1` → `0.1.2`).
  - Commits exclusivos de documentação interna (ex.: `docs/`, `README.md`, `AGENTS.md`) **não** incrementam `c`.

---

## 1. 0.1 — Piloto, Assistente de Primeiro Uso e Estabilização

- **Já entregue na `0.1`:**
  - Núcleo completo do Construtor de Texto Final (turnos imutáveis, Trava Verbatim com hashes `SHA-256`, Auditor LC nº 95/1998 em 3 camadas, interpretador determinístico offline, conector LLM BYOK e importação/exportação `.docx`/`.pdf`/LexML/ETA).
  - **Assistente Interativo de Primeiro Uso** (`src/components/onboarding/`): exibido automaticamente na primeira abertura (flag `onboarding.v1.concluido` em `localStorage`), reabrível pelo botão **Ajuda**, com demonstração ao vivo dos 3 passos com dados fictícios e cobertura de testes (`tests/onboarding.test.ts`).
  - Ajustes prioritários da rodada inicial de testes: resolução de listas automáticas do Word (`word/numbering.xml` em `src/io/docxNumbering.ts`), normalização e auditoria de epígrafe sem número e badge discreto de versão na barra superior (`v0.1.1`).
- **Em aberto na `0.1`:**
  - Consolidar o restante do feedback da rodada de testes humanos (importação, turnos, interpretador determinístico, exportação `.docx`/`.pdf`).
  - Corrigir ajustes prioritários sem violar as invariantes do `AGENTS.md`.
  - Higiene técnica oportunista: revisar `npm audit`, avaliar code-splitting do bundle principal (~930 kB).

---

## 2. 0.2 — Manual do Usuário & Guias de API Key

### 2.1. Princípios

1. **Offline-first preservado:** o manual deve funcionar sem rede após a instalação da PWA (entra no precache do Service Worker ou é empacotado junto ao build).
2. **Sem impacto no core:** nenhuma alteração em `turnEngine`, `verbatimLock`, `lc95Auditor`, interpretadores determinísticos ou exportadores.
3. **Idioma:** `pt-BR` em todo o conteúdo.
4. **Segurança BYOK coerente com o `AGENTS.md` (seção 2.4):** os guias de API Key reforçam que a chave fica apenas no navegador do usuário (RAM ou cofre cifrado por PIN), nunca em arquivos de sessão.

### 2.2. Fase A — Manual do Usuário com Gerador de Documentação

*(Nota: o assistente de primeiro uso in-app já foi entregue na etapa `0.1`.)*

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
  7. Conector LLM (BYOK) — ver seção 2.3.
  8. Relatório de qualidade e correções assistidas.
  9. Exportação e sessões.
  10. Perguntas frequentes e solução de problemas.
  11. Privacidade e segurança dos dados.
- **Capturas de tela:** geradas de forma reprodutível (ex.: script Playwright) a partir de textos fictícios — **nunca** usar proposições/emendas reais versionadas (regra de higiene do `AGENTS.md`).
- **Integração com o app:** links contextuais (ícone **?**) em cada passo apontando para a seção correspondente do manual.

### 2.3. Fase B — Guias de Obtenção e Configuração de API Key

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

### 2.4. Critérios de Saída da `0.2`

- Manual publicado com Starlight no GitHub Pages, disponível offline e com busca.
- Guias de API Key validados para Gemini, OpenAI, Anthropic (Claude), OpenRouter, Groq e Ollama; provedor `anthropic` implementado e testado.
- `npm test && npm run build` com 0 falhas; nenhuma invariante do `AGENTS.md` alterada.

---

## 3. 1.0 — Lançamento Oficial Estável

Marco de promoção da fase piloto (`0.x`) para **`1.0.0`**, mediante confirmação do responsável pelo projeto quando:
- A rodada de testes humanos da `0.1` estiver estabilizada e sem pendências críticas.
- O manual offline e os guias de API Key da `0.2` estiverem publicados e validados.
- A suíte completa (`npm test && npm run build`) passar com 0 falhas e todas as invariantes do `AGENTS.md` preservadas.

---

## 4. 2.0 — Verificação contra Norma Vigente

Ver [`ROADMAP-NORMA-VIGENTE.md`](ROADMAP-NORMA-VIGENTE.md). Início condicionado à estabilização da `0.1` e, preferencialmente, após a `0.2` / `1.0`.
