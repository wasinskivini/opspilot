---

description: "Task list: Medição de contexto"
---

# Tasks: Medição de contexto

**Input**: Design documents from `specs/010-context-metrics/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: pedidos pelo usuário, pela spec (FR-017) e pela constituição (princípio V). Em cada fase, os testes vêm
antes da implementação e devem falhar primeiro, salvo onde a tarefa diz que eles só comprovam algo já entregue.

**Organization**: tarefas agrupadas por user story. A US1 entrega o total real, a US2 a divisão por fonte e a US3 o
script.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivo diferente, sem dependência de tarefa incompleta)
- **[Story]**: história da spec (US1, US2, US3)
- Projeto único: tudo em `src/` na raiz do repositório

---

## Phase 1: Setup

**Purpose**: linha de base

- [X] T001 Rodar `npm run typecheck` e `npm test` e confirmar que estão verdes. Gravar numa pasta temporária, fora do repositório, o `shasum` dos arquivos que não podem mudar: em `src/agents/`, `history.ts`, `memory.ts`, `memory-tools.ts`, `learning.ts`, `tools.ts`, `ops-tool-defs.ts`, `trace.ts` e `index.ts`; mais `src/arena.ts`, `src/arena.test.ts`, `src/bench.ts`, `src/bench.test.ts`, `src/learning-bench.ts`, `src/index.ts`, `src/http/errors.ts`, `src/mcp/*.ts`, `src/memory/*.ts` e `src/store/*.ts`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: os modelos falsos que informam uso e o caminho do callback até as chamadas

**⚠️ CRITICAL**: nenhuma história começa antes desta fase.

- [X] T002 [P] Em `src/agents/testing/scripted-model.ts`, repassar o `usage_metadata` da mensagem do roteiro para a resposta; sem ele, tudo como hoje. `npm test` continua verde
- [X] T003 [P] Criar `src/agents/testing/fake-openai.ts` a partir de `openAi` e `toolCall` de `src/agents/learning.test.ts`: o `ChatOpenAI` real com `fetch` falso, um roteiro de respostas, `usage` opcional por resposta, status de erro e os corpos enviados guardados para conferência. Trocar as cópias de `src/agents/learning.test.ts` por ele, sem mudar os casos
- [X] T004 Acrescentar testes do repasse de callbacks (devem falhar) a `src/agents/react.test.ts`, `src/agents/plan-and-execute.test.ts` (com e sem replanner) e `src/agents/reflection.test.ts`: um callback passado em `options.callbacks` vê o início e o fim de cada chamada ao modelo, uma vez só, no total de `metrics.llmCalls`; na reflexão, vê também o crítico e a regeneração; um callback que lança não muda o resultado (contracts/context.md, "Contrato das estratégias") (depende de T002)
- [X] T005 Em `src/agents/strategy.ts`, acrescentar data-model.md `RunOptions.callbacks`; em `src/agents/react.ts`, `src/agents/plan-and-execute.ts` e `src/agents/reflection.ts`, somá-los ao `LlmCallCounter` já passado ao modelo. `Metrics` e `RunResult` não mudam. Fazer T004 passar (depende de T004)

**Checkpoint**: qualquer observador passado nas opções vê todas as chamadas. Nenhuma saída mudou.

---

## Phase 3: User Story 1 - Saber quanto contexto cada pedido consumiu (Priority: P1) 🎯 MVP

**Goal**: toda resposta 200 traz `metrics.promptTokens`, a soma informada pelo provedor, ou nulo.

**Independent Test**: com um modelo falso que informa 1.000, 1.200 e 1.500 tokens em três chamadas, o `/chat`
responde com `promptTokens` igual a 3.700.

### Tests for User Story 1 ⚠️

- [X] T006 [P] [US1] Escrever `src/context/tokens.test.ts` (deve falhar: o módulo não existe) para `readPromptTokens`: valor presente; ausente, 0, negativo, fracionário ou de outro tipo, e saída sem mensagem → `null`, sem lançar
- [X] T007 [US1] Escrever `src/agents/context-meter.test.ts` (deve falhar) para o total real: soma de 3 chamadas; uma resposta sem uso → `null`; nenhuma chamada → `null`; chamada com erro fora da soma e sem torná-la nula quando outra foi respondida; saída estruturada; dois medidores em execuções simultâneas sobre o mesmo modelo não se misturam. Usar `ScriptedModel` e, para o erro 429 e o uso ausente, `src/agents/testing/fake-openai.ts` (depende de T003, T005)
- [X] T008 [US1] Acrescentar a `src/agents/conversation.test.ts` e `src/http/server.test.ts` os casos da US1 (devem falhar) e ajustar as comparações exatas de `metrics` que já existem: `promptTokens` com as duas estratégias reais e com `reflect: true`; nulo quando o provedor não informa; resposta parcial por limite e por falha; o aprendizado depois da resposta, com um modelo que informa uso, fora da soma; os corpos de 400, 404, 422, 500 e 504 iguais aos de hoje (depende de T002, T005)

### Implementation for User Story 1

- [X] T009 [US1] Criar `readPromptTokens(output)` em `src/context/tokens.ts`, pura, com zod, conforme contracts/context.md e research R1. Fazer T006 passar (depende de T006)
- [X] T010 [US1] Criar `ContextMeter` em `src/agents/context-meter.ts` com `awaitHandlers` e `total().promptTokens`, seguindo os estados de data-model.md "Estado do medidor" e research R5. Fazer T007 passar (depende de T007, T009)
- [X] T011 [US1] Em `src/agents/conversation.ts`, criar um medidor por pedido, passá-lo em `callbacks` e acrescentar `promptTokens` às métricas; em `src/http/schemas.ts`, acrescentar data-model.md `ChatResponse.metrics.promptTokens`. Fazer T008 passar; rodar `npm run typecheck` e `npm test` (depende de T008, T010)

**Checkpoint**: o `/chat` mostra o consumo real. Já é útil sozinho.

---

## Phase 4: User Story 2 - Saber de onde vem o contexto (Priority: P1)

**Goal**: `metrics.contextBreakdown` com a estimativa das seis fontes, nas mesmas chamadas.

**Independent Test**: o mesmo pedido sem conversa, com histórico e com memórias muda só a fonte correspondente na
primeira chamada.

### Tests for User Story 2 ⚠️

- [X] T012 [P] [US2] Acrescentar a `src/context/tokens.test.ts` (devem falhar) os casos de `estimateTokens` (vazio, 1, 4 e 5 caracteres, acentos, emoji) e de `ContextBreakdown` (as seis fontes obrigatórias, inteiros não negativos, campo a mais recusado)
- [X] T013 [US2] Acrescentar a `src/agents/context-meter.test.ts` (devem falhar) os casos de `splitContext` e das fontes em `total()`: cada linha da tabela de contracts/context.md; mensagem que imita os marcadores do histórico e das memórias; mensagem curta que se repete no texto; sem histórico; sem memórias; conteúdo reenviado em 3 chamadas conta 3 vezes; chamada com erro não conta; nenhuma chamada → zeros
- [X] T014 [US2] Acrescentar a `src/agents/context-meter.test.ts` (devem falhar), com `src/agents/testing/fake-openai.ts` e histórico, memórias e ferramentas reais: a soma dos caracteres separados é igual à do corpo enviado, em ReAct, plan-and-execute com e sem replanner e reflexão com uma regeneração; o corpo enviado é idêntico com e sem medidor; com mensagem de 4.000 caracteres e 12 mensagens de histórico no mesmo tamanho, medir soma menos de 10 ms (SC-002, SC-004) (depende de T013)
- [X] T015 [US2] Acrescentar a `src/agents/conversation.test.ts` e `src/http/server.test.ts` (devem falhar): `contextBreakdown` com histórico e memórias em 0 num pedido novo sem `userId`; histórico maior que 0 na continuação, com `message` só da mensagem nova; memórias maior que 0 com um fato lembrado; resultado de ferramenta em `execution`; nenhum trecho da mensagem, do fato ou do resultado em `metrics`

### Implementation for User Story 2

- [X] T016 [US2] Em `src/context/tokens.ts`, criar `CONTEXT_SOURCES`, `estimateTokens` e o schema data-model.md `ContextBreakdown` (`ContextBreakdown.instructions`, `ContextBreakdown.tools`, `ContextBreakdown.history`, `ContextBreakdown.memories`, `ContextBreakdown.message`, `ContextBreakdown.execution`). Fazer T012 passar (depende de T012)
- [X] T017 [US2] Extrair `describeTools(tools)` para `src/agents/prompts.ts` e usá-la em `src/agents/plan-and-execute.ts`, sem mudar o texto enviado; os testes que já existem comprovam
- [X] T018 [US2] Em `src/agents/context-meter.ts`, criar `splitContext` e receber data-model.md `ContextParts` (`ContextParts.composed`, `ContextParts.memories`, `ContextParts.history`, `ContextParts.message`, `ContextParts.toolList`, com a invariante de lá), somando `estimateTokens` de cada fonte por chamada respondida. Fazer T013 e T014 passarem (depende de T014, T016, T017)
- [X] T019 [US2] Em `src/agents/conversation.ts`, acrescentar data-model.md `ChatContext.tools`, montar as partes com `composeWithMemories` e `composeInput` e devolver `contextBreakdown`; em `src/http/server.ts`, passar as ferramentas do pedido, inclusive a de memória; em `src/http/schemas.ts`, acrescentar data-model.md `ChatResponse.metrics.contextBreakdown`. Fazer T015 passar; rodar `npm run typecheck` e `npm test` (depende de T015, T018)

**Checkpoint**: total real e divisão estimada em toda resposta 200.

---

## Phase 5: User Story 3 - Ver o contexto crescer numa conversa longa (Priority: P2)

**Goal**: um comando mostra a curva do contexto, turno a turno.

**Independent Test**: rodar o script contra um servidor falso e conferir linhas, conversa única e códigos de saída.

### Tests for User Story 3 ⚠️

- [X] T020 [US3] Escrever `src/scripts/conversa-longa.test.ts` (deve falhar: o script não existe) com todos os casos de contracts/conversa-longa.md, contra um servidor HTTP falso em porta efêmera e o script executado por `bash` como processo filho

### Implementation for User Story 3

- [X] T021 [US3] Criar `src/scripts/conversa-longa.sh`, executável e compatível com o bash 3.2, conforme contracts/conversa-longa.md e research R6: pelo menos 8 mensagens só de consulta, que façam sentido em sequência e sem pedir para abrir ou resolver incidentes; corpo montado com `jq`; limite de espera acima dos 180 s do servidor. Acrescentar `conversa-longa` aos scripts de `package.json`. Fazer T020 passar (depende de T020)
- [X] T022 [US3] Comprovar o script contra o servidor do projeto, sem gastar cota: subir `src/index.ts` numa porta livre, com base temporária e o `fetch` do provedor trocado por um falso que informa uso; conferir as 8 linhas, `historyMessages` de 0 a 12 e repetindo no 8º turno, e o histórico estimado por chamada crescendo do 2º ao 7º turno (SC-003). Registrar a saída no fim de `specs/010-context-metrics/tasks.md` (depende de T019, T021)

**Checkpoint**: as três histórias completas.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T023 [P] Atualizar `CLAUDE.md`: na linha `npm run dev`, `metrics.promptTokens` e `metrics.contextBreakdown`, com o link do contrato; a linha `npm run conversa-longa`, avisando do consumo de cota e de que precisa do servidor no ar; em Convenções, `src/context/` na camada Service, o medidor por pedido, a obrigação das estratégias de repassar `callbacks` e que a estimativa nunca substitui o valor real
- [X] T024 [P] Anotar em `specs/001-reasoning-core/contracts/reasoning-strategy.md` que `RunOptions` ganhou `callbacks` na 010 e que toda estratégia os repassa ao modelo
- [X] T025 Rodar `npm run typecheck` e `npm test`, comparar o `shasum` de T001 (todos iguais) e aplicar mutações temporárias em `src/agents/` e `src/context/tokens.ts` para conferir que os testes pegam: estratégia sem repassar `callbacks`, uso ausente somado como 0, chamada com erro contada, lista de ferramentas contada em `instructions`, e histórico contado em `message`
- [X] T026 Executar os passos 2 a 5 de `specs/010-context-metrics/quickstart.md` com o modelo real. **Gasta cota** (a conversa longa usa de 16 a 24 dos 50 pedidos diários): pedir confirmação antes. Registrar no fim deste arquivo, por turno, `promptTokens`, estimativa e diferença (SC-005, meta de 30%). Acima da meta, só documentar

---

## Dependencies & Execution Order

```text
Setup (T001) → Foundational (T002–T005) → US1 (T006–T011) → US2 (T012–T019) ─┐
                                                              US3 (T020–T021) ─┴→ T022 → Polish (T023–T026)
```

- **US1** depende só da base. Sozinha já é entregável.
- **US2** usa o medidor da US1 e edita os mesmos arquivos.
- **US3**: T020 e T021 só dependem do contrato e podem andar em paralelo com a US1 e a US2. T022 precisa das duas.
- **T026** é a única tarefa com custo.

### Within Each User Story

Testes → implementação → `npm run typecheck` e `npm test` verdes antes da próxima história.

### Parallel Opportunities

- **Foundational**: T002 e T003.
- **US1**: T006 enquanto T004 e T005 terminam.
- **US2**: T012 e T017 não se tocam.
- **US3**: T020 e T021 ao lado de qualquer tarefa da US1 ou da US2.
- **Polish**: T023 e T024.

## Parallel Example: User Story 3 ao lado da User Story 1

```text
Task: "T006 testes de readPromptTokens em src/context/tokens.test.ts"
Task: "T020 testes do script em src/scripts/conversa-longa.test.ts"
```

---

## Implementation Strategy

### MVP First

Setup + Foundational + **US1**: cada resposta diz quantos tokens de entrada custou.

### Incremental Delivery

1. US1 → o consumo real, inclusive da reflexão.
2. US2 → o que pesa em cada pedido.
3. US3 → a curva numa conversa longa.
4. Polish → documentação, mutações e, com confirmação, o modelo real.

## Notes

- `npm test` nunca chama o modelo real: só T026 tem custo, e pede confirmação.
- A regra de estimativa não muda para se aproximar do valor real.
- Commit só quando o usuário pedir; `git push` só com aprovação manual.

## Resultado (2026-12-14)

- **T001**: a primeira rodada teve 1 falha em 619, e as 5 seguintes passaram. Repetindo a suíte com a máquina
  ocupada, dois testes de tempo estouram o limite: o de `secret-guard` (50 ms) e o de recall com 1.000 fatos (200 ms).
  O primeiro passou a medir a melhor de 5 rodadas. O segundo está em `src/memory/`, que esta feature não muda, e pode
  falhar com a máquina muito carregada.
- **T022**: `conversa-longa.sh` contra o servidor do projeto, com um provedor falso. Os valores de `promptTokens` são
  inventados por ele e não dizem nada sobre o erro da estimativa:

```text
turno  promptTokens  estimativa  llmCalls  historyMessages
    1          3370        3393         2                0
    2          3793        3761         2                2
    3          3936        3881         2                4
    4          4083        4003         2                6
    5          4213        4111         2                8
    6          4358        4233         2               10
    7          4498        4349         2               12
    8          4502        4355         2               12
```

  Histórico estimado por chamada: 0, 184, 241, 301, 362, 417, 477 e 479. Cresce do 2º ao 7º turno e estabiliza no 8º
  (SC-003). Nenhum incidente aberto e nenhuma memória gravada.
- **T025**: 12 mutações, todas detectadas.
- **T026**: feita em 2026-12-14 com o modelo configurado no `.env`, numa base temporária. 25 chamadas ao todo: 16 na
  conversa longa, 7 nos pedidos avulsos e 2 do aprendizado.

| Turno | promptTokens | estimativa | diferença | llmCalls | historyMessages | real por chamada |
|---|---|---|---|---|---|---|
| 1 | 4.266 | 3.393 | -20,5% | 2 | 0 | 2.133 |
| 2 | 4.448 | 3.839 | -13,7% | 2 | 2 | 2.224 |
| 3 | 5.304 | 3.989 | -24,8% | 2 | 4 | 2.652 |
| 4 | 8.345 | 6.478 | -22,4% | 3 | 6 | 2.782 |
| 5 | 5.610 | 4.294 | -23,5% | 2 | 8 | 2.805 |
| 6 | 8.951 | 7.138 | -20,3% | 3 | 10 | 2.984 |
| 7 | 3.200 | 2.460 | -23,1% | 1 | 12 | 3.200 |
| 8 | 3.243 | 2.509 | -22,6% | 1 | 12 | 3.243 |

  **SC-005 atingido**: todos os turnos abaixo de 30%, e -21,4% no total. A estimativa ficou sempre abaixo do real. O
  total do turno sobe e desce com `llmCalls`; o crescimento do contexto aparece no valor por chamada, que foi de 2.133
  a 3.243 (+52%).

  Pedidos avulsos: com `reflect: true`, 3 chamadas e 5.383 tokens; com `userId` e um fato lembrado, `memories` em 122.
  O fato veio do aprendizado, e o copiloto respondeu o nome em outra conversa. Nenhum incidente aberto. Com o servidor
  parado, o script saiu com código 1 e a mensagem esperada.
