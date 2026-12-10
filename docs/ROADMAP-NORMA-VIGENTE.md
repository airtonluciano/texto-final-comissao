# Roadmap 2.0 — Verificação contra Norma Vigente (`normas.leg.br` / Senado Federal)

> **Status:** Planejado para a **2.0**  
> **Gatilho de início:** Iniciar apenas **após** a rodada real de testes com humanos sobre o Construtor de Texto Final (**0.1**) e, preferencialmente, após a **0.2** (Manual & Guias) e o lançamento **1.0** — ver [`ROADMAP.md`](ROADMAP.md).

---

## 1. Motivação Legislativa

Enquanto proposições que criam normas autônomas novas raramente dependem do estado externo de outras leis para validação estrutural, projetos de lei **alteradores de legislação vigente** frequentemente tramitam por meses ou anos entre a apresentação e a votação final em comissão ou plenário. Nesse intervalo, outras leis sancionadas podem modificar a mesma norma-alvo e provocar inconsistências silenciosas no texto aprovado:

- **Norma integralmente revogada:** o projeto ainda propõe alterar uma lei que já perdeu vigência.
- **Dispositivo já revogado ou inexistente:** a proposição altera ou suprime um artigo, parágrafo, inciso ou alínea que já foi revogado ou alterado anteriormente.
- **Colisões de numeração e estrutura:** por exemplo, o projeto tenta acrescentar um `inciso IV` que já passou a existir na redação vigente atual, ou propõe `§ 2º` onde ainda consta `Parágrafo único` (ou vice-versa).
- **Desacordo com a LC nº 95/1998 (art. 12) frente ao texto atual:** uso inadequado da marcação `(NR)`, ausência de sufixo alfabético (`-A`) onde seria exigido pela intercalação vigente, ou discrepâncias na preservação de desdobramentos.
- **Visão consolidada futura (apoio à relatoria):** simular como ficará a lei vigente após receber as alterações aprovadas no texto final da proposição.

---

## 2. Princípios Invioláveis (Blindagem do Core 0.x / 1.0)

Para que essa evolução nunca comprometa a confiabilidade e a previsibilidade do Construtor de Texto Final já validado na `0.1` / `1.0`:

1. **Isolamento físico e lógico:** toda a lógica de consulta, mapeamento de vigência e simulação viverá em módulo isolado (`src/normas/`), **sem alterar** `TurnWorkbench`, `turnEngine`, `verbatimLock`, `lc95Auditor` nem os exportadores Word (`.docx`) e PDF.
2. **Operação 100% somente-leitura e sob demanda:** o recurso aparecerá como painel/aba opcional no **Passo 3 (`QualityReportView.tsx`)**, executado apenas mediante clique explícito do usuário (ex.: *"Conferir normas vigentes"*).
3. **Zero interferência na Trava Verbatim e no modo offline:**
   - Nunca altera palavras nem edita automaticamente a AST final da proposição aprovada.
   - Mantém intacta a garantia matemática de `0 palavras externas`.
   - Em uso offline ou indisponibilidade de serviços externos, o Construtor de Texto Final continua operando 100% normalmente.
4. **Simulação claramente sinalizada:** qualquer projeção de "lei consolidada futura" será exibida exclusivamente como visualização auxiliar de apoio à relatoria.

---

## 3. Fontes Oficiais e Alicerces Já Prontos no Código

### Fontes de Dados Públicos do Congresso Nacional
- **API de Dados Abertos do Senado Federal (`legis.senado.leg.br/dadosabertos/legislacao`):**
  - Endpoints sem autenticação retornando JSON/XML por tipo/número/ano ou por URN (`/dadosabertos/legislacao/urn`).
  - Fornece metadados, vigência, relações de alteração/revogação por dispositivo e referência para o texto no `normas.leg.br`.
- **Portal `normas.leg.br` (SIGEN / URN-Lex):**
  - Identificação canônica por URN-Lex e data/versão — exemplo:  
    `https://normas.leg.br/?urn=urn:lex:br:federal:lei:2018-08-14;13709@2026-02-25`
  - Suporta endereçamento granular por dispositivo (`!<lexmlId>`, ex.: `!art7_par8`).

### Alicerces Já Existentes neste Repositório
- `src/io/lexmlImport.ts` e `src/core/ast/types.ts`: já preservam `externalRefUrns` e `lexmlId` nos nós da AST importados via pacotes LexML (`.zip` / `.xml`).
- `src/core/ast/parser.ts`: já segrega blocos alteradores do art. 12 da LC 95/1998 via `inAmendmentBlock` e `normalizedKey` hierárquica (ex.: `art.2.alt.art.7.par.8`).
- `src/io/xmlDom.ts`: parser XML puro em TypeScript pronto para uso no navegador e em testes Node sem dependências externas.

---

## 4. Riscos Técnicos Mapeados Antes de Codar

