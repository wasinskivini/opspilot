---

description: "Task list for feature implementation: Núcleo de Raciocínio do OpsPilot"
---

# Tasks: Núcleo de Raciocínio do OpsPilot

**Input**: Design documents from `/specs/001-reasoning-core/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: INCLUÍDOS. Foram pedidos na spec (FR-026: store e formatação de trace) e a
constituição exige que lógica nova nasça com teste (Princípio V). Escreva cada teste antes da
implementação e confirme que ele **falha** antes de implementar. Todos os testes são
determinísticos e sem rede.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3, US4)
- Include exact file paths in descriptions

## Path Conventions

Projeto único: código em `src/`, testes ao lado do código (`src/**/*.test.ts`). A estrutura de
pastas está em plan.md, seção "Source Code". Camadas (constituição II): CLI (Controller) →
`src/agents/` (Agent) → `src/agents/tools.ts` + `src/domain/` (Service) → `src/store/` (Model).
Nunca ler nem editar o `.env`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization and basic structure

- [X] T001 Create the folders `src/config/`, `src/domain/`, `src/agents/testing/`, `src/store/testing/` and `src/scripts/`, per plan.md "Source Code"

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Domínio, store em memória, contrato das estratégias, trace, modelo e ferramentas, que todas as histórias usam

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

### Tests for Foundational (write first, must FAIL) ⚠️

- [X] T002 [P] Write tests for the pure domain rules in src/domain/incidents.test.ts:
  - `formatIncidentId(1) === "INC-001"` and `parseIncidentId("INC-007") === 7` (data-model.md Incident.id);
  - opening for a nonexistent service → `ServiceNotFoundError`;
  - resolving an already resolved incident → `IncidentAlreadyResolvedError`;
  - transitions open → resolved fill `resolvedAt` (data-model.md Incident.status, Incident.resolvedAt).
- [X] T003 [P] Write the shared Store contract suite `describeStoreContract(makeStore)` in src/store/testing/store-contract.ts and run it against the MemoryStore in src/store/memory.test.ts. Cover the "Contrato Store" and "Seed primário" sections of data-model.md:
  - seed with 5 services and 6 alerts (3 firing, 3 resolved);
  - `listAlerts` filter and ordering;
  - `openIncident` sequential (`INC-001`, `INC-002`) with injected clock;
  - `resolveIncident`;
  - the 3 domain errors;
  - `reset()` restores the seed and restarts the `INC-` sequence.
- [X] T004 [P] Write tests in src/agents/trace.test.ts:
  - **`toTrace`** (+ `lastText`): human/ai/tool messages map to thought/action/observation/answer following "Sequências de trace esperadas" in contracts/reasoning-strategy.md.
  - **`formatTrace`**: rules in contracts/cli.md (2-digit numbering, type in 11 columns, compact JSON args, `observation` truncated at 200 chars with `…`, numbered `plan`, `critique` with `(restam N passos)`).
  - **`formatMetrics`**: `metrics | llmCalls=… latencyMs=… stoppedBy=…`.
- [X] T005 [P] Write tests for `createTools(store)` with a MemoryStore in src/agents/tools.test.ts, per contracts/tools.md:
  - output shapes `{ alerts }` / `{ incident }`;
  - domain errors serialized as `{ error: { code, message } }` without throwing;
  - invalid args rejected by the schema.

### Implementation for Foundational

- [X] T006 [P] Create zod schemas and inferred types in src/domain/schemas.ts:
  - the enumerations `Severity`, `AlertStatus` and `IncidentStatus` (data-model.md "Enumerações");
  - `Service`: data-model.md Service.name;
  - `Alert`: data-model.md Alert.id, Alert.service, Alert.title, Alert.severity, Alert.status, Alert.firedAt;
  - `Incident`: data-model.md Incident.id, Incident.title, Incident.service, Incident.severity, Incident.status, Incident.openedAt, Incident.resolvedAt.
- [X] T007 [P] Create `DomainError` (base, with readonly `code`) and the subclasses `ServiceNotFoundError`, `IncidentNotFoundError` and `IncidentAlreadyResolvedError` with the codes from data-model.md "Erros de domínio", in src/domain/errors.ts
- [X] T008 Implement the pure domain rules in src/domain/incidents.ts:
  - `formatIncidentId` / `parseIncidentId` (data-model.md Incident.id);
  - `assertServiceExists`;
  - `newIncident(input, seq, now)`, born `open` with `openedAt` (data-model.md Incident.status, Incident.openedAt);
  - `resolveIncidentRecord(incident, now)`, which fills `resolvedAt` or throws per the transitions (data-model.md Incident.resolvedAt).

  Depends on T006 and T007. Makes T002 pass.
- [X] T009 [P] Define the async `Store` interface (`listServices`, `listAlerts`, `openIncident`, `resolveIncident`, `reset`) per data-model.md "Contrato Store", in src/store/store.ts
- [X] T010 [P] Create the `SEED` constant with exactly the 5 services and 6 alerts from data-model.md "Seed primário", validated by the src/domain/schemas.ts schemas, in src/store/seed-data.ts
- [X] T011 Implement `createMemoryStore({ now })` in src/store/memory.ts. It uses only the rules in src/domain/incidents.ts and returns copies, never internal references. Makes T003 pass.
- [X] T012 [P] Define the execution contract in src/agents/strategy.ts:
  - zod schemas and types: `RunOptions` (data-model.md RunOptions.maxIterations, default 10), `Metrics` (data-model.md Metrics.llmCalls, Metrics.latencyMs), `RunResult` (data-model.md RunResult.stoppedBy, RunResult.error);
  - the `ReasoningStrategy` interface;
  - `LlmCallCounter`, a `BaseCallbackHandler` with `handleChatModelStart` (research.md R3).
- [X] T013 Implement in src/agents/trace.ts:
  - the zod `TraceEvent` union discriminated by `type` (data-model.md TraceEvent);
  - `toTrace(messages)` and `lastText(messages)` (pure);
  - `formatTrace(events)` and `formatMetrics(result)` (pure), per contracts/cli.md.

  Makes T004 pass.
- [X] T014 [P] Implement in src/config/env.ts:
  - `loadOpenRouterEnv(env)`: `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` non-empty;
  - `loadDbEnv(env)`: `DB_HOST`, `DB_PORT` (int, default 3306), `DB_USER`, `DB_PASSWORD`, `DB_NAME`;
  - both with zod, throwing a `ConfigError` that names the variable **without showing its value** (FR-007).
- [X] T015 Implement the single factory `createModel(config)` in src/agents/model.ts: `ChatOpenAI` with `configuration.baseURL = "https://openrouter.ai/api/v1"`, `model`, `apiKey` and `temperature: 0` (research.md R5). It is the only place that instantiates a model.
- [X] T016 Implement `createTools(store)` with `list_alerts`, `open_incident` and `resolve_incident` via `tool()` from `@langchain/core/tools`, in src/agents/tools.ts. Requirements:
  - input schemas reuse src/domain/schemas.ts;
  - `DomainError` is serialized as `{ error: { code, message } }`;
  - outputs are validated per contracts/tools.md (research.md R4).

  Makes T005 pass.
- [X] T017 [P] Create the test helper `ScriptedModel`, a `BaseChatModel` subclass in src/agents/testing/scripted-model.ts:
  - returns scripted `AIMessage`s in order;
  - `bindTools` returns `this`;
  - can throw an error at a configured position;
  - structured outputs are scripted as a tool call named after the schema (research.md R11).

**Checkpoint**: `npm test` green for domain, store, trace and tools. Foundation ready.

---

## Phase 3: User Story 1 - ReAct com raciocínio completo (Priority: P1) 🎯 MVP

**Goal**: Responder a uma pergunta de plantão com a ReAct, devolvendo resposta, trace completo e métricas.

**Independent Test**: `npm run arena -- --strategies react "Quais alertas estão disparando agora?"` cita ALT-001, ALT-002 e ALT-003, mostra `list_alerts {"status":"firing"}` no trace e `metrics` com `llmCalls ≥ 1` e `stoppedBy=answer` (quickstart.md §3).

### Tests for User Story 1 (write first, must FAIL) ⚠️

- [X] T018 [P] [US1] Write tests for the ReAct strategy with `ScriptedModel` and a MemoryStore in src/agents/react.test.ts, covering:
  - **(a)** `list_alerts` firing → thought/action/observation/answer trace with `stoppedBy: "answer"` and correct `llmCalls`;
  - **(b)** `open_incident` with args in the trace;
  - **(c)** invalid arg → error observation followed by recovery;
  - **(d)** `maxIterations: 1` with a looping model → `stoppedBy: "iteration-limit"`, `llmCalls === 1` and partial trace preserved;
  - **(e)** model failure → `stoppedBy: "error"`, and `run` does not throw;
  - **(f)** `latencyMs` from the injected clock.

  These are guarantees 1–5 in contracts/reasoning-strategy.md.
- [X] T019 [P] [US1] Write tests for `parseArenaArgs(argv)` in src/arena.test.ts:
  - defaults (all registered strategies, `maxIterations` 10, default question);
  - positional question;
  - `--strategies react`;
  - `--max-iterations 3`.

  See the flags table in contracts/cli.md.

### Implementation for User Story 1

- [X] T020 [US1] Implement `createReactStrategy({ model, tools, now })` (`name: "react"`) in src/agents/react.ts:
  - uses `createReactAgent`;
  - runs with `stream(..., { streamMode: "values" })` and `recursionLimit = 2 × maxIterations`;
  - catches `GraphRecursionError` → `stoppedBy: "iteration-limit"` with a deterministic partial answer;
  - counts calls with `LlmCallCounter`;
  - builds the trace with `toTrace` (research.md R1, R2).

  Makes T018 pass.
- [X] T021 [US1] Implement the minimal arena in src/arena.ts:
  - `parseArenaArgs` with `parseArgs` + zod (positional question; `--strategies`, `--max-iterations`);
  - a strategy registry with `react`;
  - main (only when the file runs directly): `loadOpenRouterEnv(process.env)` → `createModel` → `createMemoryStore` → `createTools` → run → print `formatTrace` + `formatMetrics` (contracts/cli.md).

  Makes T019 pass.

**Checkpoint**: US1 funciona sozinha: typecheck, testes verdes e quickstart.md §3 OK.

---

## Phase 4: User Story 2 - Plan-and-execute (Priority: P2)

**Goal**: Resolver pedidos de vários passos com planner → executor → replanner, no máximo 8 passos.

**Independent Test**: `npm run arena -- --strategies plan-and-execute "Liste os alertas disparando e abra um incidente para cada serviço afetado"` mostra `plan`, action/observation por passo, `critique` após cada passo e `answer` (quickstart.md §4).

### Tests for User Story 2 (write first, must FAIL) ⚠️

- [X] T022 [P] [US2] Write tests for plan-and-execute with `ScriptedModel` and a MemoryStore in src/agents/plan-and-execute.test.ts, covering:
  - **(a)** plan → step → critique → done gives the trace `plan, action, observation, critique, answer`, with `llmCalls = 1 + 2 × passos`;
  - **(b)** a plan with 10 steps → at most 8 executed, `stoppedBy: "iteration-limit"`;
  - **(c)** `maxIterations: 2` → at most 2 steps;
  - **(d)** replanner `done: true` → no extra steps;
  - **(e)** empty plan → goes to the replanner, which answers;
  - **(f)** domain error from a tool becomes an observation;
  - **(g)** model failure → `stoppedBy: "error"` without throwing.

### Implementation for User Story 2

- [X] T023 [US2] Implement `createPlanAndExecuteStrategy({ model, tools, now })` (`name: "plan-and-execute"`) in src/agents/plan-and-execute.ts (research.md R6, R7):
  - a `StateGraph` + `Annotation.Root` graph;
  - **planner**: `withStructuredOutput` with `method: "functionCalling"`, steps 0..8, emits `plan`;
  - **executor**: 1 call with `bindTools` + `ToolNode`, emits `thought`/`action`/`observation`;
  - **replanner**: structured output `{ critique, done, remainingSteps, answer }`, emits `critique`;
  - a conditional edge with ceiling `min(8, maxIterations)`;
  - `recursionLimit = 3 × teto + 5`.

  Makes T022 pass.
- [X] T024 [US2] Register `plan-and-execute` in the strategy registry of src/arena.ts

**Checkpoint**: US1 e US2 funcionam de forma independente; quickstart.md §4 OK.

---

## Phase 5: User Story 4 - Seed da base persistente (Priority: P2)

**Goal**: Base MySQL com o seed primário, idempotente, e com comportamento idêntico ao MemoryStore.

**Independent Test**: `npm run seed` duas vezes imprime `seed ok: 5 services, 6 alerts (3 firing, 3 resolved)` nas duas, e `npm run arena -- --store mysql --strategies react "Quais alertas estão disparando?"` dá o mesmo resultado da memória (quickstart.md §6). **Requer o Docker Desktop aberto.**

### Tests for User Story 4 (write first, must FAIL) ⚠️

- [X] T025 [P] [US4] Run the shared suite from src/store/testing/store-contract.ts against the `MysqlStore` in src/store/mysql.test.ts. Use `{ skip: process.env.OPSPILOT_MYSQL_TESTS !== "1" }` so the default `npm test` stays network-free (SC-005, SC-008).

### Implementation for User Story 4

- [X] T026 [P] [US4] Add `DB_HOST=`, `DB_PORT=3306`, `DB_USER=`, `DB_PASSWORD=` and `DB_NAME=` to .env.example, per the variables table in contracts/cli.md. Never touch `.env`.
- [X] T027 [P] [US4] Create docker-compose.yml with the `mysql` service (research.md R9):
  - image `mysql:8.4`, port `${DB_PORT:-3306}:3306`;
  - `MYSQL_DATABASE`/`MYSQL_USER`/`MYSQL_PASSWORD` from `${DB_*}` and `MYSQL_RANDOM_ROOT_PASSWORD=yes`;
  - a named volume and a healthcheck.
- [X] T028 [P] [US4] Add the script `"seed": "tsx --env-file-if-exists=.env src/scripts/seed.ts"` to package.json
- [X] T029 [US4] Create the Sequelize models (services, alerts, incidents) in src/store/models.ts, per data-model.md "Tabelas MySQL":
  - `services.name` unique (data-model.md Service.name);
  - ENUMs from data-model.md Alert.severity, Alert.status, Incident.severity and Incident.status;
  - `alerts.id` (data-model.md Alert.id);
  - nullable `incidents.resolved_at` (data-model.md Incident.resolvedAt).
- [X] T030 [US4] Implement `createMysqlStore(sequelize, { now })` in src/store/mysql.ts:
  - same rules as src/domain/incidents.ts;
  - IDs exposed via `formatIncidentId` (data-model.md Incident.id);
  - returns objects validated by src/domain/schemas.ts;
  - `reset()` = `sync({ force: true })` + inserting `SEED`.

  Makes T025 pass when MySQL is up.
- [X] T031 [US4] Implement the seed CLI in src/scripts/seed.ts, per contracts/cli.md:
  - `loadDbEnv` → connect → `reset()` → print `seed ok: …` using counts read back from the store → close the connection;
  - invalid env or unreachable database → message without credentials and exit code 2.
- [X] T032 [US4] Add `--store memory|mysql` (default `memory`) to `parseArenaArgs` and the main in src/arena.ts. `mysql` → `loadDbEnv` + `createMysqlStore`. Extend the src/arena.test.ts tests for the flag (FR-021).
- [ ] T033 [US4] **Adiada em 2026-11-26** (base JSON por enquanto, ver Fase 8). Bring up MySQL and run the seed twice to check idempotence (SC-007): `docker compose up -d mysql`, wait for the healthcheck, then `npm run seed && npm run seed`. If the Docker daemon is stopped, report it to the user and stop here.

**Checkpoint**: US4 funciona sozinha; com `OPSPILOT_MYSQL_TESTS=1 npm test`, as duas implementações passam na mesma suíte.

---

## Phase 6: User Story 3 - Arena comparativa (Priority: P3)

**Goal**: Comparar estratégias lado a lado, cada uma partindo do mesmo estado, com resumo, isolamento de falhas e exit codes.

**Independent Test**: `npm run arena -- --strategies react,plan-and-execute --max-iterations 2 "…"` respeita o limite, marca `iteration-limit` em quem o atingir e termina com o resumo comparativo (quickstart.md §5). `--strategies foo` sai com código 2 antes de qualquer chamada (quickstart.md §2).

### Tests for User Story 3 (write first, must FAIL) ⚠️

- [X] T034 [P] [US3] Extend src/arena.test.ts:
  - invalid flags (unknown strategy, `--max-iterations 0`, invalid `--store`) produce an error that lists the valid values;
  - `formatSummary(results)` renders the table from contracts/cli.md;
  - `exitCodeFor(results)` returns 0/1 as in the exit codes table in contracts/cli.md.

### Implementation for User Story 3

- [X] T035 [US3] In `parseArenaArgs` in src/arena.ts, throw `ArenaUsageError` listing the valid values. The main prints it and exits with code 2 before creating the model or calling the LLM (FR-024).
- [X] T036 [US3] In src/arena.ts, give each strategy the same initial state (a new `createMemoryStore` per strategy, or `reset()` of the MySQL store before each one; FR-022). Isolate failures: an unexpected error in one strategy goes in that strategy's section and the others still run (FR-025).
- [X] T037 [US3] Implement `formatSummary` and `exitCodeFor` in src/arena.ts and wire them into the main: summary at the end, exit code 0/1 (contracts/cli.md). Makes T034 pass.

**Checkpoint**: todas as histórias funcionam de forma independente.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Improvements that affect multiple user stories

- [X] T038 [P] Update CLAUDE.md:
  - commands table: `npm run seed` and the arena flags (`--strategies`, `--max-iterations`, `--store`);
  - prerequisite: Docker Desktop for the MySQL base;
  - the `DB_*` variables.
- [X] T039 Run the constitution gates: `npm run typecheck` and `npm test` must be green, in under 5 s and without network (SC-005)
- [X] T040 Run quickstart.md §1–§6 and record the results (§1–§5b OK em 2026-11-26; §6 MySQL adiado com a T033). §3–§5 need `OPENROUTER_*` filled in by the user in `.env`; §6 needs Docker.

---

## Phase 8: Ajustes de 2026-11-26 (plan-and-execute no padrão de referência + base JSON)

**Purpose**: Pedido do usuário no `/speckit-implement` de 2026-11-26.
- Alinhar o plan-and-execute ao estado de referência (`input`, `plan`, `done`, `answer`), com o replanner decidindo **seguir / ajustar / encerrar**.
- Usar, por enquanto, um arquivo JSON como base de dados: `data/seed.json` → `npm run seed` → `data/db.json`. A MySQL fica adiada.

### Tests (write first, must FAIL) ⚠️

- [X] T041 [P] [US2] Update src/agents/plan-and-execute.test.ts for the replanner schema `{ decision: seguir|ajustar|encerrar, critique, steps, answer }`: adjust (a)–(h); add "seguir keeps the remaining steps" and "seguir with nothing left ends with an answer" (FR-019).
- [X] T042 [P] [US2] Extend src/agents/trace.test.ts: a `critique` with `decision` is formatted as `decisão: texto (restam N passos)`.
- [X] T045 [P] [US4] Add a concurrent-writes case to src/store/testing/store-contract.ts. Create src/store/json.test.ts covering:
  - the contract suite on a temp file;
  - persistence across instances;
  - missing file and invalid file → `StoreUnavailableError`;
  - the `INC-` sequence continuing from the file.
- [X] T048 [P] [US3] Extend src/arena.test.ts (`--store json|memory|mysql`, default `json`) and create src/scripts/seed.test.ts (`parseSeedArgs`: default `json`, `--store mysql`, invalid value lists the valid ones).

### Implementation

- [X] T043 [US2] Align src/agents/plan-and-execute.ts and src/agents/trace.ts. Makes T041/T042 pass.
  - State: `PEState` with `input`, `plan` (remaining steps), `done: [passo, resultado][]` (concat), `answer`, plus `trace`.
  - `planSchema` from the user's example.
  - Executor solves one step with the tools and pushes `[passo, resultado]` to `done`.
  - Replanner decides `seguir`/`ajustar`/`encerrar`.
  - Ceiling `min(8, maxIterations)`.
  - `TraceEvent.critique.decision` (optional) in src/agents/trace.ts.
- [X] T044 [P] [US4] Move the seed to data/seed.json, in the `Dataset` format with `incidents: []`, and load + validate it with zod in src/store/seed-data.ts (data-model.md "Seed primário").
- [X] T046 [US4] Create src/store/dataset.ts:
  - the `Dataset` schema;
  - pure operations: `selectServices`, `selectAlerts`, `withOpenedIncident`, `withResolvedIncident`.

  Then refactor src/store/memory.ts onto it, and move `StoreUnavailableError` to src/store/store.ts (used by src/store/mysql.ts).
- [X] T047 [US4] Implement `createJsonStore({ path, now })` in src/store/json.ts. Makes T045 pass.
  - Default `data/db.json`.
  - Atomic write (temp file + rename).
  - A queue that serializes operations (parallel tool calls).
  - `load`/`save` for the arena snapshot.
- [X] T049 [US3] Make JSON the default base. Makes T048 pass.
  - src/arena.ts: `--store json` is the default, and the file content at arena start is restored before each strategy (FR-022).
  - src/scripts/seed.ts: writes the JSON by default; `--store mysql` is optional.
- [X] T050 [P] Update the docs and ignore files:
  - add `data/db.json` and `data/*.tmp` to .gitignore;
  - update spec.md, data-model.md, contracts/, research.md, plan.md, quickstart.md and CLAUDE.md.
- [X] T051 Validate:
  - `npm run seed` twice (idempotent);
  - typecheck and `npm test` green;
  - the arena with the real model on the JSON base: plan-and-execute, then a second run that reads what the first one wrote.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies.
- **Foundational (Phase 2)**: depends on Setup and **blocks all stories**.
- **US1 (Phase 3)**: depends only on Foundational. It is the MVP.
- **US2 (Phase 4)**: depends on Foundational. T024 touches `src/arena.ts`, so it comes after T021.
- **US4 (Phase 5)**: depends on Foundational. T032 touches `src/arena.ts`, so it comes after T021.
- **US3 (Phase 6)**: depends on US1 (arena), and on US2 and US4 for the full comparison and `--store`.
- **Polish (Phase 7)**: after the desired stories.

### Within each phase

- Tests (T002–T005, T018–T019, T022, T025, T034) are written first and must fail.
- Foundational: T006/T007 → T008 → T011; T009/T010 → T011; T014 → T015; T008 + T011 → T016; T006 → T013.
- Tasks on the same file (`src/arena.ts`: T021 → T024 → T032 → T035 → T036 → T037) are sequential.

### Parallel Opportunities

- Foundational: the tests T002, T003, T004 and T005 together; then T006, T007, T009, T012, T014 and T017 together.
- After Foundational: US1 (T018, T020), US2 (T022, T023) and US4 (T025–T031) can move forward in parallel, because they touch different files. Only the tasks on `src/arena.ts` are serialized.
- US4: T026, T027 and T028 together.

---

## Parallel Example: Foundational

```bash
# Testes primeiro, juntos:
Task: "Write failing tests in src/domain/incidents.test.ts"
Task: "Write shared store contract suite in src/store/testing/store-contract.ts + src/store/memory.test.ts"
Task: "Write failing tests in src/agents/trace.test.ts"
Task: "Write failing tests in src/agents/tools.test.ts"

# Depois, módulos independentes juntos:
Task: "Create zod schemas in src/domain/schemas.ts"
Task: "Create domain errors in src/domain/errors.ts"
Task: "Define execution contract in src/agents/strategy.ts"
Task: "Implement env loaders in src/config/env.ts"
Task: "Create ScriptedModel in src/agents/testing/scripted-model.ts"
```

## Parallel Example: User Story 4

```bash
Task: "Add DB_* placeholders to .env.example"
Task: "Create docker-compose.yml with mysql:8.4"
Task: "Add seed script to package.json"
Task: "Write MysqlStore contract test in src/store/mysql.test.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1: Setup.
2. Phase 2: Foundational (blocks everything).
3. Phase 3: US1 (ReAct + minimal arena).
4. **STOP and VALIDATE**: `npm run typecheck`, `npm test` and quickstart.md §3.

### Incremental Delivery

1. Setup + Foundational → base ready.
2. US1 → validate → MVP.
3. US2 → validate quickstart.md §4.
4. US4 → Docker + seed → validate quickstart.md §6 (this is where the seed you asked for gets created and run).
5. US3 → validate quickstart.md §2 and §5.
6. Polish → gates + full quickstart.

Each story keeps the earlier ones working. Commit at each checkpoint, only with typecheck and tests green (constitution). `git push` requires manual approval.

---

## Notes

- [P] = different files, no dependency on unfinished tasks.
- [Story] maps the task to the spec's user story.
- Field constraints come from data-model.md; tasks cite them instead of copying them.
- Never read or edit `.env`; the user fills in `OPENROUTER_*` and `DB_*` there.
