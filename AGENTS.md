# AGENTS.md — Contexto e Diretrizes do Projeto

Este arquivo fornece contexto contínuo para agentes (incluindo instâncias locais do Antigravity após `git clone`) trabalharem com segurança neste repositório.

---

## 1. Visão Geral

- **Nome na interface:** **Construtor de Texto Final** (*"Criação da minuta do texto final para as comissões"*).
- **Propósito:** consolidar textos finais de proposições legislativas brasileiras a partir de um **texto inicial** e de **emendas aprovadas** (processadas **em turnos, uma por vez**), em estrita observância à **Lei Complementar nº 95, de 26 de fevereiro de 1998** e com fidelidade literal absoluta.
- **Stack & Hospedagem:** React + TypeScript + Vite (`vite-plugin-pwa`), aplicação **100% offline-first** publicada via GitHub Actions no GitHub Pages:
  - Repositório: `airtonluciano/texto-final-comissao`
  - Produção: `https://airtonluciano.github.io/texto-final-comissao/`
- **Idioma padrão:** Português do Brasil (`pt-BR`) em toda a interface, mensagens, rótulos, tags e testes.

---

## 2. Invariantes Inegociáveis (Nunca Violar)

### 2.1. Trava Verbatim Absoluta (`src/core/verbatim/verbatimLock.ts`)
- **Nenhuma palavra do texto consolidado pode ser alterada, inventada ou inserida externamente.**
- Toda operação mutativa (`replace_node`, `insert_after`, `insert_before`, `insert_first_child`, `replace_substring`) deve ser aprovada por `verifyOperationsVerbatim` e preservar `0 palavras externas` no certificado final (`SHA-256`).
- Em `replace_substring` supressivo, ajustes meramente mecânicos limitam-se a limpeza de espaço duplo ou pontuação terminal órfã na junção (nunca introduzir palavras novas).

### 2.2. Conformidade com a LC nº 95/1998
- **Articulação e hierarquia:** `Parte` / `Livro` / `Título` / `Capítulo` / `Seção` / `Subseção` → `Artigo` → `Parágrafo` (`Parágrafo único` / `§ 1º...`) → `Inciso` (`I –`, `II –`...) → `Alínea` (`a)`, `b)`...) → `Item` (`1.`, `2.`...). Cada dispositivo deve iniciar em linha própria (`splitInlineDevices`).
- **Parte preliminar & final:** Epígrafe integralmente em MAIÚSCULAS (art. 4º), presença da cláusula de vigência (art. 8º) e explicitação prévia de siglas na primeira ocorrência (art. 11, II, `"e"`).
- **Numeração (art. 10):** ordinal até `9º` e cardinal com ponto a partir de `10.` em artigos e parágrafos.
- **Blocos alteradores de lei vigente (art. 12, `inAmendmentBlock === true`):**
  - Preservar linhas pontilhadas (`.....`) dentro de blocos alteradores; remover linhas pontilhadas de manutenção em proposições de norma nova (`!inAmendmentBlock`).
  - Fechamento `” (NR)` (ou `" (NR)`) deve estar **exclusivamente** no último dispositivo do bloco alterador (transferido automaticamente quando novos dispositivos são inseridos ao fim do bloco; jamais duplicado em `(NR)`).
  - **Bloqueio de supressão direta e renumeração dentro de bloco alterador:** dispositivos alteradores suprimidos devem manter numeração com `(revogado)` e acréscimos intermediários utilizam sufixo alfabético (`-A`), conforme art. 12, III, `"b"` e `"c"`.

### 2.3. Interpretador Determinístico Conservador ("Anti-Monstro")
- Priorizar o modo offline (`src/core/interpreter/deterministicInterpreter.ts` e `structuredEtaInterpreter.ts`) para comandos legislativos canônicos, com funções pequenas, modulares e sem heurísticas frágeis.
- Diante de **qualquer ambiguidade** ou **colisão ordinal** (ex.: tentativa de acrescentar inciso/parágrafo que já existe sem cláusula válida `renumerando-se`), **falhar com segurança** retornando `requiresManualReview: true` para que o usuário atue via Mapeador Manual Assistido ou conector LLM (BYOK).

