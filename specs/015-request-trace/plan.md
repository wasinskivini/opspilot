# Implementation Plan: Registro de pedidos com trace e logs estruturados

**Branch**: `015-request-trace` | **Date**: 2026-12-15 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/015-request-trace/spec.md`

## Summary

Cada `POST /chat` ganha um `requestId` criado pelo servidor, no corpo e no cabeçalho `X-Request-Id`. Ao terminar, com sucesso ou
não, o pedido é guardado em duas tabelas novas da mesma base (`requests` e `trace_events`), numa transação, antes de a resposta
sair. `GET /requests/:id` devolve o registro e o trace na ordem. O grafo avisa o que cada etapa produziu (`onProgress`), para que
um 503, 504 ou 500 também deixe o que já tinha sido feito.

`src/obs/logger.ts` escreve uma linha JSON por acontecimento. Os módulos deixam de montar texto e passam a emitir eventos
tipados, sem campo de texto livre. O servidor os escreve em JSON; a arena e os benches continuam com as linhas de hoje. O
`requestId` chega a cada linha por um contexto assíncrono, inclusive à do aprendizado, que roda depois da resposta.

## Technical Context

**Language/Version**: TypeScript ESM `strict`, Node.js 22 LTS

**Primary Dependencies**: as atuais: Express 5, zod 4, `node:sqlite`, `node:async_hooks`, `node:crypto` (`randomUUID`). Nenhuma nova

**Storage**: SQLite em `OPSPILOT_DB`: tabelas novas `requests` e `trace_events`, por um `SqliteRequestStore` com conexão própria. As
tabelas atuais não mudam, e uma base existente ganha as novas na abertura

**Testing**: `node:test` via tsx: funções puras (trace parcial, metadados de cada evento, texto das linhas), store em `:memory:` e
em arquivo, grafo e servidor com estratégias falsas e com o `ChatOpenAI` real sobre provedor falso. Sem rede

**Target Platform**: servidor Node local (macOS arm64)

**Project Type**: serviço HTTP com agente

**Performance Goals**: registrar custa no máximo 50 ms com 50 eventos (SC-006). Medido: 0,9 ms na mediana e 3,6 ms no pior de 100,
com 4 kB por evento

**Constraints**: fora o `requestId`, respostas iguais às de hoje (FR-021); falha ao gravar ou ao escrever o log nunca muda a
resposta; nenhum texto no log; arena, benches, seed e MCP sem mudança de saída (FR-022)

**Scale/Scope**: 6 módulos novos, mudanças em cerca de 14 arquivos de produção, 2 tabelas, 1 rota

Sem NEEDS CLARIFICATION.

## Constitution Check

| Princípio | Antes da pesquisa | Depois do desenho |
|---|---|---|
| I. Agent-First | ✅ observabilidade é suporte ao grafo | ✅ o grafo só avisa o que produziu; nenhum nó novo, porque registrar precisa acontecer também quando o grafo falha |
| II. Camadas | ✅ | ✅ o store recebe eventos genéricos (`node`, `type`, `payload`) e não conhece o agente; SQL só em `src/store/`; `src/obs/` é folha: não importa nenhuma camada, e todas podem usá-lo |
| III. Validação na fronteira | ✅ | ✅ `RequestResponse` com zod na saída do `GET`; linhas da base conferidas na leitura; um id qualquer só vira 404 |
| IV. Erros de domínio | ✅ | ✅ `RequestNotFoundError` em `src/domain/errors.ts`, traduzido em 404 só na borda |
| V. Test-First | ✅ | ✅ cada parte nasce com teste, sem LLM real e com base `:memory:` ou temporária |
| VI. Funções puras | ✅ | ✅ montagem do trace parcial, metadados e formatos são puros; relógio, id, escrita e store são injetados |
| VII. Sem secrets | ✅ | ✅ nenhum passo lê o `.env`; o log não traz textos. O registro guarda a mensagem e os payloads, como a conversa já faz na mesma base |

**Resultado**: aprovado nas duas avaliações, sem exceções.

## Project Structure

### Documentation (this feature)

```text
specs/015-request-trace/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── http.md            # requestId no /chat, GET /requests/:id, garantias
│   ├── request-store.md   # contrato do store
│   └── logging.md         # formato da linha, acontecimentos, campos e linhas de texto dos comandos
├── checklists/requirements.md
└── tasks.md               # /speckit-tasks
```

### Source Code (repository root)

```text
src/
├── obs/                              # NOVO, folha
│   ├── events.ts                     # LogEvent: os acontecimentos e os seus campos; traceMetadata
│   ├── logger.ts                     # Log, createLogger (JSON), textLog (linhas de hoje)
│   ├── request-context.ts            # o requestId do pedido em curso (AsyncLocalStorage)
│   └── *.test.ts
├── store/
│   ├── request-store.ts              # NOVO: contrato RequestStore e schemas
│   ├── sqlite-request-store.ts       # NOVO: requests e trace_events
│   └── sqlite-request-store.test.ts  # NOVO
├── domain/errors.ts                  # RequestNotFoundError
├── graph/
│   ├── production-graph.ts           # onProgress e log no GraphContext; métricas extraídas em função
│   ├── router.ts                     # emite LogEvent em vez de texto
│   └── trace.ts                      # attributeNodes aceita trace parcial
├── agents/{learning,memory,summary,model-resilience}.ts   # emitem LogEvent em vez de texto
├── http/
│   ├── request-record.ts             # NOVO: pura, do andamento e do desfecho ao registro
│   ├── schemas.ts                    # requestId em ChatResponse e ErrorBody; REQUEST_NOT_FOUND; RequestResponse
│   ├── errors.ts                     # 404 do registro e de URL malformada
│   └── server.ts                     # id, registro em todo desfecho, GET /requests/:id, linhas do pedido
├── {learning,summary,route}-bench.ts # recebem as linhas por textLog, com a mesma saída
└── index.ts                          # logger JSON, SqliteRequestStore, encerramento
CLAUDE.md
```

**Não mudam**: `src/agents/{strategy,react,plan-and-execute,reflection,trace,prompts,context-meter,tools,memory-tools}.ts`,
`src/graph/routes.ts`, `src/context/*`, `src/memory/*`, `src/mcp/*`, `src/arena.ts`, `src/bench.ts`,
`src/store/{ops-store,memory,sqlite-ops-store,conversation-store,sqlite-conversation-store,sqlite-db}.ts`, `src/scripts/*`.

**Structure Decision**: o registro é montado na camada HTTP, a única que conhece todo desfecho (prazo, desconexão, erro
interno). O grafo conta o que fez e não sabe que isso é guardado. `src/obs/` fica fora das camadas, sem importar nada delas,
porque agente, grafo e HTTP escrevem no log.

## Complexity Tracking

Sem violações a justificar.
