---

description: "Task list for feature implementation: Persistência real de operações (SQLite)"
---

# Tasks: Persistência real de operações (SQLite)

**Input**: Design documents from `/specs/004-sqlite-ops-store/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: INCLUÍDOS. A spec pede (FR-026 a FR-029) e a constituição exige que lógica nova nasça
com teste (Princípio V). Escreva cada teste antes da implementação e confirme que ele **falha**.
Todos os testes são sem rede e não tocam `data/`:
- a base dos testes é SQLite `:memory:` ou o store em memória;
- o único arquivo de base é o do teste de persistência, criado em `os.tmpdir()` e apagado no fim.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1, US2, US3, US4)
- Include exact file paths in descriptions

## Path Conventions

Projeto único, como nas features 001 a 003: código em `src/`, testes ao lado
(`src/**/*.test.ts`).

Camadas (constituição 2.0.0, Princípio II):
- SQL só em `src/store/sqlite-ops-store.ts`;
- `src/agents/tools.ts` depende do contrato `OpsStore`, nunca da classe concreta;
- só as raízes de composição (`src/index.ts`, `src/arena.ts`, `src/scripts/seed.ts`) conhecem
  `SqliteOpsStore`.

Restrições (plan.md, Constraints):
- toda instrução SQL é `db.prepare(<literal>)`, com valores só por parâmetro (research R3);
- sem dependência nova;
- o bench não muda;
- nunca ler nem editar o `.env` (o `.env.example` pode ser lido e editado).

Ordem das remoções:
- o MySQL sai primeiro (Phase 1), porque não acompanharia o contrato novo;
- o JSON sai na US1, quando o SQLite o substitui;
- assim, `npm run typecheck` e `npm test` ficam verdes em todo checkpoint.

---

## Phase 1: Setup — remover o MySQL

**Purpose**: tirar o que a constituição 2.0.0 proíbe (MySQL/Sequelize) antes de mexer no
contrato. O JSON continua por enquanto, como base padrão (Clarification Q1, research R12).

- [X] T001 Confirm the baseline before any change: `npm run typecheck` and `npm test` green.
- [X] T002 Delete src/store/mysql.ts, src/store/mysql.test.ts, src/store/models.ts and docker-compose.yml, then run `npm uninstall sequelize mysql2` (updates package.json and package-lock.json) (research R12).
- [X] T003 Remove the `mysql` option from the composition roots (transitional state; `json` goes away in US1):
  - src/arena.ts: `STORE_KINDS = ["json", "memory"]`; drop the mysql branch of `openStore` and its imports; update the usage string;
  - src/index.ts: drop the mysql branch of `openStore`, the `loadDbEnv`/mysql imports, and `mysql` from `USAGE` and the header comment;
  - src/scripts/seed.ts: `SEED_TARGETS = ["json"]`; drop `describeDbError` and print `seed falhou: <message>`;
  - update the expectations in src/arena.test.ts, src/index.test.ts and src/scripts/seed.test.ts (valid lists become `json, memory` and `json`).
- [X] T004 [P] Remove `DbEnv`, `loadDbEnv` and `DbConfig` from src/config/env.ts, and the `loadDbEnv` tests from src/config/env.test.ts.
- [X] T005 [P] Remove the MySQL block (the `DB_*` lines and their comment) from .env.example. Read .env.example before editing; never read or touch `.env`.

**Checkpoint**: `npm run typecheck` and `npm test` green; `grep -rniE 'mysql|sequelize|DB_HOST' src package.json .env.example` finds nothing.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: as entidades novas (tier, summary nulo, Runbook) e o seed Mercadinho, de que as quatro
histórias dependem. Nenhuma operação nova ainda: o contrato de store não muda nesta fase.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

### Tests for Foundational (write first, must FAIL) ⚠️

- [X] T006 [P] In src/domain/incidents.test.ts, assert that `newIncident` returns `summary: null` (data-model.md Incident.summary) and that `resolveIncidentRecord` keeps `summary: null` while setting `resolvedAt`.
- [X] T007 [P] In src/store/testing/store-contract.ts, update the existing cases to the new entity shapes (contracts/ops-store.md):
  - "seed: 5 serviços" also asserts each tier: `auth: high`, `checkout-api: critical`, `notifications: standard`, `payments: critical`, `search: standard` (data-model.md Service.tier, data-model.md "Seed");
  - the `openIncident` `deepEqual` includes `summary: null`.

### Implementation for Foundational

- [X] T008 [P] In src/domain/schemas.ts, add `ServiceTier`, `Service.tier`, `Summary`, nullable `Incident.summary` and the `Runbook` schema and type, per data-model.md Service.tier, Incident.summary, Runbook.service and Runbook.content. Update the header comment: the stores are memory and SQLite, not MySQL.
- [X] T009 In src/domain/incidents.ts, make `newIncident` set `summary: null` (data-model.md Incident.summary). Depends on T008. Makes T006 pass.
- [X] T010 In src/store/dataset.ts, add `runbooks: z.array(Runbook)` to `Dataset` (data-model.md "Dataset"). Depends on T008.
- [X] T011 Rewrite src/store/seed-data.ts as a TypeScript literal of the Mercadinho scenario (research R8, data-model.md "Seed"):
  - the 5 services with their tiers;
  - the 6 alerts copied verbatim from data/seed.json;
  - 0 incidents;
  - 3 runbooks (`checkout-api`, `payments`, `auth`) in pt-BR, each covering sintomas, primeiras verificações, mitigação and quando escalar, written as template literals.

  Validate the literal at load with `Seed = Dataset.extend({...})`, with lengths 5/6/0/3. Keep the exports `SEED` (frozen) and `seedDataset()` (a `structuredClone` that includes `runbooks`). Drop `SEED_FILE` and the `fs` read; `grep -rn SEED_FILE src` and fix any importer. Then delete data/seed.json. Depends on T008, T010.
- [X] T012 Run `npm run typecheck` and `npm test`. Fix fallout only where the types require it: in src/store/memory.ts, src/store/json.ts, src/bench.ts and src/agents/tools.ts (`list_services` still maps names only). No behavior change. The JSON contract tests pass because `reset()` writes the new seed.

**Checkpoint**: green; the memory and JSON stores pass the updated contract.

---

## Phase 3: User Story 1 - Incidentes que sobrevivem ao reinício (Priority: P1) 🎯 MVP

**Goal**: SQLite becomes the default base (`OPSPILOT_DB`, default `./data/opspilot.db`):
- the base itself enforces the closed domains;
- every query is parameterized;
- an empty base is seeded on open;
- data survives restarts.

The JSON store leaves the project.

**Independent Test**: open a file under `os.tmpdir()`, open and resolve incidents, close and reopen, and find the same incidents. Seed, `CHECK` and hostile text are checked on `:memory:` (spec US1; quickstart.md §2, §3, §6).

### Tests for User Story 1 (write first, must FAIL) ⚠️

- [X] T013 [P] [US1] In src/config/env.test.ts, add `loadStoreEnv` tests (data-model.md "Configuração" OPSPILOT_DB):
  - absent → `{ dbPath: "./data/opspilot.db" }`;
  - `""` and `"   "` → default;
  - `":memory:"` passes through;
  - `" ./x.db "` → `"./x.db"`.
- [X] T014 [P] [US1] Create src/store/sqlite-ops-store.test.ts with the contract and the schema guarantees:
  - `describeStoreContract("SqliteOpsStore", { setup: async (now) => new SqliteOpsStore(":memory:", { now }) })`;
  - **CHECK** (research R3, R14): for each of the 5 closed columns, a direct prepared write with an out-of-domain value through `store._db` throws `CHECK constraint failed` and leaves the row counts unchanged. The columns are `services.tier`, `alerts.severity`, `alerts.status`, `incidents.severity` and `incidents.status`. Every value of `ServiceTier.options`, `Severity.options`, `AlertStatus.options` and `IncidentStatus.options` is accepted, which proves the DDL lists match the zod enums;
  - **coherence**: an incident `resolved` with `resolved_at` NULL, and one `open` with `resolved_at` set, are rejected;
  - **foreign keys**: an alert, an incident or a runbook for a service not in `services` is rejected;
  - **hostile text** (SC-004): `openIncident` with title `Checkout'; DROP TABLE incidents; --` round-trips byte for byte, and the 4 tables keep their row counts;
  - **SQL guard** (FR-005, research R14): read src/store/sqlite-ops-store.ts as text and assert that no string or template literal containing SQL keywords has `${`, and that no `prepare(`/`exec(` argument is built with `+`.
