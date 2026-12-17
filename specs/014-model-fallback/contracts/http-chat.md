# Contract: `POST /chat` com modelo de reserva (delta da 013)

> **Mudado na 015**: toda resposta traz `requestId`, no corpo e em `X-Request-Id`, inclusive o 503:
> [delta](../../015-request-trace/contracts/http.md).

Altera [013/http-chat.md](../../013-unified-graph/contracts/http-chat.md). O que não aparece aqui continua valendo. O pedido
não muda.

## Resposta 200

```json
{
  "strategy": "react",
  "trace": [
    { "node": "roteador", "type": "fallback", "from": "openai/gpt-4o-mini", "to": "anthropic/claude-haiku", "failure": "HTTP 503", "attempts": 2 },
    { "node": "roteador", "type": "route", "route": "react", "reason": "…", "source": "router" },
    { "node": "resposta", "type": "answer", "text": "…" }
  ],
  "metrics": { "llmCalls": 2, "modelUsed": "anthropic/claude-haiku" }
}
```

- `metrics.modelUsed` (novo, em toda resposta 200): o modelo que produziu a resposta final.
- `trace`: no máximo um evento `fallback` por pedido, o primeiro da etapa em que a troca aconteceu (`contexto`, `roteador` ou a
  rota). Sem texto do modelo ou da conversa (data-model.md).
- `metrics.llmCalls` continua contando uma chamada por etapa que obteve resposta; as tentativas extras ficam em `attempts`.
  `promptTokens` soma só as respostas recebidas.

## Resposta 503

Quando a etapa que produz a resposta fica sem modelo: o principal e a reserva falharam, ou o principal falhou sem reserva.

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

- Vale também com ferramentas já executadas: `toolsExecuted` as lista, na ordem, só pelos nomes. O efeito delas (um incidente
  aberto) continua valendo.
- Nada é gravado na conversa, e o aprendizado não roda. A conversa continua utilizável no pedido seguinte.
- Substitui o 200 com `stoppedBy: "error"` quando a causa é a falta de modelo. Um erro de ferramenta, com o modelo
  respondendo, continua sendo o 200 parcial de hoje.

## Garantias

1. Com o principal saudável: mesmas chamadas, mesmo corpo enviado e mesmo trace de antes; só `metrics.modelUsed` é novo.
2. No máximo 2 tentativas seguidas sem resposta no principal por pedido, e 2 na reserva; depois da troca, o resto do pedido vai direto para a reserva; o pedido
   seguinte começa pelo principal.
3. A falha de modelo no resumo adia o resumo (011) e no roteador leva à rota padrão (013); só a etapa da resposta gera 503.
4. Prazo total (504), cliente que desconecta, 400, 404, 413, 422 e 500 não mudam. Nenhuma tentativa começa depois do abort.
