# Implementation Plan: Persistência real de operações (SQLite)

**Branch**: `004-sqlite-ops-store` | **Date**: 2026-12-02 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/004-sqlite-ops-store/spec.md`

## Summary

A base padrão passa a ser um arquivo SQLite, aberto pelo `node:sqlite` embutido no Node:

- **Store**: `SqliteOpsStore` (`src/store/sqlite-ops-store.ts`) implementa o contrato de store,
  renomeado de `Store` para `OpsStore`. O construtor recebe o `DatabaseSync`:
  - cria as 4 tabelas `STRICT` (`services`, `alerts`, `incidents`, `runbooks`), com `CHECK` em
    todo domínio fechado e chaves estrangeiras;
  - confere a estrutura;
  - aplica o seed se a base estiver vazia.
- **SQL**: toda instrução é um `prepare` de texto literal, com valores só por parâmetro.
- **Local da base**: vem de `OPSPILOT_DB` (padrão `./data/opspilot.db`, ou `:memory:`).
- **Seed**: o cenário Mercadinho sai de `data/` (que vai inteira para o `.gitignore`) e vira um
  literal TypeScript validado com zod, com `tier` por serviço e runbooks de `checkout-api`,
  `payments` e `auth`. `reset()` volta a base ao seed e é idempotente.
- **Domínio**: `Service.tier`, `Incident.summary` (resumo opcional da resolução), `Runbook` e
  `RunbookNotFoundError`. O store em memória ganha os mesmos recursos, e os dois passam na mesma
  suíte de contrato.
- **Ferramentas**: `list_incidents` (padrão `open`) e `consultar_runbook`. As 6 ferramentas são
  reescritas pelas 6 regras, verificadas por teste. `resolve_incident` aceita `summary` e
  `list_services` devolve o `tier`.
- **Composição**: servidor e arena com `--store sqlite|memory` (padrão `sqlite`). A arena
  restaura o snapshot inicial antes de cada estratégia. O seed não aceita flags. O bench segue na
  memória.
- **Remoções** (Clarification Q1):
  - bases JSON e MySQL, Sequelize e mysql2;
  - `docker-compose.yml` e `DB_*`.

## Technical Context

**Language/Version**: TypeScript 7.0 (ESM, `strict: true`) sobre Node.js 22 LTS (22.23.4, SQLite
3.53.4 embutido)

**Primary Dependencies**: `node:sqlite` (`DatabaseSync`, embutido no Node), `zod` 4.6.7,
`@langchain/core` 1.5.1, `@langchain/langgraph` 1.7.5, `@langchain/openai` 1.8.5, `express`
5.3.0. **Nenhuma nova**. **Saem** `sequelize` 6.37 e `mysql2` 3.24

**Storage**:
- SQLite em arquivo (`OPSPILOT_DB`, padrão `./data/opspilot.db`), que persiste entre execuções;
- `:memory:` para testes;
- store em memória (seed) para o bench e `--store memory`

**Testing**: `node:test` via tsx, em `src/**/*.test.ts`:
- suíte de contrato compartilhada (memória + SQLite `:memory:`);
- testes próprios do SQLite (CHECK, FK, texto hostil, erros de abertura, persistência em arquivo
  temporário);
- ferramentas sobre SQLite `:memory:`;
- sem rede

**Target Platform**: macOS/Linux com Node 22, local (servidor em `127.0.0.1:3000`, arena e bench
na CLI)

**Project Type**: web service + CLI + biblioteca interna de agentes (projeto único)

**Performance Goals**:
- cada operação do store em menos de 10 ms na base do seed (dezenas de linhas);
- `npm test` continua abaixo de 5 s

**Constraints**:
- SQL só por `prepare` com texto literal, valores por parâmetro;
- sem ORM nem dependência nova;
- `ExperimentalWarning` do SQLite aceito no `stderr`;
- testes e bench não tocam `data/`;
- o comportamento observável do store em memória não muda, exceto pelos campos e operações novos;
- mesmas mensagens de erro nas duas implementações

**Scale/Scope**:
- novos: `src/store/sqlite-ops-store.ts` e o teste, `src/store/paths.ts`;
- reescritos: `src/store/seed-data.ts` (literal) e `src/agents/tools.ts` (6 ferramentas);
- ajustes:
  - `domain/schemas.ts`, `domain/errors.ts`, `domain/incidents.ts`;
  - `store/store.ts`, `store/dataset.ts`, `store/memory.ts`, `store/testing/store-contract.ts`;
  - `config/env.ts`, `index.ts`, `arena.ts`, `scripts/seed.ts` e os testes de cada um;
- removidos: 6 arquivos de código e teste, `data/seed.json`, `docker-compose.yml`, 2
  dependências;
- uso local, um processo gravando por vez

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

Constituição **2.0.0** (SQLite via `node:sqlite`).

| Princípio | Como o plano cumpre | Status |
|---|---|---|
| I. Agent-First Architecture | As capacidades novas (consultar incidentes e runbooks) nascem como ferramentas do grafo. O SQLite é só a base por trás do `OpsStore` | ✅ |
| II. Camadas Explícitas | `index.ts`/`arena.ts`/`scripts/seed.ts` (Controller, composição) → `agents/tools.ts` (Agent) → `OpsStore` → `SqliteOpsStore`/memória (Model). SQL só em `store/sqlite-ops-store.ts`. `tools.ts` depende da interface, não da classe. `store/` não importa `agents/` nem `http/` | ✅ |
| III. Validação na Fronteira | `OPSPILOT_DB` com zod (`loadStoreEnv`); `--store` com `z.enum`; entradas das ferramentas com zod (inclusive `summary`); saídas das ferramentas com zod; seed com `Seed.parse` na carga; linhas da base mapeadas e validadas pelos schemas de domínio | ✅ |
| IV. Erros de Domínio como Classes | `RunbookNotFoundError` é `DomainError` (código `RUNBOOK_NOT_FOUND`), devolvido pela ferramenta como resultado. Falhas da base viram `StoreUnavailableError`, traduzido para exit 2 só nas bordas | ✅ |
| V. Test-First | Testes antes do código: contrato ampliado, `sqlite-ops-store.test.ts`, `tools.test.ts` (6 regras), env, flags. A base dos testes é `:memory:` (ou memória); a persistência usa arquivo em `os.tmpdir()`, nunca `OPSPILOT_DB` | ✅ |
| VI. Funções Puras | Regras de domínio (`newIncident`, `resolveIncidentRecord`), seleções do `Dataset` e mapeamento linha↔entidade são puros. `DatabaseSync` e relógio são injetados no construtor | ✅ |
| VII. Sem Secrets | `OPSPILOT_DB` não é segredo. Saem `DB_PASSWORD` e as demais `DB_*`. Mensagens de erro da base mostram só o caminho | ✅ |
| Stack | SQLite via `node:sqlite`, sem ORM nem driver externo, só prepared statements. Saem `sequelize`/`mysql2`. zod, `node:test`, Express inalterados | ✅ |
| Fluxo | Spec com Clarifications Q1–Q3 resolvidas antes do plan | ✅ |

**Re-check pós-design (Phase 1)**: ✅
- O contrato `OpsStore` cresce de forma compatível: `listIncidents(status?)` e
  `resolveIncident(id, summary?)` têm parâmetros opcionais, e os chamadores atuais (bench,
  testes das estratégias) não mudam.
- A única quebra de contrato visível ao modelo é a saída de `list_services`, que passa de
  `string[]` para `{ name, tier }[]` (spec FR-020).
- A regra "SQL literal" está no contrato
  ([contracts/ops-store.md](./contracts/ops-store.md)) e é verificável por busca
  ([quickstart.md §1](./quickstart.md#1-gates-sem-rede-sem-tocar-data)).

## Project Structure

### Documentation (this feature)

```text
specs/004-sqlite-ops-store/
├── plan.md              # este arquivo
├── research.md          # Phase 0: decisões R1–R13
├── data-model.md        # Phase 1: entidades, Dataset, seed, esquema SQLite, erros, OPSPILOT_DB
├── quickstart.md        # Phase 1: roteiro de validação
├── contracts/
│   ├── ops-store.md     # OpsStore, SqliteOpsStore (open, snapshot, restore), casos novos do contrato
│   ├── tools.md         # 6 ferramentas, 6 regras, erros (substitui 001/contracts/tools.md)
│   └── cli.md           # --store sqlite|memory, seed sem flags, OPSPILOT_DB (delta de 001 e 003)
├── checklists/
│   └── requirements.md  # qualidade da spec (16/16)
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
src/
├── domain/
│   ├── schemas.ts              # + ServiceTier, Service.tier, Summary, Incident.summary, Runbook
│   ├── errors.ts               # + RunbookNotFoundError
│   ├── incidents.ts            # newIncident (summary: null); resolveIncidentRecord(…, summary?)
│   └── incidents.test.ts       # + summary
├── store/
│   ├── ops-store.ts            # (era store.ts) Store → OpsStore + IncidentFilter (+ listIncidents(status?), resolveIncident(id, summary?), getRunbook)
│   ├── dataset.ts              # + runbooks; selectIncidents(status?), selectRunbook, withResolvedIncident(…, summary?)
│   ├── seed-data.ts            # REESCRITO: literal do cenário Mercadinho (tier + runbooks), Seed.parse
│   ├── memory.ts               # paridade com o contrato novo
│   ├── memory.test.ts          # (sem mudança: roda a suíte de contrato)
│   ├── sqlite-ops-store.ts     # NOVO: SqliteOpsStore (DDL, verificação, seed, open, snapshot/restore, close)
│   ├── sqlite-ops-store.test.ts# NOVO: contrato em :memory: + CHECK, FK, texto hostil, erros, persistência
│   ├── paths.ts                # NOVO: displayPath (saiu de json.ts)
│   ├── testing/store-contract.ts # + casos novos (tier, filtro, summary, runbooks, reset idempotente)
│   ├── json.ts, json.test.ts   # REMOVIDOS
│   ├── mysql.ts, mysql.test.ts # REMOVIDOS
│   └── models.ts               # REMOVIDO
├── agents/
│   ├── tools.ts                # 6 ferramentas pelas 6 regras; list_incidents, consultar_runbook
│   ├── tools.test.ts           # sobre SQLite :memory:; ferramentas novas; teste das 6 regras
│   └── plan-and-execute.test.ts# lista de ferramentas esperada passa a ter as 6
├── config/
│   ├── env.ts                  # + loadStoreEnv (OPSPILOT_DB); − loadDbEnv/DbConfig
│   └── env.test.ts             # + OPSPILOT_DB; − DB_*
├── scripts/
│   ├── seed.ts                 # sem flags; new SqliteOpsStore(OPSPILOT_DB) + reset; contagens com runbooks
│   └── seed.test.ts            # parseSeedArgs: [] ok, qualquer flag → SeedUsageError
├── arena.ts                    # STORE_KINDS = sqlite|memory; snapshot/restore por estratégia
├── arena.test.ts               # --store sqlite por padrão; json/mysql inválidos
├── index.ts                    # --store sqlite|memory; new SqliteOpsStore(OPSPILOT_DB); close no shutdown
└── index.test.ts               # --store sqlite por padrão; json/mysql inválidos

data/seed.json                  # REMOVIDO (vira src/store/seed-data.ts)
docker-compose.yml              # REMOVIDO
package.json, package-lock.json # − sequelize, − mysql2
.gitignore                      # data/ (substitui data/db.json e data/*.tmp)
.env.example                    # + OPSPILOT_DB (comentada); − DB_*
CLAUDE.md                       # stack, comandos, ambiente
```

**Structure Decision**: projeto único, como nas features 001 a 003. O store SQLite fica em
`src/store/`, ao lado do store em memória, atrás do contrato `OpsStore`.

- **Composição**: só as raízes de composição (`index.ts`, `arena.ts`, `scripts/seed.ts`) conhecem
  a classe concreta.
- **Ferramentas**: continuam num arquivo só (`agents/tools.ts`), porque são finas sobre o
  contrato.
- **Bench**: não muda; continua na memória.
- **Testes das estratégias**: continuam no store em memória (research R13).

## Complexity Tracking

Sem violações da constituição 2.0.0. Nada a justificar.
