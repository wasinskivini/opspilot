---

description: "Task list: Resiliência do modelo: nova tentativa e modelo de reserva"
---

# Tasks: Resiliência do modelo: nova tentativa e modelo de reserva

**Input**: Design documents from `specs/014-model-fallback/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: pedidos pela constituição (princípio V) e pela spec (SC-001 a SC-007). Em cada fase, os testes vêm antes da
implementação e devem falhar primeiro, salvo onde a tarefa diz que eles só comprovam algo já entregue. Nenhum teste usa rede.

**Organization**: a fase 2 cria a sessão de modelo e a leva até o grafo, ainda sem trocar nada. A US1 traz o `fetch` resiliente
(novas tentativas e reserva), a US2 comprova que uma falha passageira e o principal saudável não mudam nada, a US3 traz o 503, a
US4 o evento `fallback` e o log, e a US5 a variável de ambiente.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivo diferente, sem dependência de tarefa incompleta)
- **[Story]**: história da spec (US1 a US5)
- Projeto único: tudo em `src/` na raiz do repositório

---

## Phase 1: Setup

**Purpose**: linha de base

- [X] T001 Rodar `npm run typecheck` e `npm test` e confirmar que estão verdes, anotando o número de testes. Numa pasta
  temporária, fora do repositório, gravar: (a) o `shasum` dos arquivos da lista "Não mudam" de `plan.md`; (b) para 6 pedidos
  do `/chat` (roteados e com `strategy`, com e sem `reflect`, com e sem conversa), com o `ChatOpenAI` real de `createModel`
  sobre um `fetch` falso que sempre responde, o corpo de cada pedido HTTP, `metrics.llmCalls` e o trace. É a referência de
  FR-015

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: a sessão de modelo existe, o grafo a abre por pedido e a resposta traz `modelUsed`, ainda sem nova tentativa nem
reserva

**⚠️ CRITICAL**: nenhuma história começa antes desta fase.

- [X] T002 [P] Escrever `src/agents/model-resilience.test.ts` (deve falhar: o módulo não existe) com os casos de
  `classifyAttempt` de `contracts/model-resilience.md` (data-model.md `AttemptOutcome`) e as transições da sessão: começa em
  `primary`, `switched` no máximo uma vez, `none` ao esgotar, com e sem reserva (data-model.md `ModelSession.active`,
  `ModelSession.switched`, `ModelSession.tried`, `ModelSession.lastModel`); duas sessões abertas ao mesmo tempo por
  `ModelSessions.run` não se misturam, e cada uma é vista pelo código assíncrono que roda dentro dela
- [X] T003 Criar `src/agents/model-resilience.ts` com as constantes (data-model.md "Constantes"), `classifyAttempt` pura,
  `ModelSession` (data-model.md `ModelSession.primary`, `ModelSession.reserve`, `ModelSession.stage`, `ModelSession.active`,
  `ModelSession.switched`, `ModelSession.lastModel`, `ModelSession.tried`) e `createModelSessions` com `AsyncLocalStorage`
  (research R4)
- [X] T004 [P] Em `src/graph/production-graph.test.ts` (devem falhar), com uma `ModelSessions` falsa: cada nó marca a sua etapa
  (data-model.md `ModelSession.stage`), e `metrics.modelUsed` é o último modelo que respondeu ou, sem resposta, o principal
  (data-model.md `ChatMetrics.modelUsed`)
- [X] T005 Em `src/graph/production-graph.ts`, receber `sessions` no `GraphContext`, rodar o grafo dentro de `sessions.run` e
  preencher `modelUsed`; em `src/http/schemas.ts`, `metrics.modelUsed` (data-model.md `ChatMetrics.modelUsed`); em
  `src/http/server.ts`, a opção `sessions`, obrigatória como `router`. Ajustar `src/agents/conversation.ts`,
  `src/agents/conversation.test.ts`, `src/http/server.test.ts` e `src/summary-bench.ts` para passar uma sessão sem reserva, e
  `src/index.ts` com uma sessão provisória sobre o modelo atual (a US5 troca pela fábrica nova)

**Checkpoint**: `npm test` verde; toda resposta 200 traz `modelUsed` com o modelo principal.

---

## Phase 3: User Story 1 - O pedido continua quando o modelo principal cai (Priority: P1) 🎯 MVP

**Goal**: com o principal fora do ar, o pedido responde pela reserva, e o resto do pedido vai direto para ela.

**Independent Test**: `fetch` falso em que o principal sempre dá 503 e a reserva responde: 200, com 2 pedidos ao principal no
pedido inteiro.

### Tests for User Story 1 ⚠️

- [X] T006 [P] [US1] Em `src/agents/model-resilience.test.ts` (devem falhar), os casos de `resilientFetch` de
  `contracts/model-resilience.md` sobre tentativas e troca: sequências de 503, 429, 404, rede e prazo; a espera registrada
  pelo `sleep` injetado (data-model.md "Constantes"); a chamada seguinte à troca indo direto para a reserva; esgotar com e sem
  reserva, e falhar sem rede depois disso; abort antes, durante a tentativa e durante a espera; o corpo da reserva igual ao do
  principal salvo `model`; sem sessão, cada chamada recomeça pelo principal
- [X] T007 [P] [US1] Em `src/agents/model.test.ts` (devem falhar), com o `ChatOpenAI` real de `createModels` sobre `fetch` falso:
  um 503 gera exatamente 2 pedidos ao principal (e não 7, research R2) e a reserva responde em 1; `bindTools` e `withStructuredOutput`
  continuam funcionando; `temperature`, `baseURL` e o modelo configurado como hoje
- [X] T008 [US1] Implementar `resilientFetch` em `src/agents/model-resilience.ts` (contracts/model-resilience.md, "Uma
  chamada"; data-model.md `AttemptOutcome`). Sem log ainda (US4)
- [X] T009 [US1] Em `src/agents/model.ts`, `createModel` com `maxRetries: 0`, sem `timeout` do SDK e com o `fetch` resiliente, e
  `createModels`, que devolve também as `ModelSessions` (contracts/model-resilience.md)
- [X] T010 [US1] Em `src/http/server.test.ts`, com o `ChatOpenAI` real de `createModels` sobre `fetch` falso, o principal em 503
  e a reserva respondendo: 200 com o texto da reserva, `modelUsed` da reserva, a rota escolhida pela reserva (SC-005), 2
  pedidos ao principal no pedido inteiro (SC-007) e o pedido seguinte começando pelo principal

**Checkpoint**: MVP. O `/chat` responde com o principal fora do ar.

---

## Phase 4: User Story 2 - Uma falha passageira se resolve sem trocar de modelo (Priority: P1)

**Goal**: uma falha única no principal não aciona a reserva; com o principal saudável, nada muda.

**Independent Test**: principal que falha só na primeira tentativa: resposta do principal, nenhum pedido à reserva.

### Tests for User Story 2 ⚠️

- [X] T011 [US2] Em `src/http/server.test.ts` (comprova o que a US1 entregou; se falhar, corrigir `resilientFetch`): o principal
  falha uma vez e responde em seguida: `modelUsed` do principal, sem troca e sem pedido à reserva (SC-002). Repetir os 6 pedidos
  de T001 e comparar com a referência: corpos, `metrics.llmCalls` e trace idênticos, salvo `modelUsed` (FR-015, SC-004).
  Registrar o resultado em "Resultado"

**Checkpoint**: nenhuma mudança visível com o principal saudável.

---

## Phase 5: User Story 3 - Quando nada responde, o plantonista sabe na hora (Priority: P1)

**Goal**: sem nenhum modelo, 503 com os modelos tentados e as ferramentas já executadas; nada gravado.

**Independent Test**: principal e reserva em 503: resposta 503 `MODEL_UNAVAILABLE`, conversa intacta, nenhum aprendizado.

### Tests for User Story 3 ⚠️

- [X] T012 [P] [US3] Em `src/http/errors.test.ts` (deve falhar): `ModelUnavailableError` vira 503 `MODEL_UNAVAILABLE` com a
  mensagem do data-model e sem textos da conversa (data-model.md `ModelUnavailableError.code`, `ModelUnavailableError.models`,
  `ModelUnavailableError.toolsExecuted`); `ErrorBody` recusa `models` vazio
- [X] T013 [P] [US3] Em `src/graph/production-graph.test.ts` (devem falhar), com a sessão falsa esgotada e a estratégia em
  `stoppedBy: "error"`: lança `ModelUnavailableError` com os nomes dos eventos `observation` na ordem, sem gravar; com a sessão
  intacta e o mesmo erro (falha de ferramenta), o resultado parcial de hoje; sessão esgotada só no resumo, com a estratégia
  respondendo, não vira erro
- [X] T014 [US3] Criar `ModelUnavailableError` em `src/domain/errors.ts` (data-model.md `ModelUnavailableError.models`,
  `ModelUnavailableError.toolsExecuted`), o corpo `MODEL_UNAVAILABLE` em `src/http/schemas.ts`, o 503 em `src/http/errors.ts` e o
  lançamento no nó `resposta` de `src/graph/production-graph.ts` (research R6)
- [X] T015 [US3] Em `src/http/server.test.ts`, com o `ChatOpenAI` real sobre `fetch` falso e os dois modelos em 503: 503 em até
  5 s (SC-003), nada gravado, nenhum aprendizado, e o pedido seguinte continuando a conversa; com `list_alerts` executada antes
  da falha, `toolsExecuted: ["list_alerts"]`; sem reserva, `models` só com o principal; prazo total esgotado durante uma
  tentativa, o 504 de hoje

**Checkpoint**: o plantonista distingue uma resposta de uma queda.

---

## Phase 6: User Story 4 - Saber qual modelo respondeu e por que trocou (Priority: P2)

**Goal**: o evento `fallback` no trace, na etapa certa, e as linhas no stderr, sem textos.

**Independent Test**: principal que cai só na estratégia: um evento `fallback` no começo da seção da rota, com modelos, tipo e
tentativas.

### Tests for User Story 4 ⚠️

- [X] T016 [P] [US4] Em `src/graph/trace.test.ts` (devem falhar): o schema do evento `fallback` aceita e recusa o que o
  data-model diz (data-model.md `FallbackRecord.type`, `FallbackRecord.node`, `FallbackRecord.from`, `FallbackRecord.to`, `FallbackRecord.failure`,
  `FallbackRecord.attempts`), e `attributeNodes` o põe como primeiro evento do `contexto` (antes do `summarize`), do `roteador`
  (antes do `route`) e da rota
- [X] T017 [P] [US4] Em `src/agents/model-resilience.test.ts` (devem falhar): as linhas exatas de troca e de esgotamento de
  `contracts/model-resilience.md`, uma por acontecimento, com a etapa da sessão, e nenhuma linha no abort
- [X] T018 [US4] Em `src/graph/trace.ts`, o evento `fallback` em `ChatTraceEvent` e a posição em `attributeNodes` (research R5);
  em `src/graph/production-graph.ts`, passar `session.switched`
- [X] T019 [US4] Em `src/agents/model-resilience.ts`, o `log` injetado com as duas linhas (research R8)
- [X] T020 [US4] Em `src/http/server.test.ts`, com o `ChatOpenAI` real sobre `fetch` falso: principal em 503 a partir da
  estratégia, um único evento `fallback` no começo da rota e uma linha no stderr; mensagem, resposta e corpo do erro do
  provedor com um texto marcado, que não aparece no evento, no stderr nem no 503 (SC-006)

**Checkpoint**: toda troca explicada no trace e no stderr.

---

## Phase 7: User Story 5 - Configurar a reserva (Priority: P2)

**Goal**: `OPENROUTER_MODEL_FALLBACK` liga a reserva no servidor; um valor errado aparece na subida.

**Independent Test**: subir com a variável válida, vazia, inválida e igual ao principal.

### Tests for User Story 5 ⚠️

- [X] T021 [P] [US5] Em `src/config/env.test.ts` (devem falhar), os casos de `contracts/configuration.md` (data-model.md
  `OpenRouterConfig.fallback`)
- [X] T022 [US5] Em `src/config/env.ts`, `OPENROUTER_MODEL_FALLBACK` em `loadOpenRouterEnv`, com a recusa do valor igual ao
  principal (data-model.md `OpenRouterConfig.fallback`); em `src/index.ts`, `createModels(config, { reserve: config.fallback })`
  no lugar da sessão provisória de T005. Acrescentar a variável ao `.env.example`
- [X] T023 [US5] Em `src/index.test.ts`, a subida recusada com código 2 e a mensagem que nomeia a variável, e a subida com a
  reserva vazia

**Checkpoint**: feature completa no servidor.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [X] T024 [P] Atualizar `CLAUDE.md`: `OPENROUTER_MODEL_FALLBACK`, `metrics.modelUsed`, o evento `fallback`, o 503, e a
  convenção da sessão de modelo (todo acesso ao modelo no pedido passa por ela; fora dela, cada chamada recomeça pelo
  principal). Notas "Mudado na 014" em `specs/003-chat-http-endpoint/contracts/http-chat.md` (503),
  `specs/013-unified-graph/contracts/http-chat.md` e `specs/013-unified-graph/contracts/production-graph.md`
- [X] T025 Rodar `npm run typecheck` e `npm test` (verdes); conferir o `shasum` dos arquivos de T001; numa cópia do projeto,
  aplicar mutações ao código novo (`model-resilience.ts`, `model.ts`, `production-graph.ts`, `trace.ts`, `errors.ts`,
  `env.ts`) e confirmar que todas são detectadas
- [X] T026 Servidor de `src/index.ts` com provedor falso local, sem `.env`, com a tabela do passo 2 de
  `specs/014-model-fallback/quickstart.md`, inclusive as subidas recusadas. Parar o servidor e apagar a base
- [ ] T027 Passo 3 de `specs/014-model-fallback/quickstart.md` com o modelo real. **Gasta cota** (de 2 a 3 chamadas): só com a
  confirmação do usuário

---

## Dependencies & Execution Order

- **Setup**: primeiro; T011 compara com ele
- **Foundational (fase 2)**: depende do Setup; bloqueia todas as histórias
- **US1 (fase 3)**: depende da fase 2. T006 e T007 em paralelo; T008, T009, T010 em sequência
- **US2 (fase 4)**: depende da US1
- **US3 (fase 5)**: depende da US1 (esgotar a sessão). T012 e T013 em paralelo; depois T014, T015
- **US4 (fase 6)**: depende da US1. T016 e T017 em paralelo; T018 e T019 em arquivos diferentes; depois T020. Independe da US3
- **US5 (fase 7)**: depende da US1 (`createModels`); independe da US3 e da US4
- **Polish (fase 8)**: depois das histórias; T027 só com confirmação

### Parallel Example: User Story 1

```text
T006 src/agents/model-resilience.test.ts   (fetch resiliente isolado)
T007 src/agents/model.test.ts              (ChatOpenAI real sobre fetch falso)
```

### Parallel Example: User Story 4

```text
T016 src/graph/trace.test.ts               (schema e posição do evento)
T017 src/agents/model-resilience.test.ts   (linhas de log)
```

---

## Implementation Strategy

### MVP First

Fases 1 a 3: com a US1, o `/chat` responde com o principal fora do ar (a reserva é passada à fábrica nos testes). Validar com
T010, sem custo.

### Incremental Delivery

1. Fase 2: sessão por pedido e `modelUsed`, sem mudança de comportamento
2. US1: novas tentativas e reserva
3. US2: falha passageira e principal saudável, comprovados contra T001
4. US3: 503 com as ferramentas executadas
5. US4: evento `fallback` e log
6. US5: a variável liga tudo no servidor real
7. Polish: documentação, mutações e provedor falso; modelo real só com confirmação

---

## Notes

- Estratégias, roteador, resumo, aprendizado, arena, `learning-bench`, `route-bench` e MCP não mudam (lista em `plan.md`).
- Nenhuma tarefa lê o `.env`. Só a T027 gasta cota.

---

## Resultado (2026-12-15)

- **T011 (FR-015, SC-004)**: os 6 pedidos de referência têm os mesmos corpos HTTP, as mesmas chamadas (3, 4, 4, 3, 4, 3) e o
  mesmo trace antes e depois. A pasta temporária da T001 foi apagada por um reinício do computador. A referência foi refeita com
  o mesmo script numa cópia do projeto sem as mudanças da 014 (grafo, servidor, schemas e `model.ts` de antes).
- **T025**: typecheck limpo; 918 testes verdes (860 antes da 014). Os 48 arquivos que não deviam mudar têm data de modificação
  anterior à T001 (os `shasum` originais se perderam com a pasta). 32 mutações, todas detectadas; três testes foram
  reforçados para isso: abort na 2ª tentativa, tempo do abort durante a tentativa e reserva configurada no processo real.
- **T026**: todas as linhas do passo 2 do quickstart conferidas em `src/index.ts` com provedor falso. Com o principal em 503, a
  resposta da reserva sai em 0,53 s; com os dois em 503, o erro sai em 1,02 s.
- **T027**: aberta. Gasta cota e espera a confirmação do usuário.
