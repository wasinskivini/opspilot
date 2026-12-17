# Quickstart: validar o grafo unificado

Contratos: [production-graph.md](./contracts/production-graph.md), [router.md](./contracts/router.md),
[http-chat.md](./contracts/http-chat.md) e [route-bench.md](./contracts/route-bench.md).

## Pré-requisitos

- `npm install`, `curl` e `jq`.
- `OPENROUTER_API_KEY` no `.env` para os passos 2 a 4. **Eles gastam cota**: os passos 2 e 3, de 5 a 8 chamadas; o passo 4, 10.

## 1. Gates (sem custo)

```bash
npm run typecheck && npm test
```

**Esperado**: verde, sem rede. Cobre o roteador, o grafo, o override, as falhas e a medição.

## 2. O roteador escolhe

```bash
PORT=3113 OPSPILOT_DB=/tmp/opspilot-grafo.db npm run dev
```

Em outro terminal:

```bash
curl -s 127.0.0.1:3113/chat -H 'content-type: application/json' \
  -d '{"message":"quais alertas estão disparando?"}' \
  | jq '{strategy, route: (.trace[] | select(.type == "route")), nodes: [.trace[].node], llmCalls: .metrics.llmCalls}'
```

**Esperado**: `route.source` `router`, um motivo em uma frase, `strategy` igual a `route.route`, `nodes` começando por
`roteador` e terminando em `resposta`, e `llmCalls` com 1 a mais que o da estratégia.

## 3. Override

Repita com `"strategy":"plan-and-execute"` no corpo. **Esperado**: `route.source` `client`, `strategy` `plan-and-execute`, e
nenhuma chamada do roteador em `llmCalls`. Com `"strategy":"reflect:react"`: 422, com `validStrategies` listando as três rotas.

## 4. Precisão do roteador

```bash
npm run route-bench
```

**Esperado**: pelo menos 8 de 10 rotas certas e código 0.

No fim, apague a base: `rm /tmp/opspilot-grafo.db`.
