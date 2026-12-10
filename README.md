# Texto Final de Comissão — Consolidador Legislativo (LC nº 95/1998)

Aplicação **PWA 100% offline-first** para consolidação de textos finais de proposições legislativas brasileiras a partir de um **texto inicial** e de **emendas aprovadas**, processadas **em turnos, uma por vez**, com estrito cumprimento à **Lei Complementar nº 95, de 26 de fevereiro de 1998** e garantia matemática de **fidelidade verbatim** (zero palavras alteradas ou inseridas externamente).

**Publicação esperada no GitHub Pages:** https://airtonluciano.github.io/texto-final-comissao/

## Principais Recursos

- **AST Legislativa Determinística (`src/core/ast/`):** reconhece Parte Preliminar (epígrafe, ementa, preâmbulo), agrupamentos superiores (Parte, Livro, Título, Capítulo, Seção, Subseção), dispositivos (Artigo, Parágrafo / Parágrafo único, Inciso, Alínea, Item), blocos alteradores entre aspas (Art. 12 da LC 95/1998 com sufixo `-A`, `(NR)` e `(revogado)`) e Fecho, preservando integralmente qualquer texto não classificado.
- **Trava Verbatim Estrita (`src/core/verbatim/`):** valida que toda inserção ou substituição existe literalmente na emenda do turno (tolerando apenas colapso de whitespace de layout) e gera prova global de `0 palavras externas` com hashes `SHA-256`.
- **Motor de Turnos Imutáveis (`src/core/engine/`):** processa 1 emenda por turno com diff palavra-a-palavra, detecção de remissões afetadas, marcação de emenda **prejudicada**, rollback para qualquer turno anterior e renumeração controlada (bloqueada automaticamente em blocos do Art. 12).
- **Modo Híbrido (100% Offline + Conector LLM BYOK Opcional):**
  - Interpretador determinístico offline para comandos canônicos + Mapeador Manual Assistido.
  - Conector opcional BYOK (Gemini API / OpenAI-compatible / Ollama local) com **System Prompt imutável** e validação obrigatória na Trava Verbatim.
  - **Proteção de API Keys:** mantidas apenas em memória RAM por padrão, com opção cifrada via Web Crypto (`PBKDF2` + `AES-GCM 256-bit` protegida por PIN) e isolamento total de arquivos de projeto/exportação.
- **Auditor Determinístico LC nº 95/1998 em 3 Camadas (`src/core/auditor/`):**
  1. Conformidade Estrutural Obrigatória (Arts. 3º–10º e 12º).
  2. Alertas Formais e de Remissão (Art. 11 e pontuação de enumerações).
  3. Certificado de Integridade Verbatim e nota/conceito de qualidade.
- **Importação & Exportação Offline:** entrada via texto colado, `.txt` e `.docx`; saída em `.docx` formatado segundo a LC 95/98, `.txt`, impressão/PDF, cópia rápida e sessão `.json` (com autosave automático em `IndexedDB`).

## Executando Localmente

```bash
npm ci
npm test
npm run dev
```

Para gerar o build de produção da PWA:

```bash
npm run build
npm run preview
```

## Publicação no GitHub Pages

O workflow em `.github/workflows/deploy-pages.yml` executa os testes (`npm test`), compila a PWA (`npm run build`) e publica `./dist` no GitHub Pages automaticamente a cada push na branch `main`.

> Caso ainda não esteja ativado no repositório, habilite em **Settings → Pages → Build and deployment → Source: GitHub Actions**.

## Roadmap (`0.1 → 0.2 → 1.0 → 2.0`)

- **`0.1` (piloto em andamento no GitHub Pages):** núcleo completo de consolidação, assistente interativo de primeiro uso, importação/exportação offline e estabilização a partir dos testes humanos.
- **`0.2`:** manual do usuário offline (Starlight), guias de obtenção de API Key por provedor e provedor dedicado Anthropic (Claude).
- **`1.0`:** lançamento oficial estável para adoção ampla nas comissões.
- **`2.0`:** implementação isolada e somente-leitura da **Verificação contra Norma Vigente** (`normas.leg.br` e Dados Abertos do Senado Federal), detalhada em [docs/ROADMAP-NORMA-VIGENTE.md](docs/ROADMAP-NORMA-VIGENTE.md).

Consulte o planejamento completo e as regras de versionamento (`a.b.c`) em [docs/ROADMAP.md](docs/ROADMAP.md).