1. **Restrição de CORS no navegador (GitHub Pages):**
   - Como a aplicação é uma PWA estática sem backend próprio, chamadas `fetch()` diretas do browser para `normas.leg.br` ou `legis.senado.leg.br` dependem dos cabeçalhos CORS enviados por esses servidores.
   - **Contingência caso haja bloqueio de CORS:** suportar importação local de XML/JSON baixado pelo usuário do `normas.leg.br` (100% offline) e/ou avaliar um micro-proxy somente-leitura opcional (ex.: Cloudflare Worker).
2. **Cobertura desigual de compilação estruturada:**
   - Embora existam metadados para toda a legislação federal, nem todas as normas antigas possuem compilação estruturada integral por dispositivo no `normas.leg.br`.
   - O relatório deve sempre diferenciar *"Verificado contra texto compilado vigente"* de *"Compilação estruturada indisponível para esta norma (verificação parcial ou manual)"*.
3. **Complexidade do simulador de consolidação futura:**
   - Aplicar modificações, inserções, revogações e conversões (`Parágrafo único` ↔ `§ 1º`) sobre uma lei externa equivale a um segundo motor de consolidação; por isso fica isolado na **Fase 3**, sem bloquear as verificações objetivas das Fases 1 e 2.

---

## 5. Plano de Execução em 4 Fases Independentes

### Fase 0 — Spike Técnico de Rede, CORS e Schema (Sem Alterar UI)
- **Objetivo:** validar o acesso real a partir da origem de produção (`https://airtonluciano.github.io/texto-final-comissao/`) e mapear o contrato exato dos endpoints.
- **Atividades:**
  - Testar CORS e cabeçalhos `Accept` / formato XML/JSON em `legis.senado.leg.br/dadosabertos/legislacao` e `normas.leg.br`.
  - Inspecionar payloads reais de 3–4 normas distintas (leis recentes com compilação completa como a Lei nº 13.709/2018 e leis mais antigas com múltiplos diplomas alteradores).
- **Critério de saída:** decisão documentada entre fetch direto no browser, fallback por upload local de XML, ou micro-proxy read-only.

### Fase 1 — Mapa Offline de Normas Alteradas e Links Diretos
- **Objetivo:** entregar valor imediato 100% offline sem depender de APIs externas.
- **Atividades:**
  - Percorrer a AST final do projeto consolidado (`inAmendmentBlock` + cláusulas de revogação/alteração + `externalRefUrns`).
  - Extrair lista estruturada de normas vigentes tocadas e seus respectivos dispositivos (ex.: Lei nº 13.709/2018 → `art. 7º, § 8º`), inclusive para projetos importados via `.docx` ou texto colado.
  - Exibir no Passo 3 um quadro *"Normas Vigentes Referenciadas"* com links diretos para abrir o dispositivo correspondente no `normas.leg.br`.
- **Critério de saída:** 100% offline, testes unitários validando extração a partir de AST LexML e `.docx`.

### Fase 2 — Auditoria Bônus Somente-Leitura contra a Vigência Atual
- **Objetivo:** alertar sobre defasagens legislativas frente ao texto vigente na data da análise.
- **Alertas previstos (separados da nota LC 95 interna):**
  - Norma-alvo integralmente revogada ou declarada inconstitucional em controle concentrado (quando sinalizado nos metadados).
  - Dispositivo-alvo já revogado ou não encontrado na versão vigente atual.
  - Colisão de numeração ao tentar acrescentar dispositivo cujo identificador já existe hoje (ou divergência `Parágrafo único` ↔ `§ 1º`).
  - Inconsistências do art. 12 da LC nº 95/1998 frente ao estado atual da lei (uso indevido de `(NR)`, falta de sufixo `-A`, omissões incompatíveis).
- **Critério de saída:** execução sob demanda via botão dedicado no Passo 3, com fallback gracioso para ausência de rede ou falta de compilação estruturada.

### Fase 3 — Prévia Opcional da Lei Consolidada Futura
- **Objetivo:** oferecer visualização auxiliar de apoio à relatoria mostrando como a norma vigente ficará caso o projeto seja sancionado como está.
- **Atividades:**
  - Clonar em memória a estrutura da norma vigente obtida (API ou arquivo importado) e projetar alterações, acréscimos e revogações descritos nos blocos alteradores da AST final.
  - Exibir diff visual (*"Texto Vigente Hoje × Projeção após Aprovação"*), nunca mesclado ao texto final oficial da proposição.
- **Critério de saída:** rótulo explícito de *"Simulação auxiliar (somente visualização)"* e testes com múltiplos casos reais (incluindo acréscimos com sufixo `-A`, revogações e desdobramento de parágrafo único).

---

## 6. Checklist de Retomada (Pós-Testes Humanos da 0.1)

1. Consolidar o feedback da rodada de testes com humanos e estabilizar ajustes prioritários do fluxo `0.1` (importação, turnos, motor determinístico, exportação `.docx`/`.pdf`).
2. Abrir a **Fase 0** (validação de CORS e payloads reais de `normas.leg.br` e Senado Federal) antes de iniciar a implementação de UI.
3. Manter a arquitetura isolada (`src/normas/`) e somente-leitura para preservar integralmente a estabilidade do Construtor de Texto Final.
