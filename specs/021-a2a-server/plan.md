# Implementation Plan: Ops-pilot como agente A2A

**Branch**: `021-a2a-server` | **Date**: 2026-12-18 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/021-a2a-server/spec.md`

## Summary

O ops-pilot vira um agente remoto do protocolo A2A 1.0, no binding JSON-RPC e no mesmo servidor Express do `/chat`:

- `GET /.well-known/agent-card.json` publica um cartão com uma habilidade de conversa ("Copiloto de plantão").
- `POST /a2a` aceita `SendMessage` e `GetTask`. Cada tarefa é um pedido do `/chat`, que passa pelo grafo de produção (contexto,
  roteador, rotas e resposta). O `Task.id` é o `requestId`, e o `contextId` é o `conversationId`.

Segurança, conforme as respostas da clarificação, todas na opção A:

- O A2A vem desligado e só liga com clientes configurados.
- Cada cliente tem uma chave bearer, conferida antes de ler o corpo.
- A permissão `read` tira as ferramentas de escrita do conjunto entregue a todas as rotas, inclusive à equipe.
- Contextos e tarefas pertencem ao cliente.
- O `messageId` torna o reenvio idempotente.
- Há uma tarefa por vez e um limite por hora para cada cliente.
- Não há `userId`, então não há memória.
- A chave nunca sai da configuração.

Sem SDK: os tipos do protocolo são schemas zod (research R2).

## Technical Context

**Language/Version**: TypeScript ESM `strict`, Node.js 22 LTS

**Primary Dependencies**: as atuais (Express 5, zod 4.6.7, LangGraph e LangChain), mais `node:crypto` (`createHash`,
`timingSafeEqual`). Nenhuma dependência nova

**Storage**: SQLite, com uma tabela nova `request_origins` no `SqliteRequestStore`, gravada na mesma transação do pedido. A
`requests` não muda, então a base existente abre sem ser apagada (research R12)

**Testing**: `node:test` via tsx; `createApp` com `ScriptedModel`, store em memória e SQLite `:memory:`; um cliente A2A
mínimo escrito no teste; varredura da chave no log, nas respostas e na base

**Target Platform**: servidor Node local (macOS arm64), por padrão em 127.0.0.1

**Project Type**: serviço HTTP com agente

**Performance Goals**: as recusas (autenticação, versão, parâmetros e limites) não chamam o modelo e respondem sem esperar o
grafo. Uma tarefa custa o mesmo que o `/chat` equivalente

**Constraints**: o `/chat`, a tela, o MCP, a arena e os benches não mudam (FR-020). `npm test` sem rede. Nenhuma chave, texto
de mensagem ou `messageId` no stderr. A restrição de escrita vem do conjunto de ferramentas, não do prompt

**Scale/Scope**: poucos clientes (dezenas no máximo), cada um limitado a uma tarefa por vez e a 30 por hora no padrão.
Código novo em `src/http/a2a/` (cerca de 6 módulos com teste) e mudanças em `src/config/env.ts`, `src/http/server.ts`,
`src/http/schemas.ts`, `src/store/request-store.ts`, `src/store/sqlite-request-store.ts`, `src/stats/request-stats.ts`,
`src/context/context-builder.ts`, `src/graph/production-graph.ts` (o prefácio), `src/agents/tools.ts`
(`WRITE_TOOL_NAMES`), `src/obs/events.ts`, `src/index.ts` e `.env.example`

Sem NEEDS CLARIFICATION: as três da spec foram respondidas em 2026-12-18, e o resto está em [research.md](./research.md). Dois
pontos ficam para conferir na implementação: a forma exata de `securityRequirements` (R4) e se o `@a2a-js/sdk` publicado
cobre a 1.0 (R2). Nenhum dos dois muda o desenho.

## Constitution Check

| Princípio | Antes da pesquisa | Depois do desenho |
|---|---|---|
| I. Agent-First | ✅ o A2A é um canal para o agente, e não um agente novo | ✅ toda tarefa roda no grafo de produção. Nenhuma lógica de raciocínio fica no Controller |
| II. Camadas | ✅ | ✅ `src/http/a2a/` é Controller e importa `src/agents/` e `src/graph/` como o `/chat`. O SQL fica só em `SqliteRequestStore`. `WRITE_TOOL_NAMES` fica no agent e é lido pelo Controller (sentido permitido). O prefácio entra pelo builder (Service). Nenhuma camada importa a de cima |
| III. Validação na fronteira | ✅ | ✅ envelope JSON-RPC, `SendMessageRequest`, `GetTaskRequest` e o ambiente (`loadA2aEnv`) validados com zod na entrada. `AgentCard`, `Task` e os erros, com zod na saída |
| IV. Erros de domínio | ✅ | ✅ `RequestNotFoundError` e `ConversationNotFoundError` reaproveitados. Classes novas no Controller (`A2aError` com o código JSON-RPC), traduzidas só na borda do `/a2a`. O 401 nasce de `UnauthenticatedError` |
| V. Test-First | ✅ | ✅ 16 casos do contrato, 6 do store, os da configuração e funções puras (`admit`, cartão, `toTask`, conferência da chave) testadas à parte. Nada toca a base de desenvolvimento |
| VI. Funções puras | ✅ | ✅ cartão, mapeamentos, admissão, filtro de ferramentas e prefácio são puros. Relógio, store e modelo são injetados |
| VII. Sem secrets | ✅ chaves só no `.env` | ✅ `.env.example` só com o formato. Chave nunca em log, erro, registro ou cartão (research R14, caso 15). `ConfigError` nunca mostra o valor |

**Resultado**: aprovado nas duas avaliações, sem exceções.

## Project Structure

### Documentation (this feature)

```text
specs/021-a2a-server/
├── spec.md
├── plan.md
├── research.md            # R1–R16
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── a2a.md             # cartão, POST /a2a, SendMessage, GetTask, erros, permissão, log, casos de teste
│   ├── configuration.md   # OPSPILOT_A2A_CLIENTS, _TASKS_PER_HOUR, _URL, .env.example
│   └── http.md            # delta de GET /requests/:id, GET /stats e do RequestStore
├── checklists/requirements.md
└── tasks.md               # /speckit-tasks
```

### Source Code (repository root)

```text
src/
├── http/
│   ├── a2a/                       # novo (Controller)
│   │   ├── protocol.ts            # schemas zod do subconjunto A2A 1.0 e do envelope JSON-RPC; A2aError e códigos
│   │   ├── card.ts                # agentCard(config, version): AgentCard (puro)
│   │   ├── auth.ts                # authenticate(header, clients): A2aClient | null (sha256 + timingSafeEqual)
│   │   ├── admission.ts           # admit/release (puro)
│   │   ├── task.ts                # toTask(response | error | record): Task; message → texto (puros)
│   │   ├── routes.ts              # a2aRoutes(...): cartão, middleware de auth, POST /a2a e despacho dos métodos
│   │   └── *.test.ts
│   ├── server.ts                  # opção `a2a`; execução do /chat extraída para ser compartilhada
│   ├── schemas.ts                 # RequestResponse.client; StatsResponse.byChannel/byClient
│   └── request-record.ts          # client/messageId no registro
├── config/env.ts                  # loadA2aEnv
├── agents/tools.ts                # WRITE_TOOL_NAMES
├── context/context-builder.ts     # BuildInput.preface
├── graph/production-graph.ts      # repassa o prefácio ao builder (ChatInput.preface)
├── store/request-store.ts         # client, messageId, loadFor, findByMessage, ownsContext
├── store/sqlite-request-store.ts  # request_origins
├── stats/request-stats.ts         # byChannel, byClient
├── obs/events.ts                  # a2a.refused, a2a.replayed, a2a.insecure_host; client em request.*
└── index.ts                       # compõe o A2A, a linha de subida e o aviso de host
```

**Structure Decision**: o A2A é um segundo canal de entrada do mesmo servidor, então fica em `src/http/a2a/`, na camada
Controller, ao lado do `/chat`. `src/mcp/` é um processo à parte porque não usa o grafo, e este canal usa. O grafo e as
estratégias não sabem que o A2A existe: recebem um conjunto de ferramentas e um prefácio, como receberiam do `/chat`.

## Complexity Tracking

Nenhuma violação da constituição a justificar.
