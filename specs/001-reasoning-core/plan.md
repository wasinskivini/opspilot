# Implementation Plan: Núcleo de Raciocínio do OpsPilot

**Branch**: `001-reasoning-core` | **Date**: 2026-11-25 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-reasoning-core/spec.md`

## Summary

Contrato comum `ReasoningStrategy` (`name` + `run(input) → { answer, trace, metrics }`), com
trace de 6 tipos de evento e métricas `llmCalls`/`latencyMs`. Duas estratégias:
- **ReAct**: `createReactAgent` do LangGraph, com streaming para preservar o trace ao atingir o
  limite.
- **Plan-and-execute**: grafo próprio planner → executor → replanner, com teto de 8 passos.

As duas usam um modelo único via OpenRouter (temperatura 0) e três ferramentas validadas com zod
sobre um `Store`. O `Store` tem duas implementações com as mesmas regras de domínio: em memória
(padrão) e MySQL/Sequelize (populado por `npm run seed`). A arena CLI compara as estratégias com
`--strategies`, `--max-iterations` e `--store`. Os testes são determinísticos e sem rede, com um
modelo falso roteirizado. Decisões e verificações estão em [research.md](./research.md).

## Technical Context

**Language/Version**: TypeScript 7.0 (ESM, `strict: true`) sobre Node.js 22.23

**Primary Dependencies**: `@langchain/langgraph` 1.7.5, `@langchain/core` 1.5.1,
`@langchain/openai` 1.8.5, `zod` 4.6.7, `sequelize` 6.37.8 + `mysql2` 3.24.6. Nenhuma
dependência nova.

**Storage**: `MemoryStore` (padrão da arena e dos testes) e MySQL 8.4 via Docker Compose (`--store mysql`)

**Testing**: `node:test` via `tsx` (`src/**/*.test.ts`); modelo falso roteirizado para as estratégias

**Target Platform**: Node.js 22 em linha de comando (macOS de desenvolvimento)

**Project Type**: CLI + biblioteca interna (projeto único)

**Performance Goals**: suíte de testes < 5 s sem rede (SC-005). A latência da arena é dominada
pelo provedor do modelo, sem meta própria.

**Constraints**:
- Plan-and-execute com no máximo 8 passos.
- `--max-iterations` padrão 10.
- Temperatura 0.
- Testes sem rede, sem modelo e sem banco.
- Nunca ler o `.env`.
- O daemon do Docker precisa estar ativo só para `--store mysql` e `npm run seed`.

**Scale/Scope**: 5 serviços, 6 alertas, 3 ferramentas, 2 estratégias; uso individual por CLI

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Princípio | Como o plano cumpre | Status |
|---|---|---|
| I. Agent-First | Capacidades operacionais são ferramentas do grafo (`list_alerts`, `open_incident`, `resolve_incident`); Express/HTTP fora desta feature | ✅ |
| II. Camadas Explícitas | `arena.ts`/`scripts/seed.ts` (Controller/CLI) → `agents/*` (Agent) → `agents/tools.ts` + `domain/*` (Service) → `store/*` (Model). O Controller só compõe dependências; nenhum import sobe de camada | ✅ |
| III. Validação na Fronteira | zod em: flags da CLI, env, argumentos das ferramentas, saída estruturada do planner e do replanner, saídas das ferramentas, eventos do trace | ✅ |
| IV. Erros de Domínio como Classes | `DomainError` + subclasses em `domain/errors.ts`. Na fronteira com o LLM viram `{ error: { code, message } }`; na CLI viram mensagem + exit code (R4) | ✅ |
| V. Test-First | Testes antes do código: store em memória, regras de domínio, ferramentas, formatação do trace, ReAct e plan-and-execute com modelo roteirizado | ✅ |
| VI. Funções Puras | `toTrace`, `formatTrace`, regras de domínio, cálculo de limites e montagem de resposta parcial são puros. Store, modelo e relógio são injetados | ✅ |
| VII. Sem Secrets | Env via `--env-file-if-exists`; `DB_*` adicionadas ao `.env.example` com valor vazio; Compose lê o `.env` sem o agente abrir o arquivo | ✅ |
| Stack | Node 22, TS ESM strict, LangChain/LangGraph → OpenRouter (cliente compatível, sem API da OpenAI), zod, MySQL/Sequelize, `node:test` + tsx, sem dotenv | ✅ |
| Fluxo | Spec aprovada antes do plan; código só no `/speckit-implement`; typecheck e testes verdes antes de commit | ✅ |

**Re-check pós-design (Phase 1)**: ✅ sem violações. Ponto de atenção, que não é violação:
`createReactAgent` está deprecated na 1.7.5 (R1), com a migração isolada em `react.ts`.

## Project Structure

### Documentation (this feature)

```text
specs/001-reasoning-core/
├── plan.md              # Este arquivo
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/           # Phase 1
│   ├── reasoning-strategy.md
│   ├── tools.md
│   └── cli.md
├── checklists/
│   └── requirements.md
└── tasks.md             # Phase 2 (/speckit-tasks; não criado aqui)
```

### Source Code (repository root)

```text
src/
├── arena.ts                    # Controller (CLI): flags → estratégias → saída
├── scripts/
│   └── seed.ts                 # Controller (CLI): sync + seed do MySQL
├── config/
│   └── env.ts                  # schemas zod do ambiente (OpenRouter; DB só p/ mysql)
├── domain/                     # Service: regras puras compartilhadas
│   ├── schemas.ts              # Service, Alert, Incident, Severity, status
│   ├── errors.ts               # DomainError e subclasses
│   └── incidents.ts            # regras de abertura/resolução, formato de IDs
├── agents/                     # Agent
│   ├── strategy.ts             # ReasoningStrategy, RunResult, Metrics, contador de LLM
│   ├── trace.ts                # TraceEvent (zod), toTrace, formatTrace
│   ├── model.ts                # fábrica única ChatOpenAI → OpenRouter
│   ├── tools.ts                # list_alerts, open_incident, resolve_incident
│   ├── react.ts                # estratégia ReAct
│   ├── plan-and-execute.ts     # estratégia plan-and-execute
│   └── testing/
│       └── scripted-model.ts   # modelo falso roteirizado (só testes)
└── store/                      # Model
    ├── store.ts                # interface Store
    ├── dataset.ts              # Dataset (zod) + operações puras compartilhadas
    ├── seed-data.ts            # SEED carregado de data/seed.json
    ├── json.ts                 # JsonStore (data/db.json): base padrão da arena
    ├── memory.ts               # MemoryStore (testes)
    ├── models.ts               # modelos Sequelize
    └── mysql.ts                # MysqlStore

data/
├── seed.json                   # seed primário (versionado)
└── db.json                     # base JSON gerada por `npm run seed` (ignorada pelo git)

docker-compose.yml              # MySQL 8.4 local (adiado)
```

Os testes ficam ao lado do código (`*.test.ts`), conforme o script `npm test` já existente:
`store/memory.test.ts`, `domain/incidents.test.ts`, `agents/trace.test.ts`,
`agents/tools.test.ts`, `agents/react.test.ts`, `agents/plan-and-execute.test.ts`, `agents/model.test.ts`,
`config/env.test.ts`, `arena.test.ts`, `scripts/seed.test.ts`, `store/json.test.ts` e
`store/mysql.test.ts` (suíte compartilhada em
`store/testing/store-contract.ts`).

**Structure Decision**: projeto único. As pastas espelham as camadas do Princípio II:
CLI = Controller, `agents/` = Agent, `agents/tools.ts` + `domain/` = Service, `store/` = Model.
`src/index.ts` e `src/bench.ts` ficam fora do escopo desta feature. Novos scripts npm: `seed`.

## Complexity Tracking

| Desvio | Por quê | Alternativa mais simples rejeitada |
|---|---|---|
| Base em arquivo JSON (`data/db.json`) além do MySQL da tabela de stack | Pedido do usuário em 2026-11-26: usar o JSON "por enquanto" enquanto o MySQL não está configurado. Não é um ORM nem uma dependência nova; o MySQL continua implementado e atrás do mesmo contrato `Store` | Esperar o MySQL bloquearia o uso da arena com dados persistentes |
