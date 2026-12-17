# Data Model: Resiliência do modelo

Nenhuma tabela nova nem mudança de base. Decisões em [research.md](./research.md).

## `OpenRouterConfig` (`src/config/env.ts`)

| Campo | Tipo | Regra |
|---|---|---|
| `apiKey` | string | como hoje |
| `model` | string | como hoje (`OPENROUTER_MODEL`, padrão `openai/gpt-4o-mini`) |
| `fallback` | string \| undefined | **novo**. `OPENROUTER_MODEL_FALLBACK`: vazio ou ausente = `undefined`; senão, o formato `provedor/modelo` de `model` e diferente de `model` |

Valor inválido: `ConfigError` nomeando `OPENROUTER_MODEL_FALLBACK`, e o comando que carrega o ambiente sai com código 2.

## Constantes (`src/agents/model-resilience.ts`)

| Nome | Valor | Uso |
|---|---|---|
| `MODEL_ATTEMPTS` | 2 | tentativas em cada modelo, por chamada (FR-003, FR-004) |
| `RETRY_WAIT_MS` | 500 | espera entre duas tentativas no mesmo modelo (FR-003: no máximo 1 s) |
| `ATTEMPT_TIMEOUT_MS` | 60 000 | prazo de cada tentativa, o de hoje (R2) |

## `AttemptOutcome` (resultado de uma tentativa, `classifyAttempt`, pura)

| Valor | Quando | Próximo passo |
|---|---|---|
| `ok` | 2xx | devolve a resposta |
| `retry` | 408, 429, 5xx, erro de rede | nova tentativa no mesmo modelo, se ainda houver; senão, o modelo seguinte |
| `switch` | prazo da tentativa, os demais status | o modelo seguinte, sem nova tentativa |

O abort do `signal` da chamada não é um resultado: relança o motivo. `failure` acompanha `retry` e `switch`: `HTTP <status>`,
`TIMEOUT` ou o `failureType` do erro de rede.

## `ModelSession` (estado de um pedido)

| Campo | Tipo | Regra |
|---|---|---|
| `primary` | string | id do principal |
| `reserve` | string \| undefined | id da reserva, se configurada |
| `stage` | string | etapa atual, marcada por cada nó do grafo (`contexto`, `roteador`, a rota); começa em `contexto`. Fora de um pedido (aprendizado, arena, benches), `chamada avulsa` |
| `active` | `"primary"` \| `"reserve"` \| `"none"` | começa em `primary`; vai para `reserve` na primeira troca; `none` quando esgota |
| `switched` | `FallbackRecord` \| null | a troca do pedido, no máximo uma |
| `lastModel` | string \| null | último modelo que respondeu |
| `tried` | string[] | modelos que receberam ao menos uma tentativa, na ordem |

Transições (uma chamada por vez, na ordem do pedido):

```text
primary --(2 tentativas sem 2xx, ou switch)--> reserve   (grava switched; se não houver reserva, vai para none)
reserve --(2 tentativas sem 2xx, ou switch)--> none
none: toda chamada falha na hora, sem ir à rede
```

`exhausted` = `active === "none"`. `modelUsed` = `lastModel ?? primary`.

## `FallbackRecord` e o evento `fallback` (`src/graph/trace.ts`)

| Campo | Tipo | Regra |
|---|---|---|
| `type` | `"fallback"` | literal |
| `node` | string | a etapa em que a troca aconteceu (`ModelSession.stage`) |
| `from` | string | id do principal |
| `to` | string | id da reserva |
| `failure` | string | tipo da última falha do principal (`HTTP 503`, `TIMEOUT`, …); 1 a 100 caracteres |
| `attempts` | 1 \| 2 | tentativas feitas no principal |

Sem texto do modelo ou da conversa. Só existe no trace do `/chat` (`ChatTraceEvent`); `TraceEvent` e `RunResult` não o
conhecem. Posição: primeiro evento da seção de `node` (research R5). No máximo um por pedido. Sem reserva configurada, não há
troca, nem evento: o pedido esgota.

## `ChatMetrics.modelUsed` (`src/http/schemas.ts`)

| Campo | Tipo | Regra |
|---|---|---|
| `modelUsed` | string | id do modelo que produziu a resposta final, `provedor/modelo`; em toda resposta 200 |

## `ModelUnavailableError` (`src/domain/errors.ts`)

| Campo | Tipo | Regra |
|---|---|---|
| `code` | `"MODEL_UNAVAILABLE"` | |
| `models` | string[] | `ModelSession.tried`, com ao menos 1 |
| `toolsExecuted` | string[] | nomes das ferramentas dos eventos `observation` da estratégia, na ordem, com repetições; pode ser vazia |

Mensagem: `Nenhum modelo respondeu (<modelos>). Tente de novo em instantes.` Sem textos da conversa.

## `ErrorBody` com `MODEL_UNAVAILABLE` (`src/http/schemas.ts`)

```json
{
  "error": {
    "code": "MODEL_UNAVAILABLE",
    "message": "Nenhum modelo respondeu (openai/gpt-4o-mini, anthropic/claude-haiku). Tente de novo em instantes.",
    "models": ["openai/gpt-4o-mini", "anthropic/claude-haiku"],
    "toolsExecuted": ["list_alerts", "open_incident"]
  }
}
```

Status 503. `models` com 1 a 2 itens; `toolsExecuted` com 0 ou mais.

## `ModelSessions` (injetado no `GraphContext`)

```ts
interface ModelSessions {
  /** Abre a sessão do pedido em volta de `run`; o `fetch` resiliente a lê enquanto `run` não termina. */
  run<T>(run: (session: ModelSession) => Promise<T>): Promise<T>;
}
```

O servidor recebe o objeto que a fábrica criou junto com o modelo; os testes injetam uma sessão falsa.