- [X] T015 [US1] In src/store/sqlite-ops-store.test.ts (after T014, same file), add the lifecycle tests (contracts/ops-store.md "SqliteOpsStore"):
  - a fresh `:memory:` has 5 services, 6 alerts, 0 incidents and 3 runbooks (counted with `SELECT COUNT(*)` through `store._db`);
  - `reset()` twice, with incidents opened in between → 5/6/0/3, and the next id is `INC-001` (SC-002);
  - `snapshot()`, then mutate, then `restore(snapshot)` → `snapshot()` equals the first one;
  - the constructor with a file path (in a `mkdtemp` dir under `os.tmpdir()`, removed in `after`):
    - persistence and no reseed: open, `openIncident` ×2, `resolveIncident` with a summary, `close()`; reopen and `listIncidents()` returns the same incidents, and the next id continues (`INC-003`) (SC-001, FR-010a);
    - a file where `services` was created with only `name` → `StoreUnavailableError` mentioning "estrutura incompatível" and `services`;
    - a nested, non-existent directory is created;
    - a text file → `StoreUnavailableError` with "não é uma base SQLite";
    - a directory path → `StoreUnavailableError` with "não foi possível abrir";
    - `":memory:"` creates no file;
    - every message names the path and carries no stack.
- [X] T016 [P] [US1] Update the composition tests (contracts/cli.md):
  - src/index.test.ts and src/arena.test.ts: the default store is `sqlite`; `--store memory` is accepted; `--store json` and `--store mysql` are invalid, with "Válidos: sqlite, memory";
  - src/scripts/seed.test.ts: `parseSeedArgs([])` → `{}`; `["--store", "sqlite"]`, `["--foo"]` and `["x"]` throw `SeedUsageError`, whose message says the seed takes no flags and mentions `OPSPILOT_DB`.

