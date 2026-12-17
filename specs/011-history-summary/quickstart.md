# Quickstart: validar o resumo do histórico

Contratos: [http-chat.md](./contracts/http-chat.md), [summary.md](./contracts/summary.md),
[conversation-store.md](./contracts/conversation-store.md) e [summary-bench.md](./contracts/summary-bench.md).

## Pré-requisitos

- `npm install`, `curl`, `jq` e `sqlite3` (os três já vêm no macOS em uso).
- `OPENROUTER_API_KEY` no `.env` para os passos 2 a 5. **Eles gastam cota**: o passo 2, de 20 a 30 chamadas; o 5, outras
  20 a 30. A cota gratuita é de 50 por dia.

## 1. Gates

```bash
npm run typecheck && npm test
```

**Esperado**: verde, sem rede. Cobre todos os cenários de falha, concorrência e base antiga.

## 2. Passar do 9º turno

```bash
OPSPILOT_DB=/tmp/opspilot-resumo.db npm run dev
```

Em outro terminal:

```bash
npm run conversa-longa -- 10
```

**Esperado**: `historyMessages` sobe de 2 em 2 até 14, no 8º turno, cai para 8 no 9º e vai a 10 no 10º.

## 3. Ver o resumo guardado

```bash
sqlite3 /tmp/opspilot-resumo.db \
  'SELECT conversation_id, covered_until, length(summary), summary FROM conversation_summaries'
```

**Esperado**: uma linha, com até 800 caracteres. Se não houver nenhuma, procure `[ops-pilot] resumo:` no terminal do
servidor.

## 4. Continuar depois de reiniciar

Pare o servidor, suba de novo com a mesma base e continue a conversa com o `conversation_id` do passo 3:

```bash
curl -s 127.0.0.1:3000/chat -H 'content-type: application/json' \
  -d '{"message":"o que vimos no começo desta conversa?","conversationId":"<id>"}' \
  | jq '.error // {answer, eventos: [.trace[].type], historyMessages: .metrics.historyMessages}'
```

**Esperado**: a resposta usa o começo da conversa, sem `summarize` em `eventos`, e `historyMessages` é 12. Dois pedidos
depois, o evento aparece na primeira posição.

## 5. Qualidade com o modelo real (SC-003 e SC-004)

```bash
npm run summary-bench
```

**Esperado**: todas as metas `ok`. Registre o resultado em [research.md](./research.md), R9.

No fim, apague a base: `rm /tmp/opspilot-resumo.db`.