### 2.4. Segurança e Privacidade (BYOK)
- Sem login e sem backend: chaves de API pertencem exclusivamente a cada usuário no navegador.
- API keys ficam apenas em memória RAM por padrão, com persistência cifrada opcional via Web Crypto (`PBKDF2` + `AES-GCM 256-bit` protegido por PIN em `src/io/keyVault.ts`).
- **Nunca** exportar chaves em `.json` de sessão, **nunca** gravar em texto plano no `localStorage`/`IndexedDB`, e **nunca** permitir salvamento automático pelo gerenciador de senhas do navegador (campos fora de fluxo usuário/senha).
- **Não** expor interface para edição livre do System Prompt da LLM pelos usuários finais.

---

## 3. Decisões Vigentes de Produto e Fluxo

- **Entradas suportadas 100% offline (`src/io/` + `src/components/IntakeView.tsx`):**
  - Texto inicial: texto colado, `.txt`, `.docx` (fonte e parágrafos via JSZip/XML) e pacotes estruturados **LexML** (`.zip`, `.zip.zip` com `proposicao.xml` + `texto.xml`, `.xml`), preservando `lexmlId` canônico e `externalRefUrns`.
  - Emendas: texto colado, `.txt`, ou arquivos do **Editor de Emendas (ETA)** em `.pdf` (extração local do `emenda.xml` embutido em `/EmbeddedFile` com `FlateDecode` via `DecompressionStream`) e `.xml`, suportando `<ModoEdicao>emenda</ModoEdicao>`, `emendaTextoLivre` e `<SubstituicaoTermo>`, além de validação de compatibilidade contra a proposição inicial.
- **Descarte na importação:**
  - Ignorar tudo o que vier a partir de `JUSTIFICAÇÃO` / `JUSTIFICATIVA` na importação `.docx`/`.txt` do texto inicial.
  - Descartar integralmente `<Justificativa>` na importação de emendas ETA.
- **Fora do escopo atual (proposital):**
  - **Sem exportação XML/LexML.**
  - **Sem automação de Substitutivo integral** (quando aprovado, entra diretamente como o novo texto inicial da consolidação).
- **Exportação (`src/io/docxExport.ts` e `src/components/QualityReportView.tsx`):**
  - Preferir fonte **Arial** nos arquivos Word (`.docx`) e PDF.
  - A exportação PDF/impressão deve gerar a minuta **limpa do texto final** (sem o relatório de auditoria embutido).
- **Interface:**
  - Cabeçalho superior de 2 linhas fixo durante a rolagem; botão **Novo Projeto**; botão de instalação PWA exibido somente quando ainda não instalado; sem botão redundante de limpar chave na barra principal (já existe no modal).
  - Quando o interpretador offline cair no modo manual, usar estilo visual de **alerta** (não verde).
  - Tags de operação/modo em português; filtro no Passo 3 incluindo `"Alertas & Erros"`; ações automáticas com prévia em diff e edição manual reexecutando auditoria integral (e recalculando coerência sem quebrar integridade verbatim dos turnos).

---

## 4. Mapa de Arquivos do Repositório

- **Core AST & Formatação (`src/core/ast/`):**
  - `types.ts`: tipos da AST, operações (`OperationType`), metadados (`PropositionMetadata`, `StructuredAmendmentData`), turnos e relatório.
  - `parser.ts` / `serializer.ts` / `legislativeFormatting.ts` / `roman.ts`: parsing/serialização determinística (`parseLegislativeText` aceita `{ assumeNormativeContext }`), numeração romana/ordinal e normalização de dispositivos inline/linhas pontilhadas.
- **Trava Verbatim (`src/core/verbatim/`):**
  - `verbatimLock.ts` (`verifyOperationsVerbatim`, `findVerbatimSpan`) e `provenance.ts` (hashes `SHA-256`).
- **Motor de Turnos & Interpretadores (`src/core/engine/`, `src/core/interpreter/`):**
  - `turnEngine.ts` (`executeTurn`), `renumbering.ts`, `diff.ts`.
  - `deterministicInterpreter.ts` (offline por padrões canônicos, suporte a escopo de artigo hospedeiro `extractHostArticleScope`, acréscimo pai-filho ordinal e envelope pontilhado), `structuredEtaInterpreter.ts` (mapeamento direto por `lexmlId` / `normalizedKey`), `llmInterpreter.ts` (BYOK).
