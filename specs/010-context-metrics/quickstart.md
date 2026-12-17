# Quickstart: validar a medição de contexto

Contratos: [http-chat.md](./contracts/http-chat.md), [context.md](./contracts/context.md) e
[conversa-longa.md](./contracts/conversa-longa.md).

## Pré-requisitos

- `npm install`, `curl` e `jq`.
- `OPENROUTER_API_KEY` no `.env` para os passos 2 a 4. **Eles gastam cota.**

## 1. Gates

```bash
npm run typecheck && npm test
```

**Esperado**: verde, sem rede.

## 2. Métricas num pedido

```bash
OPSPILOT_DB=/tmp/opspilot-contexto.db npm run dev
```

Em outro terminal:

```bash
curl -s 127.0.0.1:3000/chat -H 'content-type: application/json' \
  -d '{"message":"quais alertas estão disparando?"}' \
  | jq '.error // .metrics'
```

**Esperado**: `promptTokens` maior que 0 e as seis fontes, com `history` e `memories` em 0 e `tools` como a maior.

## 3. De onde vem o contexto

Repita com o `conversationId` da resposta: `history` fica maior que 0. Repita com `"reflect":true`: `llmCalls` e
`promptTokens` sobem. Com `"userId":"vini"` e um fato já guardado próximo da mensagem, `memories` fica maior que 0.

## 4. Conversa longa (SC-003 e SC-005)

```bash
npm run conversa-longa
```

**Esperado**: 8 linhas. `historyMessages` sobe de 2 em 2 até 14, no 8º turno (até a 011, parava em 12). Compare `promptTokens`
com `estimativa` em cada linha: a meta é uma diferença de até 30%.

Com `openrouter/free`, cada chamada pode cair num modelo diferente. Para uma curva comparável, use um modelo fixo em
`OPENROUTER_MODEL`.

## 5. Erros

Pare o servidor e rode `npm run conversa-longa`. **Esperado**: uma mensagem no stderr e código de saída 1.

No fim, apague a base: `rm /tmp/opspilot-contexto.db`.
