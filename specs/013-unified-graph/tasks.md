---

description: "Task list: Grafo unificado com roteador de estratégia"
---

# Tasks: Grafo unificado com roteador de estratégia

**Input**: Design documents from `specs/013-unified-graph/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: pedidos pela constituição (princípio V) e pela spec (SC-001 a SC-006). Em cada fase, os testes vêm antes da
implementação e devem falhar primeiro, salvo onde a tarefa diz que eles só comprovam algo já entregue. Nenhum teste usa rede.

**Organization**: a fase 2 põe o `/chat` dentro do grafo, com um roteador injetado. A US1 traz o roteador real, a US2 o
override, a US3 o `node` em todo evento e a US4 a rota padrão quando o roteador falha.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivo diferente, sem dependência de tarefa incompleta)
- **[Story]**: história da spec (US1 a US4)
- Projeto único: tudo em `src/` na raiz do repositório

---

## Phase 1: Setup

**Purpose**: linha de base

- [X] T001 Rodar `npm run typecheck` e `npm test` e confirmar que estão verdes, anotando o número de testes. Numa pasta
  temporária, fora do repositório, gravar: (a) o `shasum` dos arquivos que não podem mudar, que são os da lista "Não mudam" de
  `plan.md`; (b) para 6 pedidos do `/chat` com `strategy` (`react` e `plan-and-execute`, com e sem `reflect`, com e sem
  conversa e `userId`), com estratégias reais e `ScriptedModel`, o texto recebido pela estratégia, `metrics.llmCalls` e o trace.
  É a referência de FR-018

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: o `/chat` passa a rodar no grafo, com um roteador injetado que ainda não chama o modelo

**⚠️ CRITICAL**: nenhuma história começa antes desta fase. No fim dela, os pedidos com `strategy` dão o mesmo resultado de T001,
mais `node`, `route` e `strategy`.

- [X] T002 [P] Escrever `src/graph/routes.test.ts` (deve falhar: o módulo não existe): `ROUTES` tem `react`,
  `plan-and-execute` e `reflection`, nessa ordem, cada uma com `when` não vazio (data-model.md `Route.create`, `Route.when`);
  `resolveRoute` cria a estratégia de cada rota; `reflect: true` envolve `react` e `plan-and-execute` na reflexão e não envolve
  de novo a rota marcada com `reflects` (data-model.md `Route.reflects`; FR-003a); nome fora do catálogo lança
  `UnknownStrategyError` com as três rotas em `validStrategies`; `DEFAULT_ROUTE` é `react`
- [X] T003 Criar `src/graph/routes.ts` com `Route`, `RouteCatalog`, `ROUTES`, `DEFAULT_ROUTE` e `resolveRoute` (research R4).
  `reflection` é `withReflection(createReactStrategy(deps), { model: deps.model })`. `src/agents/index.ts` não muda
- [X] T004 [P] Escrever em `src/graph/trace.test.ts` os testes das partes puras (devem falhar): `RouteEvent` e
  `ChatTraceEvent` aceitam e recusam o que o data-model diz (data-model.md `RouteEvent`, `ChatTraceEvent.node`,
  `RouteDecision.source`, `RouteDecision.failure` só com `fallback`, `RouteDecision.reason` de 1 a 200 caracteres); e
  `attributeNodes` dá `contexto` ao `summarize`, `roteador` ao `route`, o nome da rota aos eventos da estratégia e `resposta` ao
  último `answer`, inclusive quando a estratégia tem um `answer` reprovado antes do final
- [X] T005 Criar em `src/graph/trace.ts` os schemas `RouteDecision`, `RouteEvent` e `ChatTraceEvent` e a função pura
  `attributeNodes` (research R6; data-model.md `RouteDecision.route`, `RouteDecision.reason`, `RouteDecision.source`,
  `RouteDecision.failure`). Definir também a interface `Router` de `contracts/router.md`, ainda sem implementação
- [X] T006 Escrever em `src/graph/production-graph.test.ts` os testes do grafo com estratégias falsas e um `Router` falso
  (devem falhar): ordem dos nós e do trace, com e sem resumo; exatamente um `route`; a rota do `Router` leva ao nó certo; o
  texto recebido pela estratégia é o do `buildContext`; `metrics.llmCalls` e `metrics.latencyMs` somam o `RoutingResult` e a
  estratégia (research R7); prazo durante o roteador e durante a estratégia não grava nada; resposta parcial por limite e por
  erro traz o `route`; com `override`, o `Router` não é chamado e o `route` tem `source: "client"` e o motivo fixo do data-model
- [X] T007 Criar em `src/graph/production-graph.ts` o `createProductionGraph` (`contracts/production-graph.md`): `StateGraph`
  com os nós `contexto`, `roteador`, um por rota e `resposta`, e o estado de data-model.md `ProductionState` (`request`, `built`,
  `decision`, `outcome`, `result`, nenhum com nome de nó). Invocar só com o `signal`; medidor e contador explícitos em cada
  chamada (research R2)
- [X] T008 Em `src/agents/conversation.ts`, `runChat` passa a montar e invocar o grafo. `ChatContext` troca `strategy` por
  `routes`, `router`, `deps`, `reflect` e `override` (opcional). Ajustar `src/agents/conversation.test.ts` ao contexto novo, sem
  mudar o que cada teste confere, e acrescentar `node`/`route` onde ele compara o trace
- [X] T009 Em `src/http/schemas.ts`: `ChatRequest.strategy` opcional e sem padrão; `ChatResponse.trace` como `ChatTraceEvent[]`;
  `ChatResponse.strategy` novo (data-model.md `ChatResponse`). Em `src/http/server.ts`: opções `routes` (padrão `ROUTES`, no
  lugar de `catalog`) e `router` (obrigatória); com `strategy`, conferir o nome em `routes` antes de executar e repassá-lo como
  `override`
- [X] T010 Em `src/http/server.test.ts`: o harness troca `catalog` por `routes` e ganha um `Router` falso por padrão, que devolve
  `react` com `source: "router"`, `llmCalls: 0`, sem chamar o modelo. Os testes que usam `STRATEGIES` passam a usar `ROUTES`.
  Ajustar as comparações de trace ao `node` e ao `route`. Em `src/index.ts`, passar provisoriamente um `Router` que sempre
  escolhe `react` (substituído em T014). Rodar `npm run typecheck` e `npm test`: verdes

**Checkpoint**: o `/chat` roda no grafo. Com `strategy`, o mesmo texto e as mesmas chamadas de T001.

---

## Phase 3: User Story 1 - O copiloto escolhe como raciocinar (Priority: P1) 🎯 MVP

**Goal**: sem `strategy`, o roteador escolhe a rota com o modelo e explica em uma frase.

**Independent Test**: uma consulta simples e um pedido de várias etapas, sem `strategy`, com `ScriptedModel` decidindo a rota:
cada resposta traz o `route` com `source: "router"`, o `strategy` certo e os eventos da rota escolhida.

### Tests for User Story 1 ⚠️

- [X] T011 [P] [US1] Escrever `src/graph/router.test.ts` (deve falhar: o módulo não existe) com os casos de
  `contracts/router.md`, menos as falhas: `routerPrompt(ROUTES)` igual ao texto do contrato, linhas na ordem do catálogo e rota
  padrão no fim; cada rota válida devolvida com `source: "router"` e `llmCalls: 1` (data-model.md `RouterOutput`); motivo aparado
  e cortado em 200 caracteres (data-model.md `RouteDecision.reason`); `callbacks` repassados; com `fakeOpenAi`, o schema `route`
  enviado e a soma das fontes do `ContextMeter` igual ao corpo enviado (regra da 010)
- [X] T012 [P] [US1] Em `src/http/server.test.ts`, com o roteador real sobre `ScriptedModel` e as estratégias reais: sem
  `strategy`, uma rota `plan-and-execute` traz `plan`, `strategy: "plan-and-execute"` e `llmCalls` com 1 a mais que a
  estratégia; uma continuação numa conversa faz o roteador receber o mesmo texto que a estratégia (resumo, mensagens e fatos)

### Implementation for User Story 1

- [X] T013 [US1] Criar `src/graph/router.ts` com `routerPrompt`, `RouterOutput`, `createRouter` e `ROUTER_TIMEOUT_MS`
  (`contracts/router.md`; data-model.md "Constantes"): `withStructuredOutput(RouterOutput, { name: "route", method:
  "functionCalling" })`, sistema `routerPrompt(routes)`, usuário o texto montado, prazo com `runWithDeadline`, relógio injetado
- [X] T014 [US1] Em `src/index.ts`, criar o roteador com `createRouter({ model, routes: ROUTES })` e passá-lo ao `createApp`, no
  lugar do provisório de T010

**Checkpoint**: o roteador decide. MVP pronto.

---

## Phase 4: User Story 2 - Forçar uma estratégia quando for preciso (Priority: P1)

**Goal**: com `strategy`, vale a escolha do cliente, sem chamada ao roteador, e o resultado é o de antes da feature.

**Independent Test**: o mesmo pedido com `strategy`: `route.source` `client`, o roteador não é chamado e texto e chamadas
iguais aos de T001.

### Tests for User Story 2 ⚠️

- [X] T015 [P] [US2] Em `src/http/server.test.ts` (comprovam o que a fase 2 entregou; se algum falhar, corrigir): com o roteador
  real, `strategy` presente não gera nenhuma chamada a ele (o `ScriptedModel` do roteador fica intocado); `reflection` forçada
  com `reflect: true` passa pelo crítico uma vez; `strategy: "reflect:react"` e `"React"` dão 422 com as três rotas em
  `validStrategies`; `strategy` vazia ou `null` continua 400
- [X] T016 [US2] Repetir os 6 pedidos de T001 e comparar com a referência: texto recebido pela estratégia, `metrics.llmCalls` e
  os eventos do trace (sem `node` e sem `route`) idênticos (FR-018, SC-002). Registrar o resultado em "Resultado"

**Checkpoint**: override sem custo e sem mudança de comportamento.

---

## Phase 5: User Story 3 - Saber de onde veio cada passo (Priority: P2)

**Goal**: todo evento do trace do `/chat` traz a etapa que o produziu.

**Independent Test**: um pedido com resumo, rota, ferramentas e reflexão: todo evento tem `node`, na ordem do fluxo.

### Tests for User Story 3 ⚠️

- [X] T017 [P] [US3] Em `src/http/server.test.ts`: um pedido que refaz o resumo, roteado para `reflection` com uma reprovação,
  tem todo evento com `node` (data-model.md `ChatTraceEvent.node`); a sequência de nós é `contexto`, `roteador`, `reflection`… e
  `resposta`; o `answer` reprovado fica em `reflection` e só o final em `resposta`; e a resposta passa por `ChatResponse.parse`
  (SC-001). Comprovam T005 e T007; se algum falhar, corrigir `attributeNodes`

**Checkpoint**: trace legível por etapa.

---

## Phase 6: User Story 4 - Uma falha do roteador não derruba o pedido (Priority: P2)

**Goal**: falha, prazo ou rota inválida levam à rota `react`, com o tipo da falha no `route` e no stderr, sem textos.

**Independent Test**: `ScriptedModel` que falha, demora ou devolve rota inválida no roteador: resposta 200 pelo `react` e
`route.source` `fallback`.

### Tests for User Story 4 ⚠️

- [X] T018 [P] [US4] Em `src/graph/router.test.ts` (devem falhar): erro do modelo, mais de 10 s (relógio e prazo injetados),
  rota fora da lista, motivo vazio e formato inválido dão `react`, `source: "fallback"`, `failure` com o tipo e `llmCalls: 1`
  (data-model.md `RouteDecision.failure`); a linha `[ops-pilot] roteador: falhou (<tipo>)` no log, sem texto do modelo nem da
  mensagem; sinal abortado antes e durante lança o motivo, sem log
- [X] T019 [P] [US4] Em `src/http/server.test.ts` (devem falhar): roteador que falha dá 200 pelo `react`, com o `route` de
  `fallback`; prazo total esgotado durante o roteador dá o 504 de hoje e não grava nada

### Implementation for User Story 4

- [X] T020 [US4] Em `src/graph/router.ts`, a rota padrão: captura falhas, prazo e saída inválida, usa `failureType`
  (`src/agents/failure.ts`) e o `log` injetado, e relança só o motivo do `signal` (`contracts/router.md`, "Resultado")

**Checkpoint**: o roteador nunca derruba o pedido.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T021 [P] Escrever `src/route-bench.test.ts` (deve falhar) com os casos de `contracts/route-bench.md`, com modelo falso
- [X] T022 Criar `src/route-bench.ts` (`contracts/route-bench.md`) e o script `route-bench` em `package.json`, como o de
  `summary-bench`. Argumento ou ambiente inválido: código 2
- [X] T023 [P] Atualizar `CLAUDE.md`: o `/chat` com roteador (1 chamada a mais sem `strategy`), `reflection` como estratégia
  aceita, `npm run route-bench` (com custo) e a convenção do grafo (callbacks explícitos, nomes de estado). Notas "Mudado na
  013" em `specs/003-chat-http-endpoint/contracts/strategy-catalog.md`, `specs/003-chat-http-endpoint/contracts/http-chat.md`,
  `specs/010-context-metrics/contracts/context.md` e `specs/011-history-summary/contracts/http-chat.md`. Mencionar em
  `specs/010-context-metrics/contracts/conversa-longa.md` a chamada a mais por turno
- [X] T024 Rodar `npm run typecheck` e `npm test` (verdes); conferir o `shasum` dos arquivos de T001; numa cópia do projeto,
  aplicar mutações ao código novo (`routes.ts`, `router.ts`, `production-graph.ts`, `server.ts`) e confirmar que todas são
  detectadas
- [X] T025 Subir o servidor de `src/index.ts` com um provedor falso local e uma base temporária, numa porta livre, e conferir
  sem custo: pedido sem `strategy` (roteador e estratégia no provedor falso), com `strategy`, com `strategy` inválida e com o
  provedor do roteador fora do ar. Parar o servidor e apagar a base
- [ ] T026 Passos 2 e 3 de `specs/013-unified-graph/quickstart.md` com o modelo real. **Gasta cota** (de 5 a 8 chamadas): só com a
  confirmação do usuário
- [ ] T027 `npm run route-bench` com o modelo real (SC-005). **Gasta cota** (10 chamadas): só com a confirmação do usuário

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (fase 1)**: nada antes
- **Foundational (fase 2)**: depende de T001; bloqueia todas as histórias
- **US1 (fase 3)**: depende da fase 2
- **US2 (fase 4)**: depende da fase 2; T016 depende de T001
- **US3 (fase 5)**: depende da fase 2; T017 usa o roteador real, então vem depois de T013
- **US4 (fase 6)**: depende de T013
- **Polish (fase 7)**: T021 e T022 dependem de T013 e T020; T026 e T027 por último

US1 → US4 → Polish. US2 pode correr junto com a US1 depois da fase 2.

### Within Each User Story

Teste antes da implementação e falhando; depois a implementação; depois `npm run typecheck` e `npm test` verdes.

### Parallel Opportunities

- T002 e T004: arquivos diferentes
- T011 e T012: arquivos diferentes
- T015 e T011: arquivos diferentes, depois da fase 2
- T018 e T019: arquivos diferentes
- T021 e T023

---

## Parallel Example: User Story 1

```text
T011 src/graph/router.test.ts       (roteador isolado)
T012 src/http/server.test.ts         (roteador real no /chat)
```

Depois: T013 e T014, em sequência.

---

## Implementation Strategy

### MVP First

Fases 1 e 2, depois a US1 (T011 a T014): o `/chat` roteia com o modelo. Parar e validar com T025, sem custo.

### Incremental Delivery

1. Fase 2: grafo com roteador fixo, sem mudança visível além de `node`, `route` e `strategy`
2. US1: o roteador decide
3. US2: override comprovado igual ao de antes
4. US3: `node` comprovado em todo evento
5. US4: falhas do roteador viram rota padrão
6. Polish: bench, documentação, mutações e servidor real com provedor falso; modelo real só com confirmação

---

## Notes

- `src/context/`, as estratégias, a arena, o bench e o MCP não mudam (lista em `plan.md`).
- Nenhuma tarefa lê o `.env`. T026 e T027 são as únicas que gastam cota.

---

## Resultado

- **T001** (linha de base): typecheck limpo e 801 testes verdes. Referência dos 6 pedidos e `shasum` dos 43 arquivos que não
  mudam, numa pasta temporária fora do repositório.
- **T016** (FR-018, SC-002): os 6 pedidos com `strategy` (`react`, `react` + `reflect`, `plan-and-execute`,
  `plan-and-execute` + `reflect`, `react` em conversa e `react` com `userId`) repetidos depois da fase 2 e de novo depois da
  US1, com o roteador real no lugar e um roteador que falharia se fosse chamado: status, texto recebido pela estratégia,
  `metrics.llmCalls` (2, 3, 3, 4, 1, 2), resposta, `stoppedBy`, reflexão e eventos do trace (sem `node` e sem `route`)
  **idênticos** aos de T001.
- **T024**: typecheck limpo e 860 testes verdes (801 na linha de base). Os 43 arquivos de T001 com o mesmo `shasum`. Numa
  cópia do projeto, 17 mutações em `routes.ts`, `router.ts`, `production-graph.ts`, `server.ts` e `trace.ts`, **17/17
  detectadas**: envolver sempre na reflexão, aceitar nome herdado, cortar o motivo sem reticências, rota padrão errada, não
  relançar o abort, mensagem do erro no log, aceitar motivo vazio, falha sem contar a chamada, tabela em ordem inversa,
  roteador sem callbacks, roteador sem o medidor, override chamando o roteador, `llmCalls` sem o roteador, `reflect`
  ignorado, `strategy` do cliente ignorada, nome não validado e o primeiro `answer` como resposta.
- **T025**: servidor de `src/index.ts` numa porta livre, com base temporária, sem `.env` e com o `fetch` trocado só para o
  OpenRouter. Sem `strategy`: as três rotas escolhidas pelo roteador falso (`react` com 2 chamadas, `plan-and-execute` com 4,
  `reflection` com 3), `promptTokens` somando o roteador e `node` em todo evento. Com `strategy: "react"`: 1 chamada, nenhuma
  ao roteador, `source: "client"`. `"React"`: 422 com as três rotas. Provedor do roteador respondendo 503: 200 pelo `react`
  com `source: "fallback"` e a linha `[ops-pilot] roteador: falhou (TIMEOUT)` no stderr. O tipo é `TIMEOUT`, e não o 503,
  porque o SDK repete a chamada (3 tentativas) até acabar o prazo de 10 s do roteador; nesse caso, o pedido leva mais de 10 s.
  Servidor parado e base apagada.