### Implementation for User Story 1

- [X] T017 [P] [US1] In src/config/env.ts, add `DEFAULT_DB_PATH = "./data/opspilot.db"` and `loadStoreEnv(env): { dbPath: string }`, validated with zod (trimmed, blank → default), per data-model.md "Configuração" OPSPILOT_DB. Makes T013 pass.
- [X] T018 [P] [US1] Create src/store/paths.ts with `displayPath`, moved from src/store/json.ts; json.ts imports it from there until it is deleted in T025.
- [X] T019 [US1] Create src/store/sqlite-ops-store.ts with the schema part of `class SqliteOpsStore implements Store` (research R14):
  - `readonly _db: DatabaseSync`; `constructor(path = loadStoreEnv(process.env).dbPath, { now })` opens the base (see T021) and runs the DDL from data-model.md "Esquema SQLite" as one constant via `this._db.exec(SCHEMA)`. It must cover data-model.md Service.name, Service.tier, Alert.id, Alert.service, Alert.title, Alert.severity, Alert.status, Alert.firedAt, Incident.id, Incident.title, Incident.service, Incident.severity, Incident.status, Incident.openedAt, Incident.resolvedAt, Incident.summary, Runbook.service and Runbook.content: `STRICT` tables, `CHECK` lists written literally, the incident coherence `CHECK`, and foreign keys;
  - the structure check via `SELECT name FROM pragma_table_info(?)` against the expected columns (research R5);
  - pure row ↔ entity mappers whose output passes the domain schemas (data-model.md "Linha ↔ domínio": Alert.firedAt, Incident.openedAt, Incident.resolvedAt, Incident.summary);
  - `readonly path` and `close()`.
