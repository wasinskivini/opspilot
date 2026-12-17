---

description: "Task list for feature implementation: Endpoint HTTP de Chat (POST /chat)"
---

# Tasks: Endpoint HTTP de Chat (`POST /chat`)

**Input**: Design documents from `/specs/003-chat-http-endpoint/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: INCLUÍDOS. A spec pede (FR-022) e a constituição exige que lógica nova nasça com teste
(Princípio V). Escreva cada teste antes da implementação e confirme que ele **falha**. Todos os
testes são determinísticos e sem rede externa:
- estratégias falsas e `ScriptedModel`;
- o servidor sobe em `127.0.0.1` numa porta efêmera e é chamado com o `fetch` nativo.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3, US4)
- Include exact file paths in descriptions

## Path Conventions

Projeto único, como nas features 001 e 002: código em `src/` e testes ao lado
(`src/**/*.test.ts`).

Camadas:
- a camada HTTP nova (Controller) fica em `src/http/` e **não importa** `store` nem `tools`;
- o catálogo e o prazo ficam em `src/agents/` (Agent);
- `src/index.ts` é a raiz de composição.

Restrições (plan.md, Constraints):
- `bench.ts` não muda;
- as estratégias só ganham o `signal` opcional;
- nunca ler nem editar o `.env`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Confirmar a linha de base e documentar as variáveis novas. Não há dependência nova:
o `express` 5.3.0 já está no `package.json` (research.md, R1).

- [X] T001 Confirm the baseline before any change: `npm run typecheck` and `npm test` green (features 001 and 002), and `data/db.json` created with `npm run seed` (specs/003-chat-http-endpoint/quickstart.md, Pré-requisitos)
- [X] T002 [P] Add `PORT` and `HOST` as optional, commented entries in .env.example, per data-model.md ServerEnv.PORT and ServerEnv.HOST. Read .env.example before editing; never read or touch `.env`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: o que todas as histórias usam:
- os erros de domínio novos;
- os schemas HTTP;
- a tradução de erros (pura);
- o catálogo de estratégias;
- o esqueleto do app Express (sem rotas de chat ainda).

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

### Tests for Foundational (write first, must FAIL) ⚠️

- [X] T003 [P] Create src/agents/index.test.ts (contracts/strategy-catalog.md, "Catálogo", guarantees 1–3), using `ScriptedModel` + `createTools(createMemoryStore())` as deps:
  - `Object.keys(STRATEGIES)` is `["react", "plan-and-execute"]` and `DEFAULT_STRATEGY` is `"react"`;
  - `resolveStrategy(STRATEGIES, "react", { reflect: false }, deps).name === "react"`, and the same for `"plan-and-execute"`;
  - `{ reflect: true }` gives `"reflect:react"` / `"reflect:plan-and-execute"`;
  - `"foo"` and `"React"` throw `UnknownStrategyError` with `strategy` and `validStrategies: ["react","plan-and-execute"]`;
  - `"reflect:react"` throws `UnknownStrategyError` whose message suggests `reflect: true`; `"foo"` does not;
  - a custom catalog `{ fake }` resolves `fake` and rejects `react`;
  - resolving never calls the model (`model.callCount === 0`).
- [X] T004 [P] Create src/http/errors.test.ts (research.md R3, R8; contracts/http-chat.md, "Respostas"):
  - `toIssues(zodError)`:
    - joins paths with `.`, with the root as `""`;
    - splits `unrecognized_keys` into one `{ path: key, message: "campo desconhecido" }` per key;
  - `toHttpError` maps each error to its status and code:
    - `InvalidBodyError` → 400 `INVALID_BODY` with `issues`;
    - an error with `type: "entity.parse.failed"` → 400 with the issue `{ path: "", message: "JSON malformado" }`;
    - `type: "entity.too.large"` → 413 `PAYLOAD_TOO_LARGE`;
    - `UnknownStrategyError` → 422 with `strategy` + `validStrategies`;
    - `ExecutionTimeoutError(180_000)` → 504 with `timeoutSeconds: 180`;
    - the not-found marker → 404 `NOT_FOUND`;
    - any other `Error` (including a `ZodError` raised by response validation) → 500 `INTERNAL`, with the generic message and nothing from the original message or stack;
  - every produced body passes `ErrorBody.parse`.

### Implementation for Foundational

- [X] T005 [P] Add `UnknownStrategyError` (code `UNKNOWN_STRATEGY`) and `ExecutionTimeoutError` (code `TIMEOUT`) as `DomainError` subclasses in src/domain/errors.ts, per data-model.md UnknownStrategyError.strategy, UnknownStrategyError.validStrategies and ExecutionTimeoutError.timeoutMs. The `reflect:` hint goes in the message only. No HTTP status in the domain.
- [X] T006 [P] Create src/http/schemas.ts. Follow research.md R3 for the Portuguese messages; contracts/http-chat.md "400" lists them.
  - `ChatRequest`: a `z.strictObject`, per data-model.md ChatRequest.message, ChatRequest.strategy (default from data-model.md Catálogo DEFAULT_STRATEGY) and ChatRequest.reflect.
  - `ChatResponse`: re-export of `RunResult`, per data-model.md ChatResponse.answer, ChatResponse.trace, ChatResponse.metrics, ChatResponse.stoppedBy, ChatResponse.error and ChatResponse.reflection.
  - `Issue`: per data-model.md ErrorBody.issues.
  - `ErrorBody`: a discriminated union on `code`, per data-model.md ErrorBody.code, ErrorBody.issues, ErrorBody.strategy, ErrorBody.validStrategies and ErrorBody.timeoutSeconds.
  - The root-level message for a non-object body is "o corpo deve ser um objeto JSON (Content-Type: application/json)".
- [X] T007 Create src/agents/index.ts with:
  - the types `StrategyFactory` and `StrategyCatalog`;
  - `STRATEGIES = { react: createReactStrategy, "plan-and-execute": createPlanAndExecuteStrategy } satisfies StrategyCatalog`, keeping the literal keys for typing;
  - `DEFAULT_STRATEGY`;
  - `resolveStrategy(catalog, name, { reflect }, deps)`: exact, case-sensitive names per data-model.md Catálogo StrategyCatalog; `reflect` applies `withReflection(s, { model: deps.model })`; it throws `UnknownStrategyError`.

  Makes T003 pass. Depends on T005.
- [X] T008 Create src/http/errors.ts with:
  - `InvalidBodyError` (an HTTP-layer class, not a domain error);
  - `toIssues(zodError)`;
  - a not-found marker error;
  - the pure `toHttpError(err): { status, body }`, following the table in research.md R8. The Portuguese message strings follow data-model.md ErrorBody.message: no stack trace and no original message for 500.

  Makes T004 pass. Depends on T005, T006.
- [X] T009 Create the app skeleton in src/http/server.ts:
  - `createApp(options)` validates options with zod, per data-model.md ChatAppOptions.catalog (default `STRATEGIES`), ChatAppOptions.deps and ChatAppOptions.timeoutMs (default `180_000`).
  - It mounts `express.json()` and a final error middleware that:
    - calls `toHttpError`;
    - logs the full error to `stderr` only for 500;
    - writes nothing when `res.headersSent` or the client is gone;
    - validates the body with `ErrorBody.parse`.
  - `listen(app, { port, host })` resolves with the `http.Server` once it is listening.

  No chat route yet. Depends on T006–T008.

**Checkpoint**: `npm test` verde, com os testes da 001 e da 002 intactos. Fundação pronta.

---

## Phase 3: User Story 1 - Perguntar ao copiloto por HTTP (Priority: P1) 🎯 MVP

**Goal**: `POST /chat` roda a estratégia pedida (padrão `react`), com ou sem reflexão, e responde
200 com o `RunResult` validado. Isso vale também para resposta parcial. `npm run dev` sobe o
servidor com a base e o modelo reais.

**Independent Test**: com uma estratégia falsa no catálogo, enviar `{ "message": "Quais alertas
estão disparando agora?" }` e receber 200 com `answer`, `trace`, `metrics` e `stoppedBy` iguais
aos da estratégia (spec, US1). Com o modelo real, ver o quickstart.md §3, §5, §6 e §7.

### Tests for User Story 1 (write first, must FAIL) ⚠️

- [X] T010 [P] [US1] Create src/http/server.test.ts with the integration harness (research.md R11):
  - A fake catalog whose factories record each call (name, input, options). The fakes:
    - `react` and `plan-and-execute`: answer with a fixed `RunResult` that includes observations;
    - `partial-limit`: returns `stoppedBy: "iteration-limit"`;
    - `partial-error`: returns `stoppedBy: "error"` with an `error`;
    - `bad-contract`: returns an object that breaks `RunResult`;
    - `throws`: rejects.
  - `deps` with a `ScriptedModel`.
  - `createApp` + `listen(app, { port: 0, host: "127.0.0.1" })` in `before`, `server.close()` in `after`, and a `post(body)` helper over the native `fetch`.

  US1 cases (contracts/http-chat.md, "200" and guarantees 2, 5):
  - **(a)** without `strategy`, the `react` fake runs with the trimmed message, and the response is 200 with a body that `deepEqual`s the fake's result (SC-005);
  - **(b)** with `strategy: "plan-and-execute"`, that fake runs;
  - **(c)** with `reflect: true` and the `ScriptedModel` scripted to approve (`structured("verdict", { approved: true, feedback: "" })`), the trace ends with a `critique` carrying `verdict: "aprovada"`, the body has `reflection: { approved: true, regenerations: 0 }`, and `metrics.llmCalls` = base + 1;
  - **(d)** `partial-limit` and `partial-error` return 200 with `stoppedBy` (and `error`) set (FR-006, SC-010);
  - **(e)** `bad-contract` and `throws` return 500 `INTERNAL` with the generic message;
  - **(f)** a valid request after the 500 still gets 200 (FR-015).
- [X] T011 [P] [US1] Extend src/config/env.test.ts for `loadServerEnv`:
  - defaults `3000` / `127.0.0.1`;
  - `PORT=8080` is accepted;
  - `PORT` of `0`, `70000` or `abc` is rejected with a `ConfigError` that names `PORT` without echoing the value;
  - a blank `HOST` falls back to the default.
- [X] T012 [P] [US1] Create src/index.test.ts for `parseServerArgs(argv)`:
  - `[]` gives `{ store: "json" }`;
  - `--store memory` and `--store mysql` are accepted;
  - `--store foo` and an unknown flag throw a usage error listing the valid values;
  - importing the module does not start the server, thanks to the `import.meta.main` guard.

### Implementation for User Story 1

- [X] T013 [US1] Add the `POST /chat` route in src/http/server.ts:
  1. `ChatRequest.safeParse(req.body)`; on failure, throw `InvalidBodyError(toIssues(error))`;
  2. `resolveStrategy(catalog, strategy, { reflect }, deps)`;
  3. `strategy.run(message)`;
  4. `ChatResponse.parse(result)`, then 200.

  No try/catch: Express 5 forwards async rejections (research.md R8). Makes T010 pass.
- [X] T014 [P] [US1] Add `loadServerEnv(env)` to src/config/env.ts with the existing `parseEnv` helper, per data-model.md ServerEnv.PORT and ServerEnv.HOST. Makes T011 pass.
- [X] T015 [US1] Fill src/index.ts (research.md R10; contracts/http-chat.md, "Servidor"):
  - export `parseServerArgs`, with `--store` validated by zod against `STORE_KINDS`;
  - under `import.meta.main`:
    1. validate `loadOpenRouterEnv` and `loadServerEnv`;
    2. open the store once without resetting it: JSON `createJsonStore()` + `load()`, memory `createMemoryStore()`, MySQL `connectMysql` + `createMysqlStore`;
    3. build `deps = { model: createModel(config), tools: createTools(store) }`, then `createApp({ deps })` and `listen`;
    4. print `OpsPilot ouvindo em http://HOST:PORT (store: …)`;
    5. on SIGINT/SIGTERM, close the server and the MySQL connection;
  - `ConfigError`, `StoreUnavailableError` and usage errors go to `stderr` with exit 2.

  Makes T012 pass. Depends on T013, T014.

**Checkpoint**: US1 funcional. `npm test` verde. Com a chave do usuário: quickstart.md §2, §3, §5,
§6 e §7.

---

## Phase 4: User Story 2 - Erros claros e baratos para pedidos inválidos (Priority: P2)

**Goal**: corpo inválido → 400 com as issues; corpo grande → 413; estratégia desconhecida → 422
com as válidas; rota inexistente → 404 em JSON. Em todos esses casos, nada executa.

**Independent Test**: enviar ao servidor de teste os corpos inválidos e a estratégia desconhecida,
e conferir status, detalhes, e que o contador de chamadas das estratégias falsas e o
`ScriptedModel` ficaram em zero (spec, US2).

### Tests for User Story 2 (write first, must FAIL) ⚠️

- [X] T016 [US2] Extend src/http/server.test.ts (contracts/http-chat.md, "400", "413", "422", "404"; guarantees 1 and 5).

  400 `INVALID_BODY`, with the expected `issues[].path`, for each of these bodies:
  - `{}`;
  - `{ message: "   " }`;
  - `message` with 4.001 characters;
  - `strategy: null`;
  - `strategy: ""`;
  - `reflect: "sim"`;
  - `{ message: "oi", stratgy: "x" }` (issue `stratgy`);
  - `[]`;
  - a `text/plain` body (root issue);
  - `{oops` (root issue `JSON malformado`).

  Other statuses:
  - a body over 100 kb → 413 `PAYLOAD_TOO_LARGE`;
  - `strategy: "foo"` → 422 with `validStrategies` equal to the catalog names;
  - `strategy: "reflect:react"` → 422 whose message mentions `reflect: true`;
  - `strategy: "React"` → 422;
  - `GET /chat` and `POST /nada` → 404 `NOT_FOUND` in JSON.

  For every case:
  - no fake factory was called and `model.callCount` is still 0 (SC-001);
  - each rejection takes < 1 s (SC-002);
  - a valid request afterwards still gets 200 (SC-004).

### Implementation for User Story 2

- [X] T017 [US2] Harden src/http/server.ts:
  - `express.json({ limit: "100kb" })`;
  - body validation and `resolveStrategy` both happen before any `run`, with nothing created or executed on failure;
  - a catch-all after the routes throws the not-found marker with the message `Rota <MÉTODO> <caminho> não existe. Use POST /chat.`;
  - the body-parser errors (`entity.parse.failed`, `entity.too.large`) reach `toHttpError` untouched.

  Makes T016 pass.

**Checkpoint**: US1 e US2 funcionais. Com o servidor real: quickstart.md §4.

---

## Phase 5: User Story 3 - Limite de tempo por pedido (Priority: P2)

**Goal**: execução acima de 180 s → 504, com a execução **interrompida**: nenhuma nova chamada ao
modelo nem ação nas ferramentas, inclusive na reflexão. A desconexão do cliente interrompe do
mesmo jeito. As estratégias ganham `RunOptions.signal`, opcional.

**Independent Test**: com `timeoutMs: 50` e uma estratégia falsa que espera o sinal, receber 504
`TIMEOUT` e confirmar que a estratégia viu o aborto e não fez a "ação" seguinte. O pedido
seguinte é atendido (spec, US3).

### Tests for User Story 3 (write first, must FAIL) ⚠️

- [X] T018 [P] [US3] Extend src/agents/strategy.test.ts:
  - `RunOptions.parse({ signal: new AbortController().signal })` succeeds;
  - `{ signal: "x" }` fails;
  - `{}` still defaults `maxIterations` to 10.
- [X] T019 [P] [US3] Create src/agents/deadline.test.ts (contracts/strategy-catalog.md, "Prazo"):
  - a run that finishes before the deadline resolves with its value, and its signal was never aborted;
  - a run slower than `timeoutMs: 20` rejects with `ExecutionTimeoutError` (`timeoutMs: 20`), and the signal handed to `run` is aborted;
  - an external signal aborted first aborts the run's signal and rejects with that reason;
  - the timer is cleared in every path (no pending timer keeps the test alive).
- [X] T020 [P] [US3] Extend src/agents/react.test.ts with interruption cases (contracts/strategy-catalog.md, "RunOptions.signal", guarantees 2–3):
  - a `ScriptedModel` step aborts the controller and returns a `callTool("open_incident", …)`: the result has `stoppedBy: "error"` and `error: "execução interrompida"`, the model was called once, the memory store has 0 incidents, and `run` did not throw;
  - an already-aborted signal makes 0 tool actions;
  - all existing cases still pass without `signal`.
- [X] T021 [P] [US3] Extend src/agents/plan-and-execute.test.ts:
  - abort during the planner call: the executor model is never called;
  - abort during the executor call that requests `open_incident`: the tool does not run (0 incidents);
  - both cases give `stoppedBy: "error"` and `error: "execução interrompida"`, with a partial answer.
- [X] T022 [P] [US3] Extend src/agents/reflection.test.ts:
  - `runOptions.signal` reaches the fake base unchanged;
  - a base that returns interrupted comes back as-is, with `reflection { approved: null, regenerations: 0 }` and no critic call;
  - abort inside the critic call (a script step function aborts): no regeneration is attempted, and the result has `stoppedBy: "error"`, `error: "execução interrompida"` and the last answer kept;
  - aborted before a regeneration: `model.callCount` does not grow.
- [X] T023 [P] [US3] Extend src/http/server.test.ts (contracts/http-chat.md, "504", guarantees 3–5):
  - add a `hangs` fake that waits for `options.signal`, records `aborted = true`, and only would record an "action" when not aborted;
  - with a second app at `timeoutMs: 50`: 504 `TIMEOUT` with `timeoutSeconds: 0.05`, received in < 50 ms + 1 s (SC-003); then `hangs` saw the abort and recorded no action (SC-009); the next request gets 200;
  - client disconnect, on an app with `timeoutMs: 5000`: `fetch` with its own `AbortController` aborted at 20 ms makes `hangs` see the abort;
  - `createApp({ timeoutMs: 0 })` throws.

### Implementation for User Story 3

- [X] T024 [P] [US3] Make `ScriptedModel._generate(messages, options)` call `options.signal?.throwIfAborted()` before consuming a script step in src/agents/testing/scripted-model.ts. This mirrors the real model's fetch (research.md R6 (d)). Existing tests pass no signal and are unaffected.
- [X] T025 [US3] Add the optional `signal` to `RunOptions` in src/agents/strategy.ts, per data-model.md RunOptions.signal (`z.instanceof(AbortSignal)`); RunOptions.maxIterations stays unchanged. Also export `INTERRUPTED = "execução interrompida"` and a helper `failureMessage(error, signal)` that returns `INTERRUPTED` when the signal is aborted. Makes T018 pass.
- [X] T026 [P] [US3] Pass `signal` in the `agent.stream` config and use `failureMessage` in the catch in src/agents/react.ts. Makes T020 pass. Depends on T024, T025.
- [X] T027 [P] [US3] Pass `signal` in the `graph.stream` config and use `failureMessage` in the catch in src/agents/plan-and-execute.ts. Nodes already forward `config` to the models and the `ToolNode`. Makes T021 pass. Depends on T024, T025.
- [X] T028 [P] [US3] In src/agents/reflection.ts:
  - put `runOptions?.signal` in the `RunnableConfig` used by the critic and the regeneration;
  - call `signal?.throwIfAborted()` before each critique and each regeneration;
  - use `failureMessage` for the error.

  Makes T022 pass. Depends on T024, T025.
- [X] T029 [P] [US3] Create src/agents/deadline.ts with `CHAT_TIMEOUT_MS = 180_000` and `runWithDeadline(run, { timeoutMs, signal })`, per contracts/strategy-catalog.md "Prazo" and research.md R5. It uses an internal `AbortController` linked to the external signal, `setTimeout` → abort + `ExecutionTimeoutError(timeoutMs)`, and clears the timer in `finally`. Makes T019 pass. Depends on T005.
- [X] T030 [US3] Wire the deadline in the `POST /chat` route of src/http/server.ts (research.md R5, R7):
  - create a disconnect `AbortController`;
  - `res.on("close", () => { if (!res.writableEnded) controller.abort() })`;
  - run `runWithDeadline((signal) => strategy.run(message, { signal }), { timeoutMs, signal: controller.signal })`;
  - use `CHAT_TIMEOUT_MS` as the `createApp` default for ChatAppOptions.timeoutMs (data-model.md);
  - when the client is gone, write nothing.

  Makes T023 pass. Depends on T026–T029.

**Checkpoint**: US1, US2 e US3 funcionais. Os testes da arena e do bench passam sem mudança.
quickstart.md §8.

---

## Phase 6: User Story 4 - Catálogo único de estratégias (Priority: P3)

**Goal**: a arena usa o mesmo catálogo do HTTP, com os mesmos nomes e o mesmo comportamento. Uma
estratégia registrada só no catálogo aparece no HTTP, com e sem reflexão, sem mudar a camada HTTP.

**Independent Test**: registrar uma estratégia falsa só no catálogo do app de teste e pedi-la pelo
nome, com e sem `reflect`. Rodar os testes da arena sem mudança (spec, US4).

### Tests for User Story 4 (write first, must FAIL) ⚠️

- [X] T031 [P] [US4] Extend src/arena.test.ts (contracts/strategy-catalog.md, "Arena"):
  - `STRATEGY_NAMES` equals `[...Object.keys(STRATEGIES), ...Object.keys(STRATEGIES).map((n) => \`reflect:${n}\`)]`, still `react, plan-and-execute, reflect:react, reflect:plan-and-execute`;
  - `createArenaStrategy("reflect:plan-and-execute", deps).name === "reflect:plan-and-execute"`, and the same for `"react"`;
  - the existing `STRATEGY_NAMES` / `--strategies` assertions stay untouched.
- [X] T032 [P] [US4] Extend src/http/server.test.ts (FR-018, SC-007):
  - an app whose catalog adds `nova` (a fake factory) answers `{ message, strategy: "nova" }` with 200 and the fake's result;
  - with `reflect: true`, it runs wrapped (the trace ends with a reflection `critique`);
  - no change in src/http/ is needed for this.

### Implementation for User Story 4

- [X] T033 [US4] Refactor src/arena.ts to use the catalog:
  - remove `REGISTRY`;
  - derive `STRATEGY_NAMES` and the literal type `StrategyName` (`keyof typeof STRATEGIES` | `` `reflect:${keyof typeof STRATEGIES}` ``) from `STRATEGIES`;
  - add the exported `createArenaStrategy(name, deps)`, which strips `reflect:` and calls `resolveStrategy(STRATEGIES, base, { reflect }, deps)`;
  - keep flags, output, summary and exit codes as they are.

  Makes T031 pass. T032 should already pass after US1 (it is the regression proof).

**Checkpoint**: todas as histórias funcionais. quickstart.md §9.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: documentação, revisão de camadas e validação de ponta a ponta.

- [X] T034 [P] Update CLAUDE.md:
  - in "Comandos", `npm run dev -- [--store json|memory|mysql]` now starts the HTTP server (`POST /chat`, port 3000 by default) (contracts/http-chat.md, "Servidor");
  - in "Ambiente", `PORT` and `HOST` are optional, per data-model.md ServerEnv.PORT and ServerEnv.HOST.
- [X] T035 [P] Review the layers and the leak points in src/http/, src/domain/ and src/agents/ (constitution II, IV, VII):
  - `grep` that nothing under src/http/ imports `../store/` or `../agents/tools.ts`;
  - nothing in src/domain/ mentions HTTP status;
  - 500 bodies carry only the generic message;
  - no code reads `.env` directly.

  Fix anything found.
- [X] T036 Run the gates: `npm run typecheck` and `npm test` green, the whole suite under 5 s without network (SC-008), and no hanging handles (the test process exits on its own).
- [ ] T037 Run specs/003-chat-http-endpoint/quickstart.md §1–§9. §5–§8 need the user's OpenRouter key; for SC-006, run §5 10 times and expect ≥ 9 with ALT-001, ALT-002 and ALT-003. Then `npm run seed` to restore `data/db.json`.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: sem dependências.
- **Foundational (Phase 2)**: depende do Setup e **bloqueia** todas as histórias.
- **US1 (Phase 3)**: depende da fundação. É o MVP.
- **US2 (Phase 4)**: depende da fundação e da rota do US1 (T013). Os testes de US2 só fazem sentido com a rota no ar.
- **US3 (Phase 5)**: as tarefas de agentes (T018–T022, T024–T029) dependem só da fundação e podem correr em paralelo com o US1/US2. T023 e T030 dependem da rota do US1 (T013).
- **US4 (Phase 6)**: depende da fundação (catálogo, T007). T032 usa o harness do T010.
- **Polish (Phase 7)**: depende de todas as histórias.

### User Story Dependencies

- **US1 (P1)**: só a fundação.
- **US2 (P2)**: US1 (rota). Testável isoladamente pelos casos de erro.
- **US3 (P2)**: US1 (rota) só para a parte HTTP. A interrupção nas estratégias é independente.
- **US4 (P3)**: só a fundação para a arena. A prova de extensibilidade usa o harness do US1.

### Within Each User Story

- Tests MUST be written and FAIL before implementation.
- Domain errors and schemas → catalog and translation → app → route → entry point.
- In US3: `ScriptedModel` + `RunOptions.signal` → strategies and reflection → deadline → route.
- Story complete (checkpoint) before moving to the next priority.

### Shared files (avoid parallel edits)

- src/http/server.ts: T009 → T013 → T017 → T030.
- src/http/server.test.ts: T010 → T016 → T023 → T032, in order, never at the same time.

### Parallel Opportunities

- Phase 1: T002 alongside T001.
- Phase 2: T003 ‖ T004 (tests), then T005 ‖ T006, then T007 ‖ T008.
- US1: T010 ‖ T011 ‖ T012 (tests); T013 ‖ T014.
- US3: T018 ‖ T019 ‖ T020 ‖ T021 ‖ T022 ‖ T023 (tests); T024 ‖ T029; then T026 ‖ T027 ‖ T028 after T025.
- US4: T031 ‖ T032.
- US3 agent work (T018–T022, T024–T029) can run in parallel with US1/US2.

---

## Parallel Example: User Story 3

```bash
# Testes de interrupção, todos em arquivos diferentes:
Task: "Extend src/agents/strategy.test.ts with RunOptions.signal cases"
Task: "Create src/agents/deadline.test.ts"
Task: "Extend src/agents/react.test.ts with interruption cases"
Task: "Extend src/agents/plan-and-execute.test.ts with interruption cases"
Task: "Extend src/agents/reflection.test.ts with interruption cases"

# Depois de T024 (ScriptedModel) e T025 (RunOptions.signal):
Task: "Pass signal in src/agents/react.ts"
Task: "Pass signal in src/agents/plan-and-execute.ts"
Task: "Signal + throwIfAborted in src/agents/reflection.ts"
Task: "Create src/agents/deadline.ts"
```

## Parallel Example: User Story 1

```bash
Task: "Create src/http/server.test.ts harness + US1 cases"
Task: "Extend src/config/env.test.ts for loadServerEnv"
Task: "Create src/index.test.ts for parseServerArgs"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1 (Setup) → Phase 2 (Foundational).
2. Phase 3 (US1): `POST /chat` respondendo 200 e `npm run dev` no ar.
3. **STOP and VALIDATE**: `npm test` verde + quickstart.md §3, §5 e §6 com a chave do usuário.

### Incremental Delivery

1. Fundação → US1 (MVP: o copiloto acessível por HTTP).
2. US2 → erros claros, sem custo de modelo.
3. US3 → prazo de 180 s com interrupção real. Toca as estratégias de forma compatível.
4. US4 → arena no catálogo único.
5. Polish → CLAUDE.md, revisão de camadas, quickstart completo.

Cada incremento mantém `npm run typecheck` e `npm test` verdes. Commit só com aprovação do
usuário; `git push` só com aprovação manual.

---

## Notes

- [P] tasks = different files, no dependencies.
- [Story] label maps task to specific user story for traceability.
- Verify tests fail before implementing.
- O `.env` nunca é lido nem editado. Só o `.env.example` (T002).
- Sem dependências novas: nada de `supertest` nem `connect-timeout` (research.md R5, R11).