- **Auditor & Correções Assistidas (`src/core/auditor/`):**
  - `lc95Auditor.ts`, `structuralRules.ts`, `draftingRules.ts`, `finalReviewEngine.ts`.
- **Entrada, Saída e Cofre (`src/io/`):**
  - `lexmlImport.ts`, `etaAmendmentImport.ts`, `pdfEmbeddedXml.ts`, `xmlDom.ts`, `docxImport.ts`, `docxNumbering.ts`, `docxExport.ts`, `keyVault.ts`, `storage.ts`.
- **Interface React (`src/` e `src/components/`):**
  - `App.tsx`, `version.ts`, `IntakeView.tsx`, `TurnWorkbench.tsx`, `QualityReportView.tsx`, `LlmSettingsModal.tsx`, `onboarding/` (`OnboardingModal.tsx`, `onboardingSteps.ts`, `onboardingDemo.ts`), `styles/app.css`.
- **Testes (`tests/`):**
  - `parser.test.ts`, `verbatimLock.test.ts`, `turnEngine.test.ts`, `lc95Auditor.test.ts`, `finalReviewEngine.test.ts`, `docxImport.test.ts`, `lexmlImport.test.ts`, `onboarding.test.ts`.
- **Documentação:**
  - `README.md`, `docs/ROADMAP.md` (roadmap geral e política `a.b.c`), `docs/ROADMAP-NORMA-VIGENTE.md`.

---

## 5. Fluxo de Trabalho e Verificação Obrigatória

```bash
npm ci
npm test          # Vitest (8 suítes, 60 testes)
npm run build     # tsc -b && vite build + geração do Service Worker PWA
npm run dev       # Servidor local de desenvolvimento
```

- **Antes de qualquer commit em `main`:** executar `npm test && npm run build` e confirmar **0 falhas**.
- **Versionamento de build (`a.b.c` — SemVer):**
  - **`a` (`MAJOR`) e `b` (`MINOR`):** seguem as etapas de [`docs/ROADMAP.md`](docs/ROADMAP.md) (`0.1 → 0.2 → 1.0 → 2.0`) e só mudam mediante instrução explícita do usuário (zerando `c` para `0` quando `a` ou `b` sobe).
  - **`c` (`PATCH`/build):** incrementar `APP_VERSION` em `src/version.ts` (exibido discretamente ao lado do título na barra superior) a cada novo push em `main` que altere o aplicativo publicado; commits exclusivos de documentação interna não incrementam `c`.
- **Deploy:** o push em `main` dispara `.github/workflows/deploy-pages.yml` (`build-and-test` + `deploy` no GitHub Pages).
- **Higiene do repositório:** nunca commitar arquivos reais de proposições/emendas de teste (`.zip`, `.pdf`, `.docx`, `.json` de sessão) no Git.

---

## 6. Estado Atual & Próximos Passos

- A etapa **`0.1` (piloto)** está funcional e implantada no GitHub Pages (atualmente em `v0.1.1`, já incluindo o assistente interativo de primeiro uso e resolução de listas automáticas `.docx`), em rodada de testes com humanos.
- A visão consolidada das etapas e regras de versionamento está em [`docs/ROADMAP.md`](docs/ROADMAP.md): **`0.1`** (piloto, testes humanos e estabilização) → **`0.2`** (manual do usuário offline com Starlight, guias de API Key por provedor e novo provedor dedicado Anthropic) → **`1.0`** (lançamento oficial estável) → **`2.0`** (Verificação contra Norma Vigente).
- O plano da **`2.0` — Verificação contra Norma Vigente (`normas.leg.br` / Dados Abertos do Senado Federal)** está documentado em [`docs/ROADMAP-NORMA-VIGENTE.md`](docs/ROADMAP-NORMA-VIGENTE.md).
- **Regra de retomada:** iniciar a Fase 0 da `2.0` somente após a estabilização dos testes humanos da `0.1` (e preferencialmente após a `0.2` / `1.0`), mantendo o novo módulo (`src/normas/`) totalmente desacoplado e somente-leitura no Passo 3.