- [X] T020 [US1] In src/store/sqlite-ops-store.ts, implement the operations of the current contract with the same ordering, sequence and error messages as the memory store (data-model.md "Ordenação e sequência"; research R6):
  - `listServices`, `listAlerts(status?)`, `listIncidents()`, `openIncident(input)` (service check reuses `assertServiceExists`), `resolveIncident(id)` (reuses `resolveIncidentRecord`);
  - every statement with values is a `this._db.prepare(<literal>)` with parameters; multi-statement writes run between `BEGIN IMMEDIATE` and `COMMIT` (constants via `exec`), with `ROLLBACK` on error;
  - `snapshot(): Dataset`;
  - `restore(data)`: in one transaction, delete incidents, alerts, runbooks and services, then insert `data`;
  - `reset()` = `restore(seedDataset())`;
  - the constructor applies the seed when `services` is empty (FR-010a).

  Makes T014 and the `:memory:` cases of T015 pass.
- [X] T021 [US1] In the `SqliteOpsStore` constructor in src/store/sqlite-ops-store.ts, add the opening part (contracts/ops-store.md "Construtor"; research R9, R14):
  - `":memory:"` is used as is;
  - otherwise `mkdirSync(dirname(path), { recursive: true })`, then `new DatabaseSync(path, { timeout: 5000 })`;
  - every failure from mkdir, the open, the DDL, the structure check or the seed closes the connection and becomes a `StoreUnavailableError`, using the research R9 table (by `errcode`: 26, 14, 5) and `displayPath`.

  Makes the remaining T015 cases pass.
- [X] T022 [US1] Switch src/arena.ts to SQLite (contracts/cli.md, arena):
  - `STORE_KINDS = ["sqlite", "memory"]`, default `sqlite`, usage string `[--store sqlite|memory]`;
  - `openStore("sqlite")`: `new SqliteOpsStore(loadStoreEnv(process.env).dbPath)`, take `initial = store.snapshot()`, `fresh()` runs `restore(initial)` and returns the store, `close()` runs `store.close()`, label `sqlite (<displayPath>)`;
  - remove the JSON branch and its imports.
- [X] T023 [US1] Switch src/index.ts to SQLite (contracts/cli.md, `npm run dev`). Depends on T022 (`STORE_KINDS`):
  - `USAGE` becomes `[--store sqlite|memory]`;
  - `openStore("sqlite")` builds `new SqliteOpsStore(loadStoreEnv(process.env).dbPath)` inside the pre-listen `try` (`StoreUnavailableError` → exit 2), with label `sqlite (<displayPath>)` and `close: () => store.close()`;
  - remove the JSON branch and imports, and update the header comment.
- [X] T024 [US1] Rewrite src/scripts/seed.ts (contracts/cli.md, `npm run seed`):
  - `parseSeedArgs` accepts no flags or positionals; anything else throws `SeedUsageError` with the contract message;
  - `main` opens `OPSPILOT_DB` with `new SqliteOpsStore(loadStoreEnv(process.env).dbPath)`, calls `reset()`, and prints `seed ok: 5 services, 6 alerts (3 firing, 3 resolved), 3 runbooks` (runbooks counted via `snapshot().runbooks.length`) and `base: <displayPath>`;
  - `StoreUnavailableError` → `seed falhou: …`, exit 2; `close()` in `finally`;
  - update the header comment.

  Makes T016 pass.
