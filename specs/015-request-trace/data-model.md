# Data Model: Registro de pedidos com trace e logs estruturados

Decisões em [research.md](./research.md).

## Tabela `requests`

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | TEXT, chave primária | `requestId`, UUID criado pelo servidor |
| `started_at` | TEXT | ISO 8601, UTC |
| `duration_ms` | REAL | ≥ 0; da chegada do pedido à gravação |
| `outcome` | TEXT | `completed`, `failed` ou `client_closed` (`CHECK`) |
| `status` | INTEGER \| NULL | status HTTP; NULL só em `client_closed` |
| `error_code` | TEXT \| NULL | código do erro; presente só em `failed`, e sempre nele |
| `conversation_id` | TEXT \| NULL | NULL se uma conversa nova não chegou a ser criada |
| `user_id` | TEXT \| NULL | o `userId` do pedido; NULL se não informado |
| `message` | TEXT | a mensagem da pessoa, já aparada pela validação |
| `route` | TEXT \| NULL | rota efetiva; NULL se o pedido acabou antes do roteador |
| `stopped_by` | TEXT \| NULL | `answer`, `iteration-limit`, `error`; NULL sem resultado da estratégia |
| `llm_calls`, `latency_ms`, `history_messages` | INTEGER, REAL, INTEGER \| NULL | métricas da resposta |
| `prompt_tokens` | INTEGER \| NULL | NULL também quando o provedor não informa |
| `model_used` | TEXT \| NULL | `metrics.modelUsed` |
| `context_breakdown`, `context_cuts` | TEXT (JSON) \| NULL | `metrics.contextBreakdown` e `metrics.contextCuts` |

- As colunas de métrica, salvo `prompt_tokens`, são todas preenchidas ou todas NULL: preenchidas quando a estratégia devolveu um
  resultado, com ou sem falha depois.
- Índice em `conversation_id`.

## Tabela `trace_events`

| Coluna | Tipo | Regra |
|---|---|---|
| `request_id` | TEXT | referencia `requests.id`, com exclusão em cascata |
| `seq` | INTEGER | a partir de 0, sem buracos; chave primária com `request_id` |
| `node` | TEXT | `contexto`, `roteador`, a rota ou `resposta` |
| `type` | TEXT | tipo do evento; sem `CHECK` (R3) |
| `payload` | TEXT | JSON do evento inteiro, como saiu na resposta (`json_valid`) |

`node` e `type` repetem campos do `payload`, para filtrar em SQL; quem lê usa o `payload`.

## Desfechos

| Como terminou | `outcome` | `status` | `error_code` | Trace |
|---|---|---|---|---|
| resposta, completa ou parcial | `completed` | 200 | NULL | o da resposta |
| nenhum modelo | `failed` | 503 | `MODEL_UNAVAILABLE` | até a falha |
| prazo | `failed` | 504 | `TIMEOUT` | até a interrupção |
| erro interno | `failed` | 500 | `INTERNAL` | o que houver |
| cliente saiu | `client_closed` | NULL | NULL | o que houver |
| 400, 404 de conversa, 413, 422 | sem registro | | | |

Num trace de falha, nenhum evento fica em `resposta`, salvo se o grafo tiver terminado antes dela (R2).

## `ChatProgress` (andamento, em memória)

O que cada nó entrega por `onProgress`. Tudo opcional, porque o pedido pode acabar em qualquer ponto.

| Campo | Quem entrega |
|---|---|
| `conversationId` | `contexto`, depois de carregar a conversa; `resposta`, ao criar uma |
| `summarize` | `contexto` |
| `decision` | `roteador` |
| `outcome`, `metrics` | a rota |
| `fallback` | qualquer etapa, depois de uma troca de modelo |
| `result` | `resposta`: com ele, valem o trace e as métricas da resposta |

Se a troca de modelo e a falha acontecem na mesma etapa, o `fallback` entra mesmo sem a etapa concluir.

## `RequestRecord` (`src/store/request-store.ts`)

Os campos de `requests` em camelCase, com `metrics` agrupado (ou `null`), e `events`, cada um o evento inteiro, com `node` e `type`. O store não conhece
os tipos de evento do agente.

## `LogEvent` (`src/obs/events.ts`)

União fechada por `event`; campos em [contracts/logging.md](./contracts/logging.md). Nenhum campo de texto livre.

## `RequestNotFoundError` (`src/domain/errors.ts`)

`code`: `REQUEST_NOT_FOUND`. Mensagem: `Pedido não encontrado.`, sem repetir o id recebido.

## Constante

| Nome | Valor | Uso |
|---|---|---|
| `SETTLE_MS` | 250 | espera, só em falha, pelo trace parcial (R2) |
