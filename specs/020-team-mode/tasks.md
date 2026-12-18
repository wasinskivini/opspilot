---

description: "Task list: Modo equipe"
---

# Tasks: Modo equipe

**Input**: Design documents from `specs/020-team-mode/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: pedidos pela constituição (princípio V) e pela spec (SC-001 a SC-006). Em cada fase, os testes vêm antes da
implementação e devem falhar primeiro. Nenhum teste usa rede nem modelo real; as tarefas marcadas **(custo)** usam o modelo real
e só rodam depois de informar a cota ao usuário.

**Organization**: a fase 2 põe o evento `handoff` nos dois lados do contrato (servidor e tela), porque o teste de contrato da
tela e os `switch` sem `default` não deixam um lado mudar sem o outro. A US1 entrega a equipe e a rota; a US2, a apresentação
do `handoff` no "ver raciocínio"; a US3, o roteador e o route-bench; a US4, o teto e as falhas.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivo diferente, sem dependência de tarefa incompleta)
- **[Story]**: história da spec (US1 a US4)
- Servidor em `src/`, tela em `web/src/`

---

## Phase 1: Setup

**Purpose**: linha de base

- [X] T001 Rodar `npm run typecheck` e `npm test` e confirmar que estão verdes, anotando o número de testes do servidor e da
  tela. Numa pasta temporária, fora do repositório, gravar o `shasum` dos arquivos da lista "Não mudam" de `plan.md`, para
  conferir FR-016 na T031

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: o tipo de evento `handoff` existe no trace do servidor, no log e na tela, com apresentação mínima

**⚠️ CRITICAL**: nenhuma história começa antes desta fase. No fim dela, `npm run typecheck` e `npm test` estão verdes e nenhuma
rota produz `handoff` ainda.

- [X] T002 [P] Escrever em `src/agents/trace.test.ts` (deve falhar): `TraceEvent` aceita `handoff` com `turn` de 1 a 8, `to`
  em `HandoffTarget` e `brief` não vazio; recusa `turn` 0 ou 9, `to` fora do enum, `failure` com `to` diferente de `fim` e
  `brief` vazio sem `failure` (data-model.md `Handoff.turn`, `Handoff.to`, `Handoff.brief`, `Handoff.failure`,
  `HandoffEvent`); `ChatTraceEvent` (`src/graph/trace.ts`) aceita o mesmo evento com `node` e aplica as mesmas regras; e
  `formatTrace` escreve uma linha `handoff` com o turno, o destino e o `brief` em uma linha (com `failure`, o tipo)
- [X] T003 Em `src/agents/trace.ts`, criar `HandoffTarget` e o evento `handoff` em `TraceEvent`, e o caso em `eventBody`
  (research R7; data-model.md `Handoff.turn`, `Handoff.to`, `Handoff.brief`, `Handoff.failure`). A regra de
  `failure`/`brief` fica num `superRefine` da própria opção: `ChatTraceEvent` faz `option.extend(node)`, e no zod instalado
  (4.6.7) o refinamento sobrevive ao `extend` (conferido em 2026-12-18). `src/graph/trace.ts` não muda; o teste da T002
  confirma a regra também no `ChatTraceEvent`
- [X] T004 [P] Escrever em `src/obs/events.test.ts` (deve falhar): `traceMetadata` de um `handoff` traz `turn`, `to`,
  `failure` e `chars` (tamanho do `brief`), e nenhum texto do `brief`
- [X] T005 Em `src/obs/events.ts`, acrescentar `turn` a `TraceLine` e o caso `handoff` em `traceMetadata`
- [X] T006 [P] Na tela: em `web/src/api/schemas.ts`, `handoff` entra em `KNOWN` (contracts/web-ui.md "Schemas e testes"); em
  `web/src/components/TraceEvent.tsx`, um caso mínimo em `present`, com o rótulo "Passagem" e os dados por `DataView` (a US2
  troca pelo corpo final); em `web/src/testing/fake-api.ts`, o `FULL_TRACE` ganha um `handoff` para um papel e um com
  `to: "fim"`, e o cenário "evento novo" passa a inventar o tipo `votação`; em `web/src/api/schemas.test.ts` e
  `web/src/components/Reasoning.test.tsx`, os exemplos de evento desconhecido trocam `handoff` por `votação`. Rodar
  `npm test -w web`: o teste de contrato (`web/src/api/contract.test.ts`) passa sem mudança

**Checkpoint**: `npm run typecheck` e `npm test` verdes; o número de testes só cresceu.

---

## Phase 3: User Story 1 - Uma equipe investiga, planeja e age (Priority: P1) 🎯 MVP

**Goal**: a rota `team` roda supervisor, analista, planejador e executor sobre o quadro, e o executor só faz o que o plano diz

**Independent Test**: `POST /chat` com `strategy: "team"` e um `ScriptedModel` que manda o supervisor chamar analista,
planejador e executor e encerrar: 200, o incidente no store, um `handoff` por decisão com `node: "team"` e o `answer` do
fechamento em `resposta`.

### Tests for User Story 1

- [X] T007 [P] [US1] Escrever `src/team/plan-guard.test.ts` (deve falhar: o módulo não existe): `checkAction` devolve
  `no-plan` com plano nulo, `not-in-plan` com par ausente, `already-attempted` com par já tentado (inclusive repetido num plano
  novo) e permite o par do plano ainda não tentado (data-model.md `Ledger`, `PlannedAction.action`, `PlannedAction.target`);
  `guardTools` mantém nome, descrição e schema das ferramentas originais, devolve
  `{"error":{"code":"OUT_OF_PLAN",…}}` sem chamar a original quando recusa (mensagens de contracts/team.md "Conferência do
  plano"), chama a original e consome o par quando permite, e argumentos inválidos para o schema não consomem o par
- [X] T008 [P] [US1] Escrever `src/team/board.test.ts` (deve falhar): `renderBoard` escreve as seções "Fatos", "Plano",
  "Resultados das ações" e "Passagens", com "(nenhum)" nas vazias, e corta cada resultado em 4000 caracteres (data-model.md
  `Board.facts`, `Board.plan`, `Board.results`, `Board.handoffs`, `ActionRecord.detail`); `partialFromBoard` tem o cabeçalho
  de limite e o de falha, lista ações feitas com ids e recusadas, e, sem ações, os fatos ou "Nenhuma ferramenta foi executada."
  (data-model.md "RunResult da equipe")
- [X] T009 [P] [US1] Escrever `src/team/supervisor.test.ts` (deve falhar): `SupervisorDecision` aceita os quatro destinos,
  recusa outro `next` e `brief` vazio ou só com espaços, e corta `brief` acima de `BRIEF_MAX` com `…` (data-model.md
  `SupervisorDecision.next`, `SupervisorDecision.brief`); `supervisorPrompt` cita os três papéis, o que cada um pode fazer, a
  ordem fatos → plano → execução → fim, a regra de não chamar o executor sem plano e `OPS_RULES`
- [X] T010 [P] [US1] Escrever `src/team/roles.test.ts` (deve falhar): com as ferramentas de `createTools` e as de
  `createMemoryTools`, `toolsFor` dá ao analista exatamente as 5 de leitura, ao planejador nenhuma e ao executor
  `open_incident` e `resolve_incident`; `forget_preference` não vai para nenhum (research R4); a saída do planejador
  `{ actions, rationale }` aceita lista vazia e recusa `action` fora das duas e `target` fora do formato (data-model.md
  `PlannedAction.action`, `PlannedAction.target`, `PlannedAction.reason`); todos os prompts (papéis e fechamento) incluem
  `OPS_RULES`, e o do analista proíbe propor ações
- [X] T011 [US1] Escrever `src/team/team.test.ts` com os casos 1 a 5, 10, 11 e 12 de contracts/team.md "Casos de teste"
  (deve falhar), com `ScriptedModel` (`structured("handoff", …)`, `structured("plan", …)`, `callTool`, `reply`), store em
  memória e `fakeOpenAi` no caso 10. No caso 3, o modelo pede `open_incident` para um serviço fora do plano e para o do plano
  na mesma passagem: só o segundo chega ao store (SC-001)

### Implementation for User Story 1

- [X] T012 [P] [US1] Criar `src/team/plan-guard.ts` com `PlannedAction`, `checkAction` (pura) e `guardTools` (research R5;
  data-model.md `PlannedAction.action`, `PlannedAction.target`, `PlannedAction.reason`, `Ledger`). `target` do
  `open_incident` é `args.service`, do `resolve_incident` é `args.id`, comparados exatamente
- [X] T013 [P] [US1] Criar `src/team/board.ts` com a `Annotation` do quadro e os reducers da tabela de data-model.md `Board`
  (`Board.input`, `Board.facts`, `Board.plan`, `Board.results`, `Board.handoffs` (o `Board.pending` do desenho foi dispensado: o papel lê a instrução da última passagem), `Board.answer`,
  `Board.failure`, `Board.trace`), `ActionRecord` (data-model.md `ActionRecord.action`, `ActionRecord.target`,
  `ActionRecord.outcome`, `ActionRecord.detail`), `renderBoard` e `partialFromBoard`. Nenhum campo com nome de nó
- [X] T014 [P] [US1] Criar `src/team/supervisor.ts` com `SupervisorDecision` (data-model.md `SupervisorDecision.next`,
  `SupervisorDecision.brief`), `BRIEF_MAX = 500` e `supervisorPrompt` (contracts/team.md "Prompts")
- [X] T015 [P] [US1] Criar `src/team/roles.ts` com `ROLES`, `toolsFor`, `ROLE_MAX_ITERATIONS = 4`, a saída estruturada do
  planejador e os prompts do analista, do planejador, do executor e do fechamento (research R3, R4; contracts/team.md
  "Prompts")
- [X] T016 [US1] Criar `src/team/team.ts` com `createTeamStrategy` e `MAX_HANDOFFS = 8`, o fluxo feliz de contracts/team.md
  "Execução": `StateGraph` com os nós `supervisor`, `analista`, `planejador`, `executor` e `fechamento`; `config` (callbacks e
  `signal`) repassado a toda chamada e aos agentes ReAct; pedido composto inteiro em toda mensagem de usuário; `handoff` com
  `turn` antes dos eventos do papel (data-model.md `Handoff.turn`, `Handoff.to`, `Handoff.brief`); `answer` dos papéis como
  `thought`; executor sem plano sem chamar o modelo; cada chamada do executor vira um `ActionRecord` (data-model.md
  `ActionRecord.outcome`); `RunResult` conforme data-model.md "RunResult da equipe". O teto e as falhas ficam para a US4: aqui,
  só não deixar o grafo passar de `MAX_HANDOFFS` decisões
- [X] T017 [US1] Registrar a rota em `src/graph/routes.ts`: `team: { create: createTeamStrategy, when }`, com o `when` de
  research R8, depois de `reflection`. Atualizar as listas fixas das rotas em `src/graph/routes.test.ts`,
  `src/graph/production-graph.test.ts` e `src/http/server.test.ts` (`validStrategies` com `team`) e o `PROMPT` esperado em
  `src/graph/router.test.ts`
- [X] T018 [US1] Em `src/http/server.test.ts`, um pedido ponta a ponta com `strategy: "team"` e `ScriptedModel`: 200,
  `strategy: "team"`, o incidente no store, os `handoff` com `node: "team"`, o último `answer` com `node: "resposta"`,
  `GET /requests/:id` com os `handoff`; e, sem modelo (todas as chamadas falham), o 503 `MODEL_UNAVAILABLE` com as
  ferramentas já executadas (contracts/http-chat.md "Garantias")

**Checkpoint**: a equipe atende `strategy: "team"` de ponta a ponta; `npm run typecheck` e `npm test` verdes.

---

## Phase 4: User Story 2 - Ver quem trabalhou e por quê no "ver raciocínio" (Priority: P1)

**Goal**: cada `handoff` aparece como "Passagem", com turno, destino e instrução em texto, e a falha do supervisor destacada

**Independent Test**: na API falsa, `raciocínio completo` e `equipe` mostram as passagens com rótulo próprio e nenhum evento
desconhecido; os testes com axe passam.

- [X] T019 [P] [US2] Escrever em `web/src/components/Reasoning.test.tsx` (deve falhar): um `handoff` aparece com o rótulo
  "Passagem", o turno, o destino pelo nome (com `fim` como "encerramento") e o `brief` como texto (Markdown e HTML aparecem
  literais); com `failure`, "o supervisor falhou (<tipo>)" no lugar da instrução e `data-failed`; nenhum `handoff` válido cai
  no evento desconhecido; o axe não acusa nada (contracts/web-ui.md)
- [X] T020 [US2] Em `web/src/components/TraceEvent.tsx`, trocar o caso mínimo da T006 pelo corpo de contracts/web-ui.md "Nova
  linha da tabela", e estender `data-failed` ao `handoff` com `failure`. Cores e espaços só por `web/src/styles/tokens.css`,
  se precisar de algum novo
- [X] T021 [US2] Em `web/src/testing/fake-api.ts`, um cenário `equipe` com o trace de contracts/http-chat.md, mais uma
  `observation` com `OUT_OF_PLAN` e uma resposta parcial de teto, listado ao iniciar; e um teste em
  `web/src/api/contract.test.ts` de que esse trace passa em `ChatResponse` do servidor

**Checkpoint**: a war room mostra as passagens; `npm test -w web` verde.

---

## Phase 5: User Story 3 - O roteador manda para a equipe quando faz sentido (Priority: P2)

**Goal**: o roteador conhece a rota `team`, e o route-bench mede a escolha

**Independent Test**: sem `strategy`, um roteador falso que escolhe `team` leva o pedido à equipe; com `strategy: "team"`, o
roteador não é chamado; o route-bench tem 13 mensagens e meta 11.

- [X] T022 [P] [US3] Em `src/graph/production-graph.test.ts`, um pedido sem `strategy` com o roteador real sobre
  `ScriptedModel` escolhendo `team` (`source: "router"`, eventos da equipe com `node: "team"`) e um com `strategy: "team"`
  (`source: "client"`, nenhuma chamada ao roteador, `llmCalls` igual ao da equipe)
- [X] T023 [P] [US3] Em `src/route-bench.test.ts` (deve falhar): `MESSAGES` tem 13 mensagens, 3 com `team`, as 10 antigas sem
  mudança; `GOAL` é 11; `formatReport` mostra `N/13` e a meta 11 (contracts/route-bench.md)
- [X] T024 [US3] Em `src/route-bench.ts`, acrescentar as 3 mensagens de `team` de contracts/route-bench.md e `GOAL = 11`;
  atualizar o comentário do topo (13 chamadas)
- [ ] T025 [US3] **(custo: 13 chamadas)** Informar a cota ao usuário e, com a aprovação, rodar `npm run route-bench`.
  Registrar o resultado em research.md R8. Abaixo de 11, ou com regressão nas 10 antigas, ajustar o `when` de `team` em
  `src/graph/routes.ts` (e o `PROMPT` de `src/graph/router.test.ts`) e medir de novo, com nova aprovação.
  **2026-12-18**: 6/13, com 5 `TIMEOUT` do provedor; repetir com outro modelo principal (research.md R10)

**Checkpoint**: roteamento para `team` coberto por teste e medido.

---

## Phase 6: User Story 4 - A equipe nunca roda sem fim (Priority: P2)

**Goal**: teto de 8 passagens e falhas do supervisor, dos papéis e do fechamento terminam em resposta parcial, sem derrubar o
pedido

**Independent Test**: um supervisor que nunca encerra para em 8 `handoff` com `iteration-limit`; um que devolve lixo termina
com `handoff` com `failure` e `stoppedBy: "error"`; os dois são 200 no `/chat`.

- [X] T026 [US4] Escrever em `src/team/team.test.ts` (deve falhar): casos 6 a 9 de contracts/team.md "Casos de teste" e cada
  linha da tabela "Falhas e limites": falha de um papel (erro do modelo no analista; saída inválida do planejador), falha do
  fechamento e papel no próprio limite de iterações (nota no quadro, a equipe segue). Conferir que `error` é o tipo, nunca a
  mensagem, e que nenhuma 9ª chamada ao supervisor acontece (SC-002, SC-004)
- [X] T027 [US4] Em `src/team/team.ts`, implementar o teto (`min(MAX_HANDOFFS, maxIterations)`, sem chamar o supervisor depois
  da última passagem) e as falhas de contracts/team.md "Falhas e limites": `handoff` com `to: "fim"`, `brief: ""` e `failure`
  na falha do supervisor (data-model.md `Handoff.failure`, `Handoff.brief`); `failureType` para o tipo; `INTERRUPTED` com o
  `signal` abortado; resposta parcial por `partialFromBoard`; `run` nunca lança
- [X] T028 [US4] Em `src/http/server.test.ts`, o teto e a falha do supervisor pelo `/chat`: 200 parcial, `stoppedBy`
  `iteration-limit` e `error`, e a linha de log do `handoff` com `failure` sem texto

**Checkpoint**: todas as histórias funcionam; `npm run typecheck` e `npm test` verdes.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T029 [P] Atualizar `CLAUDE.md`: `team` entre as rotas do `/chat` e `strategy`; `src/team/` na camada do agente; uma
  convenção "Equipe (`src/team/`, contrato em `specs/020-team-mode/contracts/team.md`)" com os papéis e as ferramentas, a
  conferência do plano fora do modelo (`OUT_OF_PLAN`, uma tentativa por ação), o teto de 8 passagens e de 4 iterações por
  papel, o custo típico e o pior caso, e a ferramenta de memória fora da equipe; `route-bench` com 13 chamadas e meta 11
- [X] T030 [P] Acrescentar a nota "> **Mudado na 020**" com o link do delta em `specs/013-unified-graph/contracts/http-chat.md`,
  `specs/013-unified-graph/contracts/route-bench.md` e `specs/017-war-room-web/contracts/web-ui.md`
- [X] T031 Conferir o `shasum` dos arquivos de "Não mudam" contra a T001 (FR-016), rodar `npm run typecheck` e `npm test`, e
  seguir os passos 1 e 2 de quickstart.md
- [ ] T032 **(custo: cerca de 12 chamadas por pedido)** Informar a cota ao usuário e, com a aprovação, seguir o passo 3 de
  quickstart.md com e sem `strategy`. Registrar em research.md as chamadas, a ordem das passagens e o que mudou na base.
  **2026-12-18**: os dois pedidos deram 503 (principal lento, reserva com HTTP 400); caminho feliz não observado (research.md R10)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (fase 1)**: sem dependências
- **Foundational (fase 2)**: depende da fase 1; bloqueia todas as histórias
- **US1 (fase 3)**: depende da fase 2
- **US2 (fase 4)**: depende da fase 2; independe da US1 (usa a API falsa)
- **US3 (fase 5)**: depende da T017 (rota registrada) da US1
- **US4 (fase 6)**: depende da T016 da US1
- **Polish (fase 7)**: depende das histórias desejadas

### Within Each User Story

- Testes antes da implementação, e falhando
- Na US1: plan-guard, board, supervisor e roles antes de `team.ts`; `team.ts` antes do registro da rota; a rota antes do teste
  do servidor

### Parallel Opportunities

- Fase 2: T002, T004 e T006 em paralelo; T003 e T005 depois dos seus testes
- US1: T007 a T010 em paralelo; T012 a T015 em paralelo
- US2 pode correr em paralelo com a US1 inteira
- US3: T022 e T023 em paralelo
- Polish: T029 e T030 em paralelo

## Parallel Example: User Story 1

```text
Testes juntos:
  T007 src/team/plan-guard.test.ts
  T008 src/team/board.test.ts
  T009 src/team/supervisor.test.ts
  T010 src/team/roles.test.ts

Depois, as implementações juntas:
  T012 src/team/plan-guard.ts
  T013 src/team/board.ts
  T014 src/team/supervisor.ts
  T015 src/team/roles.ts
```

## Implementation Strategy

### MVP First (User Story 1)

1. Fases 1 e 2
2. Fase 3 (US1): a equipe atende `strategy: "team"` com a conferência do plano
3. **Parar e validar**: T018 e quickstart passo 1

### Incremental Delivery

1. Fases 1 e 2 → o contrato do `handoff` existe nos dois lados
2. US1 → a equipe funciona pelo `/chat` (MVP)
3. US2 → as passagens legíveis na war room
4. US3 → o roteador escolhe a equipe, medido com cota
5. US4 → teto e falhas garantidos
6. Polish → CLAUDE.md, notas nos contratos antigos e a validação com o modelo real