- [X] T025 [US1] Delete src/store/json.ts and src/store/json.test.ts. Then `grep -rnE 'json\.ts|createJsonStore|DEFAULT_DB_FILE|db\.json' src` and fix the leftovers, including the comments in src/store/store.ts, src/store/dataset.ts and src/store/memory.ts.
- [X] T026 [P] [US1] In .gitignore, replace the `data/db.json` and `data/*.tmp` entries (and their comment) with `data/` and a comment saying it holds the local SQLite base (FR-024).
- [X] T027 [P] [US1] In .env.example, add a commented `# OPSPILOT_DB=./data/opspilot.db` line with a short comment: optional; empty uses the default; `:memory:` keeps the base in memory (data-model.md "Configuração" OPSPILOT_DB). Read .env.example first; never read or touch `.env`.

**Checkpoint**: green. These run without network: quickstart.md §2 (seed and idempotence), §3 (direct writes rejected), §6 (open errors, `--store json` rejected) and §8 (repository). `rm -f data/opspilot.db && npm run dev` starts without `npm run seed` (needs the OpenRouter key, set by the user).

---

## Phase 4: User Story 2 - Copiloto consulta incidentes e runbooks (Priority: P1)

**Goal**: the contract becomes `OpsStore`, with:
- an incident filter;
- runbook lookup;
- a resolution summary.

The agent gains `list_incidents` (default `open`) and `consultar_runbook`, and `resolve_incident` accepts `summary`. Both stores pass the extended contract.

**Independent Test**: with the seed plus one open and one resolved incident, call the tools directly (no model) and check every filter and error case (spec US2).

### Tests for User Story 2 (write first, must FAIL) ⚠️

- [X] T028 [P] [US2] In src/domain/incidents.test.ts, test `resolveIncidentRecord(incident, now, "Rollback do deploy 42")`:
  - it sets `summary`, and without the argument `summary` stays `null` (data-model.md Incident.summary);
  - resolving an already resolved incident throws `IncidentAlreadyResolvedError` and leaves the input untouched.
- [X] T029 [P] [US2] In src/store/testing/store-contract.ts, type the suite against `OpsStore` and add every case from contracts/ops-store.md "Suíte de contrato: casos novos":
  - `listIncidents("open")`, `("resolved")` and no status;
  - `resolveIncident(id, summary)` stores the summary; without it, `summary` is `null`;
  - a second resolve keeps the original `resolvedAt` and `summary`;
  - `getRunbook` for `checkout-api`, `payments` and `auth` equals `SEED.runbooks`;
  - `getRunbook("search")` → `RunbookNotFoundError` with exactly `Serviço 'search' não tem runbook. Serviços com runbook: auth, checkout-api, payments`;
  - `getRunbook("checkout")` → `ServiceNotFoundError` with the service list;
  - `reset()` twice, with incidents in between → 5/6/0/3.
- [X] T030 [P] [US2] In src/agents/tools.test.ts (contracts/tools.md):
  - `createTools` exposes 6 names;
  - `list_incidents`: the default returns only open; `resolved`; `all` in id order; empty base → `{ incidents: [] }`; `status: "bogus"` rejected;
  - `consultar_runbook`: `payments` → `{ runbook: { service, content } }`; `search` → `{ error: { code: "RUNBOOK_NOT_FOUND" } }`; `checkout` → `SERVICE_NOT_FOUND`;
  - `resolve_incident` with `summary` → `incident.summary` set; `summary: ""` rejected.

### Implementation for User Story 2

