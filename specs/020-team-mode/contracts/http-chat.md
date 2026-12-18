# Contract: `POST /chat` com a rota `team` (delta)

Altera [013/http-chat.md](../../013-unified-graph/contracts/http-chat.md) e os deltas seguintes (014, 015). O que não aparece aqui
continua valendo. O schema do pedido não muda.

## Pedido

| Campo | Antes | Agora |
|---|---|---|
| `strategy` | `react`, `plan-and-execute` ou `reflection` | também `team`. `validStrategies` passa a listar `["react", "plan-and-execute", "reflection", "team"]` |

## Resposta 200 com a rota `team`

```json
{
  "strategy": "team",
  "stoppedBy": "answer",
  "trace": [
    { "node": "roteador", "type": "route", "route": "team", "reason": "pede para investigar e agir", "source": "router" },
    { "node": "team", "type": "handoff", "turn": 1, "to": "analista", "brief": "levante os alertas e o runbook do checkout-api" },
    { "node": "team", "type": "action", "tool": "list_alerts", "args": { "status": "firing" } },
    { "node": "team", "type": "observation", "tool": "list_alerts", "result": { "alerts": [] } },
    { "node": "team", "type": "thought", "text": "Fatos: …" },
    { "node": "team", "type": "handoff", "turn": 2, "to": "planejador", "brief": "planeje a partir dos alertas firing" },
    { "node": "team", "type": "plan", "steps": ["open_incident checkout-api: latência alta desde 10h"] },
    { "node": "team", "type": "handoff", "turn": 3, "to": "executor", "brief": "execute o plano" },
    { "node": "team", "type": "action", "tool": "open_incident", "args": { "service": "checkout-api", "title": "…", "severity": "high" } },
    { "node": "team", "type": "observation", "tool": "open_incident", "result": { "incident": { "id": "INC-001" } } },
    { "node": "team", "type": "handoff", "turn": 4, "to": "fim", "brief": "relate o incidente aberto e o runbook" },
    { "node": "resposta", "type": "answer", "text": "…" }
  ]
}
```

- `handoff` (novo tipo de evento): `turn` (1 a 8), `to` (`analista`, `planejador`, `executor` ou `fim`), `brief` e, só quando
  o supervisor falhou, `failure` com o tipo da falha (`to` é `fim` e `brief` é `""`). Só a rota `team` o produz.
- Ação recusada pela conferência do plano: `observation` com `error: "OUT_OF_PLAN: …"`.
- No teto de 8 passagens: `stoppedBy: "iteration-limit"`; numa falha: `stoppedBy: "error"`. Os dois são 200, com a resposta
  parcial montada do quadro.
- `metrics.llmCalls` conta supervisor, papéis e fechamento, além do roteador.

## Garantias

- Nenhuma outra rota muda: mesmos eventos, mesmas chamadas.
- Sem modelo, o mesmo 503 `MODEL_UNAVAILABLE` de hoje, com as ferramentas já executadas pela equipe.
- `GET /requests/:id` guarda e devolve o `handoff` como os demais eventos; `GET /stats` mostra `team` em `byRoute`.
- O log (stderr) traz, por `handoff`, só `turn`, `to`, `failure` e o tamanho do `brief`, nunca o texto.
