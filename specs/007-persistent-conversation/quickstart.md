# Quickstart: validar a conversa persistente

Contratos: [http-chat.md](./contracts/http-chat.md), [conversation-store.md](./contracts/conversation-store.md),
[history.md](./contracts/history.md). Esquema: [data-model.md](./data-model.md).

## Pré-requisitos

- Node 22 e `npm install` (nenhuma dependência nova).
- `OPENROUTER_API_KEY` no `.env` para os passos 2 a 4. O passo 1 não usa rede.

## 1. Gates (sem rede, sem tocar `data/`)

```bash
npm run typecheck && npm test
```

**Esperado**: tudo verde. Os testes cobrem store, composição e HTTP, inclusive 504 e 500 sem gravação,
limite de 12, base anterior à feature e isolamento entre conversas.

## 2. Conversa nova e erros

Num terminal, com uma base descartável:

```bash
OPSPILOT_DB=/tmp/opspilot-conversa.db npm run dev
```

Em outro:

```bash
curl -s localhost:3000/chat -H 'content-type: application/json' \
  -d '{"message":"Abra um incidente sev2 para o checkout-api: checkout lento"}'
```

**Esperado**: 200 com `conversationId`, `metrics.historyMessages` igual a 0 e o `INC-001` na resposta.

```bash
curl -s -w '\n%{http_code}\n' localhost:3000/chat -H 'content-type: application/json' \
  -d '{"message":"oi","conversationId":"nao-existe"}'
curl -s -w '\n%{http_code}\n' localhost:3000/chat -H 'content-type: application/json' \
  -d '{"message":"oi","conversationId":" "}'
```

**Esperado**: `CONVERSATION_NOT_FOUND` com 404; `INVALID_BODY` com 400 no campo `conversationId`.

## 3. Continuar depois de um reinício (SC-001, SC-002)

Pare o servidor (Ctrl+C) e suba de novo com a mesma `OPSPILOT_DB`. Troque `<ID>` pelo `conversationId`
do passo 2:

```bash
curl -s localhost:3000/chat -H 'content-type: application/json' \
  -d '{"message":"Agora resolva ele","conversationId":"<ID>"}'
```

**Esperado**: `historyMessages` igual a 2, `resolve_incident` com `INC-001` no trace, nenhum
`open_incident`, e o mesmo `conversationId`.

O SC-001 pede 9 acertos em 10 execuções: repita os passos 2 e 3 (o reinício só é necessário uma vez).
Esta é a única verificação de que o modelo respeita as regras do texto composto. Se falhar, ajuste o
texto em `src/agents/history.ts`.

## 4. Reflexão e outra estratégia na mesma conversa

```bash
curl -s localhost:3000/chat -H 'content-type: application/json' \
  -d '{"message":"Qual foi o primeiro incidente que você abriu nesta conversa?","conversationId":"<ID>","reflect":true}'
curl -s localhost:3000/chat -H 'content-type: application/json' \
  -d '{"message":"E qual é o runbook desse serviço?","conversationId":"<ID>","strategy":"plan-and-execute"}'
```

**Esperado**: a primeira cita o `INC-001` e termina com `reflection.approved: true`; a segunda consulta
o runbook de `checkout-api`. `historyMessages` vale 4 e 6.

## 5. O seed preserva conversas (FR-018)

```bash
OPSPILOT_DB=/tmp/opspilot-conversa.db npm run seed
```

Repita um pedido com `<ID>`. **Esperado**: 200 com `historyMessages` igual a 8, não 404.

No fim, pare o servidor e apague a base: `rm /tmp/opspilot-conversa.db`.