- [X] T031 [P] [US2] In src/domain/errors.ts, add `RunbookNotFoundError(service, withRunbook)` (`DomainError`, code `RUNBOOK_NOT_FOUND`), with the message from data-model.md "Erros de domínio" and the list sorted.
- [X] T032 [P] [US2] In src/domain/incidents.ts, add the optional `summary` to `resolveIncidentRecord(incident, now, summary?)`, setting `summary ?? null` (data-model.md Incident.summary). Makes T028 pass.
- [X] T033 [US2] Move src/store/store.ts to src/store/ops-store.ts and rename `Store` → `OpsStore` with the contracts/ops-store.md signatures: `IncidentFilter`, `listIncidents(filter = "all")`, `resolveIncident(id, summary?)`, `getRunbook(service)`. Update the header comment (memory and SQLite). Update every importer: `grep -rn "type Store\b\|{ Store }\|, Store" src` (e.g. src/agents/tools.ts, src/arena.ts, src/bench.test.ts, src/store/memory.ts, src/store/sqlite-ops-store.ts, src/store/testing/store-contract.ts).
- [X] T034 [US2] In src/store/dataset.ts, add the new pure functions (data-model.md "Dataset"):
  - `selectIncidents(data, filter = "all")`;
  - `selectRunbook(data, service)`: `ServiceNotFoundError` via `assertServiceExists`, else `RunbookNotFoundError` with the sorted services that have a runbook; returns a copy;
  - `withResolvedIncident(data, id, now, summary?)`.

  Depends on T031, T032.
- [X] T035 [US2] In src/store/memory.ts, wire `listIncidents(filter)`, `resolveIncident(id, summary)` and `getRunbook(service)` to the T034 functions. The memory store passes T029.
- [X] T036 [US2] In src/store/sqlite-ops-store.ts, implement the extended contract with the same messages as memory. The SQLite store passes T029.
  - `listIncidents(filter = "all")`: one literal prepared statement per case, without and with `WHERE status = ?`, chosen by the filter; no dynamic SQL (research R3, R14). The output is mapped and validated as `Incident[]`;
  - `resolveIncident(id, summary?)` persists `summary`;
  - `getRunbook(service)`: unknown service → `ServiceNotFoundError` with all names; no runbook → `RunbookNotFoundError` with the services that have one.
- [X] T037 [US2] In src/agents/tools.ts (contracts/tools.md), with the descriptions of the two new tools already in the 6-rule form; makes T030 pass:
  - add `list_incidents`: `status` is `z.enum(["open", "resolved", "all"]).default("open").describe(...)` over data-model.md Incident.status, passed as the `IncidentFilter`; output `{ incidents: Incident[] }`;
  - add `consultar_runbook`: `service` as a string 1–64 with `.describe(...)`, per data-model.md Runbook.service; output `{ runbook: Runbook }`;
  - extend `resolve_incident` with optional `summary` (`Summary.describe(...)`, data-model.md Incident.summary);
  - `createTools(store: OpsStore)` returns the 6 tools.
- [X] T038 [US2] Extend the tool-name expectations elsewhere: the loop in src/agents/plan-and-execute.test.ts covers `list_incidents` and `consultar_runbook`, and any other test that counts the tools is updated. Confirm src/agents/prompts.ts needs no tool list (the tools reach the model through binding).

**Checkpoint**: green; both stores pass the full contract. Manual, with an OpenRouter key: quickstart.md §5.

---

## Phase 5: User Story 3 - Ferramentas descritas pelas 6 regras (Priority: P2)

**Goal**: all 6 tools follow the 6 rules, checked by a test, and `list_services` returns the tier (FR-019, FR-020).

**Independent Test**: inspect the tool catalog without a model and check the 6 rules for each tool (spec US3, SC-005).

### Tests for User Story 3 (write first, must FAIL) ⚠️

- [X] T039 [US3] In src/agents/tools.test.ts, add a "6 regras" `describe` covering every tool returned by `createTools` (contracts/tools.md "As 6 regras"):
  - (1) the name matches `^[a-z]+(_[a-z]+)*$`, and the set equals the 6 contract names;
  - (2)–(4) the description has text before "Use quando", contains "Use quando", and contains "Não use" plus at least one other tool's name;
  - (5) every key of the input schema's shape has a non-empty description (unwrap optional/default);
  - (6) every `status`, `severity` and `tier` field is a `ZodEnum` after unwrapping;
  - also replace the old `list_services` expectation with `{ services: [{ name, tier }, …] }` in name order (data-model.md Service.tier).

