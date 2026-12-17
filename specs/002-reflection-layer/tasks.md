---

description: "Task list for feature implementation: Camada de Reflexão (Reflection)"
---

# Tasks: Camada de Reflexão (Reflection)

**Input**: Design documents from `/specs/002-reflection-layer/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: INCLUÍDOS. A spec pede (FR-018) e a constituição exige que lógica nova nasça com teste
(Princípio V). Escreva cada teste antes da implementação e confirme que ele **falha**. Todos os
testes são determinísticos e sem rede: estratégia base falsa e `ScriptedModel`.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3)
- Include exact file paths in descriptions

## Path Conventions

Projeto único, igual à feature 001: código em `src/`, testes ao lado (`src/**/*.test.ts`). A
reflexão fica na camada Agent (`src/agents/reflection.ts`); a arena (Controller) só compõe. As
estratégias base (`react.ts`, `plan-and-execute.ts`), as ferramentas e os stores **não mudam**
(plan.md, Constraints). Nunca ler nem editar o `.env`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Confirmar a linha de base. Não há dependência nova nem pasta nova (plan.md).

- [X] T001 Confirm the baseline before any change: `npm run typecheck` and `npm test` green (feature 001), and `data/db.json` created with `npm run seed` for the quickstart (specs/002-reflection-layer/quickstart.md, Pré-requisitos)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Os dois campos opcionais que todas as histórias usam: `verdict` na crítica do trace e
`reflection` no resultado. Eles não quebram nada da 001 (plan.md, re-check pós-design).

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

### Tests for Foundational (write first, must FAIL) ⚠️

- [X] T002 [P] Extend src/agents/trace.test.ts:
  - `formatTrace` renders a critique with `verdict` as `aprovada: <feedback>` / `reprovada: <feedback>`, without "(restam N passos)" (contracts/cli.md, "Saída por estratégia");
  - `TraceEvent.parse` accepts a critique with `verdict` and `remainingSteps: []`;
  - a critique with `decision` keeps the 001 format.
- [X] T003 [P] Create src/agents/strategy.test.ts:
  - `RunResult.parse` accepts a result without `reflection`;
  - it accepts `reflection: { approved: null, regenerations: 0 }` and `{ approved: true, regenerations: 2 }`;
  - it rejects negative or non-integer `regenerations`.

### Implementation for Foundational

- [X] T004 [P] Add the optional `verdict` to the `critique` event and its formatting in src/agents/trace.ts. Follow data-model.md TraceEvent critique.verdict and TraceEvent critique.remainingSteps; TraceEvent critique.decision and TraceEvent critique.text stay unchanged. Makes T002 pass.
- [X] T005 [P] Add the optional `reflection` field to the `RunResult` schema in src/agents/strategy.ts, per data-model.md RunResult.reflection.approved and RunResult.reflection.regenerations. Makes T003 pass.

**Checkpoint**: `npm test` verde, com os testes da 001 intactos. Fundação pronta.

---

## Phase 3: User Story 1 - Resposta conferida antes de chegar ao plantonista (Priority: P1) 🎯 MVP

**Goal**: `reflect:react` roda a ReAct, passa a resposta pelo crítico e, se ela for reprovada, regenera só a resposta, sem ferramentas, até aprovar ou esgotar `maxReflections` (padrão 2).

**Independent Test**: `npm run arena -- --strategies react,reflect:react "Quais alertas estão disparando agora?"` mostra, em `reflect:react`, o trace da ReAct seguido de `critique | aprovada: …` (ou de reprovação → nova `answer` → nova crítica), e `metrics` com `approved=` e `regenerations=`. O `llmCalls` é o da ReAct + `2 × regenerations + 1` (quickstart.md §3).

### Tests for User Story 1 (write first, must FAIL) ⚠️

- [X] T006 [P] [US1] Create src/agents/reflection.test.ts with a **fake base strategy** (returns a fixed `RunResult` with observations) and a `ScriptedModel` for the critic/regeneration. Cover guarantees 1, 4–9 of contracts/reflection.md:
  - **(a)** approval on the first evaluation: 1 extra call; trace = base + `critique{verdict:"aprovada"}`; `reflection {approved:true, regenerations:0}`;
  - **(b)** reject then approve: new `answer` + new critique; extra calls = 3; `regenerations: 1`;
  - **(c)** always reject: stops at `maxReflections` 2; `approved:false`; extra calls = 5; `result.answer` = last `answer` event;
  - **(d)** `llmCalls` = base + extras, and `latencyMs` from the injected clock;
  - **(e)** `name === "reflect:<base>"`;
  - **(f)** the critic prompt contains the question, the answer and the observations as JSON (or "sem observações" when there are none); the regeneration prompt contains the feedback and the rejected answer;
  - **(g)** rejection with empty feedback → the default feedback goes to the regeneration;
  - **(h)** invalid verdict → `stoppedBy:"error"`, never approval;
  - **(i)** critic failure → `stoppedBy:"error"`, `approved:null`, `answer` = last generated; regeneration failure → `approved:false`; `run` never throws;
  - **(j)** `maxReflections: 0` only evaluates; `-1` or `1.5` throws when the layer is created.
- [X] T007 [US1] In src/agents/reflection.test.ts, add the integration with the **real ReAct** (`createReactStrategy`) and a shared `ScriptedModel`:
  - the base uses `open_incident` and answers; the critic rejects; the regeneration answers; the critic approves;
  - `llmCalls` = 2 (base) + 3;
  - the trace has a single `action`, and the MemoryStore has only `INC-001` (`resolveIncident("INC-002")` → `IncidentNotFoundError`). No tool ran again (SC-007).
- [X] T008 [P] [US1] Extend src/agents/trace.test.ts: `formatMetrics` appends `approved=yes|no|- regenerations=N` when the result has `reflection`, and stays identical to 001 without it (contracts/cli.md, "Saída por estratégia").
- [X] T009 [P] [US1] Extend src/arena.test.ts: `parseArenaArgs(["--strategies", "react,reflect:react"])` returns both, in order.

### Implementation for User Story 1

- [X] T010 [US1] Implement `withReflection(strategy, options)` in src/agents/reflection.ts (research.md R1–R7). Makes T006/T007 pass.
  - **Options**: zod validation of data-model.md ReflectionOptions.model, ReflectionOptions.maxReflections and ReflectionOptions.now.
  - **Critic**: `withStructuredOutput(Verdict, { name: "verdict", method: "functionCalling" })`, re-validated with `Verdict.parse`, per data-model.md Verdict.approved and Verdict.feedback. Empty feedback on a rejection uses the default.
  - **Regeneration**: 1 call `model.invoke` **without** `bindTools`.
  - **Pure functions** for the observations and both prompts.
  - **Loop** per research.md R6.
  - **Counting** with its own `LlmCallCounter`, added to the base's.
  - **Result** filling data-model.md RunResult.reflection.approved and RunResult.reflection.regenerations.
  - **Errors** per research.md R7, without throwing.
- [X] T011 [P] [US1] Extend `formatMetrics` in src/agents/trace.ts with `approved` and `regenerations` when `reflection` is present. Makes T008 pass.
- [X] T012 [P] [US1] Register `reflect:react` in the `REGISTRY` of src/arena.ts as `(deps) => withReflection(createReactStrategy(deps), { model: deps.model })`. Makes T009 pass.

**Checkpoint**: US1 funciona sozinha: typecheck e testes verdes, quickstart.md §3 OK.

---

## Phase 4: User Story 2 - Reflexão sobre qualquer estratégia (Priority: P2)

**Goal**: A mesma camada envolve a plan-and-execute (e qualquer estratégia). Uma base que parou por limite ou erro passa direto, e as críticas da reflexão são distinguíveis das do replanner.

**Independent Test**: `npm run arena -- --strategies reflect:plan-and-execute "Liste os alertas disparando e abra um incidente para cada serviço afetado"` mostra as críticas do replanner (`seguir:`/`ajustar:`/`encerrar:`) e, no fim, as da reflexão (`aprovada:`/`reprovada:`). `data/db.json` não tem incidentes duplicados (quickstart.md §4).

### Tests for User Story 2 (write first, must FAIL) ⚠️

- [X] T013 [P] [US2] Extend src/agents/reflection.test.ts:
  - **(a)** fake base with `stoppedBy: "iteration-limit"` and with `"error"` → the result comes back as the base returned it, plus `reflection {approved:null, regenerations:0}`, and the model gets no call (`ScriptedModel.callCount === 0`);
  - **(b)** real plan-and-execute + `ScriptedModel`: the replanner critiques keep `decision`, the reflection critiques have `verdict`, and none has both; the reflection critique comes after the plan-and-execute `answer`.
- [X] T014 [P] [US2] Extend src/arena.test.ts: `--strategies reflect:plan-and-execute` is accepted.

### Implementation for User Story 2

- [X] T015 [US2] In src/agents/reflection.ts, return the base result unchanged (plus `reflection {approved:null, regenerations:0}`) when `stoppedBy ≠ "answer"`, without calling the critic (contracts/reflection.md, guarantee 3; FR-010). Makes T013 pass.
- [X] T016 [US2] Register `reflect:plan-and-execute` in the `REGISTRY` of src/arena.ts (`withReflection(createPlanAndExecuteStrategy(deps), { model: deps.model })`). Makes T014 pass.

**Checkpoint**: US1 e US2 funcionam de forma independente; quickstart.md §4 e §5 OK.

---

## Phase 5: User Story 3 - Comparar com e sem reflexão na arena (Priority: P3)

**Goal**: Na arena, as quatro estratégias rodam por padrão, um nome inválido lista as quatro, e o resumo mostra `approved` e `regenerations` quando há estratégia refletida.

**Independent Test**: `npm run arena -- --strategies reflect:foo` sai com código 2 listando `react, plan-and-execute, reflect:react, reflect:plan-and-execute` (quickstart.md §2). `npm run arena -- --strategies react,reflect:react` termina com o resumo de 6 colunas (contracts/cli.md, "Resumo").

### Tests for User Story 3 (write first, must FAIL) ⚠️

- [X] T017 [US3] Extend src/arena.test.ts:
  - `STRATEGY_NAMES` and the default of `parseArenaArgs([])` are the four, in the order of contracts/cli.md;
  - `--strategies reflect:foo` → `ArenaUsageError` listing the four;
  - `formatSummary` with a reflected row renders the `approved`/`regenerations` columns (`-` for a non-reflected strategy) exactly as in contracts/cli.md "Resumo";
  - without reflected rows, the existing 001 table test keeps passing unchanged.

### Implementation for User Story 3

- [X] T018 [US3] In src/arena.ts, make `formatSummary` add the `approved` and `regenerations` columns only when some result has `reflection`; keep the registry order (contracts/cli.md). Makes T017 pass.

**Checkpoint**: todas as histórias funcionam de forma independente; quickstart.md §2 e §3 OK.

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Documentação e validação final

- [X] T019 [P] Update CLAUDE.md: the arena's strategy list (`react`, `plan-and-execute`, `reflect:react`, `reflect:plan-and-execute`) and the note that the default runs all four.
- [X] T020 [P] Update specs/001-reasoning-core/contracts/reasoning-strategy.md with a note linking to specs/002-reflection-layer/contracts/reflection.md: the optional `critique.verdict` and `RunResult.reflection`, and the exception to guarantee 2 for reflected strategies.
- [X] T021 Run the constitution gates defined in package.json: `npm run typecheck` and `npm test` green, in < 5 s and without network (SC-006)
- [ ] T022 Run specs/002-reflection-layer/quickstart.md §1–§5 with the real model and record the results. Run `npm run seed` before §3 and §4 so the base starts from the seed. Check that `data/db.json` has no duplicated incidents after §4 (SC-007).

---

- [X] T023 Fix found in T022 (quickstart §4). The plan-and-execute replanner closed with "open_incident não está disponível" because its prompt does not list the tools. Changes:
  - test first in src/agents/plan-and-execute.test.ts: the replanner prompt lists the tools;
  - src/agents/plan-and-execute.ts: put the tool list in the replanner prompt and forbid closing while a requested action can still be done with them;
  - then rerun quickstart.md §4.

  This is a bug in the 001 base strategy; the reflection layer does not change.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies.
- **Foundational (Phase 2)**: depends on Setup and **blocks all stories** (fields `verdict` and `reflection`).
- **US1 (Phase 3)**: depends only on Foundational. It is the MVP.
- **US2 (Phase 4)**: depends on US1 (it extends `reflection.ts` and the same test file).
- **US3 (Phase 5)**: depends on US1 and US2 (it needs the four names registered to test the default and the list).
- **Polish (Phase 6)**: after the desired stories.

### Within each phase

- Tests are written first and must fail: T002–T003, T006–T009, T013–T014, T017.
- Same file is sequential:
  - src/agents/reflection.test.ts: T006 → T007 → T013;
  - src/agents/reflection.ts: T010 → T015;
  - src/arena.ts: T012 → T016 → T018;
  - src/arena.test.ts: T009 → T014 → T017;
  - src/agents/trace.ts: T004 → T011;
  - src/agents/trace.test.ts: T002 → T008.

### Parallel Opportunities

- Foundational: T002 ‖ T003, then T004 ‖ T005.
- US1: T006 ‖ T008 ‖ T009 (different files); after T010, T011 ‖ T012.
- US2: T013 ‖ T014.
- Polish: T019 ‖ T020.

---

## Parallel Example: User Story 1

```bash
# Testes primeiro, juntos (arquivos diferentes):
Task: "Create src/agents/reflection.test.ts (fake base + ScriptedModel)"
Task: "Extend src/agents/trace.test.ts (formatMetrics com reflection)"
Task: "Extend src/arena.test.ts (reflect:react)"

# Depois da implementação central (T010), juntos:
Task: "Extend formatMetrics in src/agents/trace.ts"
Task: "Register reflect:react in src/arena.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1: Setup (baseline).
2. Phase 2: Foundational (`verdict` + `reflection`).
3. Phase 3: US1 (`withReflection` + `reflect:react`).
4. **STOP and VALIDATE**: `npm run typecheck`, `npm test` and quickstart.md §3.

### Incremental Delivery

1. Setup + Foundational → base pronta, 001 intacta.
2. US1 → validar → MVP (`reflect:react`).
3. US2 → validar quickstart.md §4 e §5 (`reflect:plan-and-execute`, base com limite).
4. US3 → validar quickstart.md §2 e §3 (padrão com as quatro, resumo com aprovação).
5. Polish → gates + quickstart completo.

Cada história mantém as anteriores funcionando. Commit só com typecheck e testes verdes
(constituição), e só quando pedido; `git push` com aprovação manual.

---

## Notes

- [P] = different files, no dependency on unfinished tasks.
- [Story] maps the task to the spec's user story.
- Field constraints come from data-model.md; tasks cite them instead of copying them.
- The reflection never runs tools: if a test sees the store change after the base, it is a bug (SC-007).
- Never read or edit `.env`.
