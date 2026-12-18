# Contract: `GET /stats`

> **Mudado na 017**: um navegador fora das [origens permitidas](../../017-war-room-web/contracts/cors.md) recebe 403 `ORIGIN_NOT_ALLOWED`, em toda rota. Nas permitidas, a
> resposta ganha os cabeçalhos CORS e `Connection: close`. Sem `Origin`, só entra `Vary: Origin`.
>
> **Mudado na 021**: o corpo ganha `byChannel` (sempre `chat` e `a2a`, nesta ordem) e `byClient` (os clientes A2A da janela), com
> o mesmo resumo dos outros grupos ([021/http.md](../../021-a2a-server/contracts/http.md)). O total passa a contar também as
> tarefas do A2A.

`GET /stats?since=24h`. `since`: inteiro de 1 a 99999 com `m` (minutos), `h` (horas) ou `d` (dias). Padrão: `24h`.

```json
{
  "since": "24h",
  "from": "2026-12-14T19:00:00.000Z",
  "total": 12,
  "errors": 1,
  "promptTokens": 18400,
  "costUsd": 0,
  "durationMs": { "p50": 2410.5, "p95": 9120.2 },
  "unknown": { "promptTokens": 1, "costUsd": 1 },
  "byRoute": [{ "route": "react", "total": 8, "errors": 0, "…": "os mesmos campos" }],
  "byModel": [{ "model": "openrouter/free", "total": 11, "errors": 0, "…": "os mesmos campos" }]
}
```

| Campo | Regra |
|---|---|
| `total` | pedidos com registro que começaram a partir de `from` |
| `errors` | os que terminaram em 500, 503 ou 504 |
| `promptTokens` | soma dos tokens de entrada conhecidos; `null` se nenhum for conhecido |
| `costUsd` | soma dos custos conhecidos, hoje só os gratuitos, que valem 0; `null` se nenhum for conhecido |
| `unknown` | quantos pedidos ficaram fora de cada soma |
| `durationMs` | tempo total do pedido, pela posição mais próxima (nearest rank); `null` se ninguém recebeu resposta |
| `byRoute`, `byModel` | do grupo com mais pedidos para o com menos; empate, pelo nome |

`route` é `null` se o pedido acabou antes do roteador, e `model`, se a estratégia não devolveu resultado.

400 para `since` fora do formato, repetido, ou parâmetro desconhecido:

```json
{ "error": { "code": "INVALID_QUERY", "message": "Parâmetros da consulta inválidos.", "issues": [{ "path": "since", "message": "…" }] } }
```

A mensagem do 404 de rota inexistente passa a citar também `GET /stats`.
