# Quickstart: validar a resiliência do modelo

Contratos: [http-chat.md](./contracts/http-chat.md), [model-resilience.md](./contracts/model-resilience.md) e
[configuration.md](./contracts/configuration.md).

## Pré-requisitos

- Dependências instaladas (`npm install`), `curl` e `jq`.
- Os passos 1 e 2 não usam a rede nem o `.env`. O passo 3 usa o modelo real e **gasta cota**.

## 1. Gates (sem custo)

```bash
npm run typecheck
npm test
```

Esperado: verdes. Os testes cobrem `classifyAttempt`, o `fetch` resiliente, o grafo e o servidor com um `fetch` falso.

## 2. Servidor com provedor falso (sem custo)

Suba `src/index.ts` sem o `.env` (`env -i`), com uma chave falsa, uma base temporária, uma porta livre e um preload que troca o
`fetch` só para `openrouter.ai`, como na T025 da 013. O preload responde pelo campo `model` do corpo:

| Situação no preload | Pedido | Esperado |
|---|---|---|
| tudo responde | sem `strategy` | 200, sem evento `fallback`, `metrics.modelUsed` = principal |
| principal sempre 503, reserva responde | sem `strategy` | 200; um `fallback` com `node: "roteador"`, `attempts: 2`, `failure: "HTTP 503"`; `modelUsed` = reserva; o stderr com uma linha de troca; o preload vê 2 pedidos ao principal no pedido inteiro |
| principal 503 uma vez | sem `strategy` | 200 pelo principal, sem `fallback` |
| principal 404 | com `strategy: "react"` | 200; `fallback` com `attempts: 1` e `failure: "HTTP 404"` |
| os dois 503 | sem `strategy` | 503 `MODEL_UNAVAILABLE` em até 5 s, `toolsExecuted: []`, conversa sem mensagens novas |
| os dois 503 depois de uma ferramenta | com `strategy: "react"`, o preload respondendo a 1ª chamada com `list_alerts` e falhando a partir da 2ª | 503 com `toolsExecuted: ["list_alerts"]` |
| sem `OPENROUTER_MODEL_FALLBACK`, principal 503 | sem `strategy` | 503 com `models` só com o principal |
| `OPENROUTER_MODEL_FALLBACK=abc` ou igual ao principal | subida | código 2, mensagem nomeando a variável |

Pare o servidor e apague a base no fim.

## 3. Modelo real (gasta cota: de 2 a 3 chamadas)

Só com confirmação. Com `OPENROUTER_MODEL` apontando para um id que não existe no OpenRouter (404, que vai direto para a
reserva) e `OPENROUTER_MODEL_FALLBACK` com um modelo válido:

```bash
curl -s localhost:3000/chat -X POST -H 'content-type: application/json' \
  -d '{"message":"quais alertas estão disparando?"}' \
  | jq '{answer, modelUsed: .metrics.modelUsed, fallback: [.trace[] | select(.type == "fallback")]}'
```

Esperado: resposta da reserva, `modelUsed` = reserva, um evento `fallback` no `roteador` com `failure: "HTTP 404"` e
`attempts: 1`. Volte o `OPENROUTER_MODEL` ao valor de antes.
