# Contract: `requestId` no `/chat` e `GET /requests/:id`

> **Mudado na 016**: a mensagem do 404 de rota inexistente cita também [`GET /stats`](../../016-request-stats/contracts/http.md).
>
> **Mudado na 017**: um navegador fora das [origens permitidas](../../017-war-room-web/contracts/cors.md) recebe 403 `ORIGIN_NOT_ALLOWED`, em toda rota. Nas permitidas, a
> resposta ganha os cabeçalhos CORS e `Connection: close`. Sem `Origin`, só entra `Vary: Origin`.
>
> **Mudado na 021**: o corpo do `GET /requests/:id` ganha `client`, o nome do cliente A2A que fez a tarefa, ou `null` num pedido do
> `/chat` ([021/http.md](../../021-a2a-server/contracts/http.md)). As tarefas do A2A também ficam registradas aqui.

Altera [014/http-chat.md](../../014-model-fallback/contracts/http-chat.md). O que não aparece aqui continua valendo.

## `POST /chat`

Toda resposta, de sucesso ou de erro, traz `X-Request-Id: <uuid>` e o mesmo valor em `requestId`, no nível de cima do corpo:

```json
{ "requestId": "0b9c…", "conversationId": "…", "answer": "…", "trace": [], "metrics": {} }
```

```json
{ "requestId": "0b9c…", "error": { "code": "TIMEOUT", "message": "…", "timeoutSeconds": 180 } }
```

- Vale para 200, 400 (inclusive JSON malformado), 404 de conversa, 413, 422, 500, 503 e 504.
- Um `X-Request-Id` enviado pelo cliente é ignorado.
- Nas outras rotas, nem o cabeçalho nem o campo: `requestId` é opcional em `ErrorBody`.

## `GET /requests/:id`

200, para todo pedido cuja execução começou:

```json
{
  "requestId": "0b9c…",
  "startedAt": "2026-12-15T18:40:02.113Z",
  "durationMs": 2410.5,
  "outcome": "completed",
  "status": 200,
  "errorCode": null,
  "conversationId": "…",
  "userId": null,
  "message": "quais alertas estão disparando?",
  "strategy": "react",
  "stoppedBy": "answer",
  "metrics": { "llmCalls": 3, "latencyMs": 2391.2, "modelUsed": "openai/gpt-4o-mini" },
  "trace": [
    { "node": "roteador", "type": "route", "route": "react", "reason": "…", "source": "router" },
    { "node": "react", "type": "action", "tool": "list_alerts", "args": { "status": "firing" } },
    { "node": "react", "type": "observation", "tool": "list_alerts", "result": { "alerts": [] } },
    { "node": "resposta", "type": "answer", "text": "…" }
  ]
}
```

- `metrics` e `trace` têm os mesmos campos e valores da resposta do `/chat`. O exemplo de `metrics` está resumido.
- Sem valor: `null`, nunca zero. `metrics` é `null` quando a estratégia não devolveu resultado.
- `outcome`: `completed`, `failed` (com `errorCode`) ou `client_closed` (com `status: null`).

404, para id inexistente, de pedido recusado ou malformado, sem distinção:

```json
{ "error": { "code": "REQUEST_NOT_FOUND", "message": "Pedido não encontrado." } }
```

Sem autenticação, como o `/chat`. Só leitura, sem chamada ao modelo. A mensagem do 404 de rota inexistente passa a citar as duas
rotas.

## Garantias

1. O registro está na base quando a resposta chega ao cliente, e sobrevive a reinícios.
2. Falha ao gravar: mesmo status e mesmo corpo; `GET` dá 404.
3. Registro e eventos são gravados juntos, ou nada é gravado.
4. Registrar uma falha não grava nada na conversa, e não dispara o aprendizado.
5. Fora `requestId`, as respostas são as de hoje. Uma resposta de falha pode demorar até 250 ms a mais.
