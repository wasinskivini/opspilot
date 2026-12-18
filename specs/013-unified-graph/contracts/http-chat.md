# Contract: `POST /chat` com roteador (delta da 012)

Altera [012/http-chat.md](../../012-context-budget/contracts/http-chat.md). O que não aparece aqui continua valendo.

> **Mudado na 020**: a rota `team` (modo equipe) e o evento `handoff`:
> [delta](../../020-team-mode/contracts/http-chat.md).

> **Mudado na 014**: `metrics.modelUsed`, o evento `fallback` (troca para o modelo de reserva, diferente de
> `source: "fallback"`, a rota padrão) e o 503 `MODEL_UNAVAILABLE`:
> [delta](../../014-model-fallback/contracts/http-chat.md).

## Pedido

| Campo | Antes | Agora |
|---|---|---|
| `strategy` | opcional, padrão `react`; `react` ou `plan-and-execute` | opcional, **sem padrão**. Ausente: o roteador decide. Presente: `react`, `plan-and-execute` ou `reflection`, e o roteador não é chamado |
| `reflect` | aplica a reflexão sobre a estratégia | igual, sobre a rota efetiva; na rota `reflection`, não muda nada |

Estratégia em branco, `null` ou fora da lista: os mesmos 400 e 422 de hoje. `validStrategies` passa a listar
`["react", "plan-and-execute", "reflection"]`.

## Resposta 200

```json
{
  "strategy": "plan-and-execute",
  "trace": [
    { "node": "contexto", "type": "summarize", "messages": 8, "summary": "…", "promptTokens": 812 },
    { "node": "roteador", "type": "route", "route": "plan-and-execute", "reason": "pede um incidente para cada alerta crítico", "source": "router" },
    { "node": "plan-and-execute", "type": "plan", "steps": ["…"] },
    { "node": "plan-and-execute", "type": "action", "tool": "list_alerts", "args": {} },
    { "node": "resposta", "type": "answer", "text": "…" }
  ]
}
```

- `strategy` (novo): a rota efetiva.
- `trace`: todo evento tem `node`. Exatamente um `route`, depois do `summarize` (quando há) e antes dos eventos da estratégia.
  `source` é `router`, `client` ou `fallback`; com `fallback`, `failure` traz o tipo da falha.
- `metrics.llmCalls` e `metrics.latencyMs` somam o roteador; `promptTokens` e `contextBreakdown` também.

## Garantias

1. Com `strategy` no pedido: nenhuma chamada ao roteador, e o texto e o número de chamadas das estratégias iguais aos de antes.
2. Sem `strategy`: no máximo 1 chamada a mais ao modelo. Uma falha do roteador nunca muda o status: a rota vira `react`.
3. `route.reason` vem do modelo (até 200 caracteres) ou é fixo; `failure` é só um tipo, nunca a mensagem do erro.
4. Erros (400, 404, 413, 422, 504, 500) e o aprendizado depois da resposta não mudam.
