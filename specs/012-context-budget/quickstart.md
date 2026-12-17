# Quickstart: validar o orçamento de contexto

Contratos: [context-builder.md](./contracts/context-builder.md), [configuration.md](./contracts/configuration.md) e
[http-chat.md](./contracts/http-chat.md).

## Pré-requisitos

- `npm install`, `curl` e `jq`.
- `OPENROUTER_API_KEY` no `.env` para os passos 2 e 3. **Eles gastam cota**: cerca de 4 a 6 chamadas ao todo.

## 1. Gates

```bash
npm run typecheck && npm test
```

**Esperado**: verde, sem rede. Cobre a ordem de corte de cada seção, as estratégias e a configuração.

## 2. Ver a janela cortar

```bash
PORT=3112 CONTEXT_BUDGET_HISTORY=20 OPSPILOT_DB=/tmp/opspilot-orcamento.db npm run dev
```

Em outro terminal:

```bash
ID=$(curl -s 127.0.0.1:3112/chat -H 'content-type: application/json' \
  -d '{"message":"quais alertas estão disparando?"}' | jq -r .conversationId)
curl -s 127.0.0.1:3112/chat -H 'content-type: application/json' \
  -d "{\"message\":\"e qual é o mais grave?\",\"conversationId\":\"$ID\"}" \
  | jq 'if .error then .error else .metrics | {historyMessages, contextCuts} end'
```

**Esperado**: `historyMessages` 1 e `contextCuts.messages` 2: a pergunta saiu, e a resposta foi cortada para caber em 20 tokens.
Uma resposta com menos de 80 caracteres cabe inteira, e aí `contextCuts.messages` é 1 ou 0.

## 3. Tetos padrão

Suba de novo sem `CONTEXT_BUDGET_HISTORY`, com a mesma porta e a mesma base, e repita o segundo `curl` com o mesmo `ID`. **Esperado**: `contextCuts` zerado e `historyMessages` 4.

## 4. Configuração inválida (sem custo)

```bash
CONTEXT_BUDGET_MEMORIES=muito npm run dev; echo "código $?"
```

**Esperado**: a mensagem de [configuration.md](./contracts/configuration.md), com `CONTEXT_BUDGET_MEMORIES`, e código 2.
O mesmo com `CONTEXT_BUDGET_SYSTEM=100` ou `CONTEXT_BUDGET_WINDOW=1200`, com a lista dos nomes válidos ou o nome novo.

No fim, apague a base: `rm /tmp/opspilot-orcamento.db`.
