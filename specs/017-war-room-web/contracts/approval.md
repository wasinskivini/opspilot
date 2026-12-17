# Contract: aprovação de uma ação (202)

**Situação**: definido na 017 e cumprido pela tela e pela API falsa (`web/src/testing/fake-api.ts`). O servidor passa a cumpri-lo na
feature de aprovação; até lá, `POST /chat` nunca responde 202, e `/approvals` dá 404 `NOT_FOUND`.

## `POST /chat` → 202

Quando o copiloto quer executar uma ação que muda a operação. Nada foi executado dessa ação.

```json
{
  "requestId": "0b9c…",
  "conversationId": null,
  "pending": {
    "approvalId": "7f1e…",
    "action": "open_incident",
    "args": { "title": "Checkout lento", "service": "checkout-api", "severity": "critical" },
    "createdAt": "2026-12-16T14:03:22.113Z"
  }
}
```

| Campo | Regra |
|---|---|
| `requestId` | como em toda resposta do `/chat`, também em `X-Request-Id` |
| `conversationId` | `null` se a conversa começa neste pedido e ainda não foi gravada |
| `pending.approvalId` | opaco para o cliente |
| `pending.action` | nome da ferramenta; hoje, `open_incident` ou `resolve_incident` |
| `pending.args` | os argumentos exatos com que ela será executada |
| `pending.createdAt` | ISO 8601 |

Sem `answer`, `trace` nem `metrics`. Uma ação por 202.

## `POST /approvals/:approvalId`

```json
{ "decision": "approve" }
```

`decision`: `approve` ou `deny`. Corpo estrito, como o do `/chat`.

| Resposta | Significado |
|---|---|
| 200 | mesmo corpo do `/chat`: a ação foi executada, ou negada, e o copiloto respondeu |
| 202 | a decisão valeu, e a continuação pede outra aprovação |
| 400 `INVALID_BODY` | corpo fora do contrato; a decisão não valeu |
| 404 `APPROVAL_NOT_FOUND` | a aprovação não existe ou não está mais disponível |
| 409 `APPROVAL_ALREADY_DECIDED` | já decidida; `error.decision` diz qual foi |
| 500, 503, 504 | como no `/chat`; a decisão foi recebida, e a ação pode ter sido executada |

O `requestId` da resposta é novo.

`APPROVAL_NOT_FOUND` e `APPROVAL_ALREADY_DECIDED` só entram no `ErrorBody` do servidor na feature de aprovação. Até lá, a tela os mantém numa lista à
parte, e o teste de contrato confere que o servidor ainda não os tem.

## Garantias

1. A ação só é executada depois de um `approve`, uma única vez, com os `args` mostrados.
2. Sem decisão, ou com `deny`, a ação não é executada.
3. Duas decisões simultâneas: só uma vale; a outra recebe 409.
4. O cliente não repete uma decisão sem resposta.
