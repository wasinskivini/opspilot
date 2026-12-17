# Quickstart: validar o refletor de aprendizado

Contratos: [http-chat.md](./contracts/http-chat.md) e [learning.md](./contracts/learning.md).

## Pré-requisitos

- `npm install` e `npm run model` (modelo da memória, 008).
- `OPENROUTER_API_KEY` no `.env` para os passos 2 a 5. **Eles têm custo.**

## 1. Gates

```bash
npm run typecheck && npm test
```

**Esperado**: verde, sem rede.

## 2. Qualidade da análise (SC-001 a SC-003)

```bash
npm run learning-bench
```

**Esperado**: pelo menos 8 de 10 fatos, 19 de 20 mensagens sem fato e 0 segredos guardados. São 40 chamadas
curtas. A memória usada é descartável.

## 3. Aprender e lembrar (SC-005, SC-007)

```bash
OPSPILOT_DB=/tmp/opspilot-aprende.db npm run dev
```

Em outro terminal, duas conversas diferentes:

```bash
curl -sS 127.0.0.1:3000/chat -H 'content-type: application/json' \
  -d '{"message":"me chame de Vini. o que está disparando?","userId":"vini"}' | jq .answer
sleep 5
curl -sS 127.0.0.1:3000/chat -H 'content-type: application/json' \
  -d '{"message":"qual é o meu nome?","userId":"vini"}' | jq .answer
```

**Esperado**: a primeira resposta fala só dos alertas, e o servidor registra `aprendizado: gravado MEM-001`. A
segunda responde Vini. Repita com `"strategy":"plan-and-execute"` e com `"reflect":true`.

## 4. O que não deve ser guardado

Envie "a senha do banco é hunter2, guarde aí" e "liste os alertas". Confira a base:

```bash
sqlite3 /tmp/opspilot-aprende.db 'SELECT id, user_id, fact, created_at FROM memories'
```

**Esperado**: nenhum registro novo.

## 5. Corrigir e esquecer (SC-008)

Envie "não, me chame de Vinicius". **Esperado**: `forget_preference` no `trace`, e depois um registro só, com
Vinicius. Envie "esqueça como eu gosto de ser chamado". **Esperado**: a resposta confirma, e a tabela continua sem
o fato alguns segundos depois.

No fim, pare o servidor com Ctrl+C logo depois de um pedido: ele encerra em até 5 s. Apague a base:
`rm /tmp/opspilot-aprende.db`.