### Implementation for User Story 3

- [X] T040 [US3] In src/agents/tools.ts, rewrite the descriptions of `list_alerts`, `list_services`, `open_incident` and `resolve_incident` to the contracts/tools.md form: what it does, "Use quando …", "Não use para … (use …)". Keep the names.
  - every input field is described (`list_alerts.status`, `resolve_incident.id`, `resolve_incident.summary`);
  - `list_services` outputs `{ services: Service[] }`, with name and tier (data-model.md Service.tier).

  Makes T039 pass together with T041.
- [X] T041 [P] [US3] In src/domain/schemas.ts, revise the `.describe()` texts of `OpenIncidentInput` (data-model.md OpenIncidentInput): `title`; `service`, which must point to `list_services`; and `severity`, keeping the sevN mapping. Validation rules are unchanged.
- [X] T042 [US3] `grep -rn '"services"' src --include='*.test.ts'` and update any remaining fixture or assertion that expects `list_services` to return `string[]`.

**Checkpoint**: green; 36/36 rule checks pass (SC-005).

---

## Phase 6: User Story 4 - Testes e bench reproduzíveis sem tocar a base real (Priority: P3)

**Goal**: the tool tests run on SQLite `:memory:`, the strategy tests and the bench stay on the memory store, and nothing touches `data/` (FR-023, FR-027, FR-028).

**Independent Test**: run `npm test` (and `npm run bench`, which needs an OpenRouter key) and check that nothing in `data/` was created or changed (spec US4, quickstart.md §1, §7).

- [X] T043 [US4] In src/agents/tools.test.ts, switch the setup to SQLite: `beforeEach` builds `createTools(new SqliteOpsStore(":memory:", { now: NOW }))`, so every test gets a fresh seed, and `afterEach` closes it (FR-027). Every tool test passes on SQLite.
- [X] T044 [P] [US4] Confirm src/bench.ts and src/bench.test.ts still use `createMemoryStore()` per execution and `SEED` from src/store/seed-data.ts. Change types only if needed; no behavior change (FR-023).
- [X] T045 [US4] Run the quickstart.md §1 check: list `data/` before and after `npm test`; the listing must not change. Also run the two FR-005 greps from quickstart.md §1, which must return nothing.

**Checkpoint**: green; `data/` untouched by the suite.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: documentation, leftover references and the final validation.

- [X] T046 [P] Update CLAUDE.md (FR-025):
  - Stack: SQLite via `node:sqlite` (`DatabaseSync`); no Sequelize/mysql2;
  - commands table: `npm run dev -- [--store sqlite|memory]` (default `data/opspilot.db` via `OPSPILOT_DB`, seeded on first open); arena `--store sqlite|memory` (default sqlite); `npm run seed` without flags (resets `OPSPILOT_DB` to the Mercadinho seed: 5 services, 6 alerts, 3 runbooks); `npm test` without the `OPSPILOT_MYSQL_TESTS` note;
  - Ambiente: `OPSPILOT_DB` instead of `DB_*`; drop the Docker/MySQL lines; the seed lives in `src/store/seed-data.ts`;
  - Convenções: the Model layer is "stores SQLite e memória".
- [X] T047 [P] `grep -rniE 'mysql|sequelize|json store|base json|db\.json|data/seed' src` and fix the remaining comments (e.g. src/domain/incidents.ts "duas implementações do Store", src/store/dataset.ts, src/bench.ts).
- [X] T048 Run the network-free parts of quickstart.md (§1, §2, §3, §6, §8) and record any deviation. §4, §5 and §7 need `OPENROUTER_API_KEY` and are left to the user.
- [X] T049 Final gate: `npm run typecheck` and `npm test` green.
- [ ] T050 Before the commit (only when the user asks for one), remove the "Sync Impact Report" HTML comment from the top of .specify/memory/constitution.md, as the 2.0.0 amendment instructs.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies. It removes MySQL so the contract can change safely.
- **Foundational (Phase 2)**: depends on Setup. It blocks all user stories.
- **US1 (Phase 3)**: depends on Foundational.
- **US2 (Phase 4)**: depends on US1. It extends `SqliteOpsStore` (T036) and the composition
  already points at it.
