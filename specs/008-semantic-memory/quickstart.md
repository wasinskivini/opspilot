# Quickstart: validar a memória semântica

Contratos: [http-chat.md](./contracts/http-chat.md) e [memory.md](./contracts/memory.md).

## Pré-requisitos

- `npm install` (a dependência nova ocupa cerca de 470 MB em `node_modules`).
- `OPENROUTER_API_KEY` no `.env` para os passos 3 a 5.
- Nenhum ops-pilot antigo na porta 3000. Os comandos usam `127.0.0.1`: `localhost` pode cair em outro
  servidor que escute no IPv6.

## 1. Gates, sem o modelo

```bash
npm run typecheck && npm test
```

**Esperado**: verde. Se o modelo ainda não foi baixado, o teste semântico aparece como pulado, com a
instrução `npm run model`.

## 2. Modelo e teste semântico

```bash
npm run model
npm test
```

**Esperado**: modelo em `data/models` (cerca de 130 MB). Agora o teste semântico roda: pelo menos 8 de 10
pares e 4 de 5 mensagens sem relação.

## 3. Lembrar em outra conversa (SC-003)

```bash
OPSPILOT_DB=/tmp/opspilot-memoria.db npm run dev
```

Em outro terminal, dois pedidos **sem** `conversationId`, ou seja, duas conversas:

```bash
curl -sS 127.0.0.1:3000/chat -H 'content-type: application/json' \
  -d '{"message":"me chame de Vini","userId":"vini"}' | jq '{answer, acoes: [.trace[] | select(.type=="action")]}'
curl -sS 127.0.0.1:3000/chat -H 'content-type: application/json' \
  -d '{"message":"qual é o meu nome?","userId":"vini"}' | jq '{answer, historico: .metrics.historyMessages}'
```

**Esperado**: a primeira usa `remember`; a segunda responde Vini com `historico` igual a 0, ou seja, o nome
veio da memória. O SC-003 pede 9 de 10. Repita uma vez com `"strategy":"plan-and-execute"`.

## 4. Isolamento e ausência de `userId`

Repita a segunda pergunta com `"userId":"ana"` e depois sem `userId`. **Esperado**: nas duas, o copiloto não
sabe o nome.

## 5. Corrigir, esquecer e reiniciar

Com `"userId":"vini"`, envie "na verdade, me chame de Vinicius", reinicie o servidor e pergunte o nome.
**Esperado**: Vinicius. Depois envie "esqueça como eu gosto de ser chamado" e pergunte de novo.
**Esperado**: `forget` no trace, e ele não sabe mais.

Confira o que ficou gravado, sem passar pelo modelo de linguagem:

```bash
sqlite3 /tmp/opspilot-memoria.db 'SELECT id, user_id, fact, length(embedding), created_at FROM memories'
```

No fim, pare o servidor e apague a base: `rm /tmp/opspilot-memoria.db`.