- **US3 (Phase 5)**: depends on US2. The 6-rule test covers the 6 tools.
- **US4 (Phase 6)**: depends on US1 (SQLite exists). Best after US2 and US3, so the tool tests
  switch once and cover every tool.
- **Polish (Phase 7)**: depends on all stories.

### User Story Dependencies

```text
Setup → Foundational → US1 (P1, MVP) → US2 (P1) → US3 (P2) → US4 (P3) → Polish
```

The stories are cumulative, not independent: each one extends the same contract and the same
`tools.ts`. Each checkpoint leaves the project green and usable.

### Within Each User Story

- Tests first; confirm they fail.
- Domain → dataset/contract → stores → tools → composition.
- Same-file tasks run in order: T014 → T015 → T019 → T020 → T021 on
  `sqlite-ops-store(.test).ts`, and T030 → T039 → T043 on `tools.test.ts`.

### Parallel Opportunities

- Phase 1: T004 ∥ T005, after T002–T003.
- Phase 2: T006 ∥ T007 ∥ T008.
- US1:
  - tests T013 ∥ T014 ∥ T016;
  - T017 ∥ T018 ∥ T026 ∥ T027.
- US2:
  - tests T028 ∥ T029 ∥ T030;
  - T031 ∥ T032.
- US3: T041 ∥ T040.
- US4: T044 ∥ T043.
- Polish: T046 ∥ T047.

---

## Parallel Example: User Story 1

```bash
# Tests first (different files):
Task: "T013 loadStoreEnv tests in src/config/env.test.ts"
Task: "T014 contract + CHECK/FK/hostile-text/SQL-guard tests in src/store/sqlite-ops-store.test.ts"
Task: "T016 --store sqlite|memory and seed-without-flags tests in src/index.test.ts, src/arena.test.ts, src/scripts/seed.test.ts"

# Then the independent pieces:
Task: "T017 loadStoreEnv in src/config/env.ts"
Task: "T018 displayPath in src/store/paths.ts"
Task: "T026 data/ in .gitignore"
Task: "T027 OPSPILOT_DB in .env.example"
```

## Parallel Example: User Story 2

```bash
Task: "T028 resolveIncidentRecord summary tests in src/domain/incidents.test.ts"
Task: "T029 new contract cases in src/store/testing/store-contract.ts"
Task: "T030 list_incidents / consultar_runbook / summary tests in src/agents/tools.test.ts"

Task: "T031 RunbookNotFoundError in src/domain/errors.ts"
Task: "T032 resolveIncidentRecord(…, summary?) in src/domain/incidents.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1 (remove MySQL) → Phase 2 (tier, summary, runbooks, seed literal).
2. Phase 3 (US1): SQLite as the default base, persistence, `CHECK`, prepared statements, JSON
   removed.
3. **STOP and VALIDATE**: quickstart.md §2, §3, §6 and §8; restart the server and see the
   incidents survive.

### Incremental Delivery

1. Setup + Foundational → green, with the new entity shapes.
2. US1 → real persistence (MVP).
3. US2 → `list_incidents`, `consultar_runbook`, resolution summary.
4. US3 → the 6 rules on every tool, enforced by test.
5. US4 → tool tests on SQLite `:memory:`; bench and `data/` untouched.
6. Polish → CLAUDE.md, leftover comments, quickstart, final gate.

---

## Notes

- [P] tasks = different files, no dependencies on incomplete tasks.
- Commit only when the user asks; `npm run typecheck` and `npm test` must be green first.
- Never read or edit `.env`; `.env.example` is the reference.
- `git push` only with manual approval.
