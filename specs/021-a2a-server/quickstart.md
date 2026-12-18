# Quickstart: validar o A2A

## 1. Sem rede e sem custo

```bash
npm run typecheck
npm test
```

Os testes cobrem os casos de [contracts/a2a.md](./contracts/a2a.md#casos-de-teste-sem-rede-modelo-roteirizado), do store
([contracts/http.md](./contracts/http.md)) e da configuração ([contracts/configuration.md](./contracts/configuration.md)).
Com `OPSPILOT_A2A_CLIENTS` vazia, os testes de antes passam sem mudança.

## 2. Com o servidor no ar (consulta: cartão, recusas e configuração)

Em `.env`, preencha à mão (gerando as chaves com `openssl rand -hex 32`):

```text
OPSPILOT_A2A_CLIENTS=deploy:read:<chave-de-leitura>,orquestrador:write:<chave-de-escrita>
```

```bash
npm run dev
# na saída: "A2A: 2 clientes (1 leitura, 1 escrita)"
```

Noutro terminal (chave em variável de shell, nunca no histórico de um arquivo versionado):

```bash
curl -s http://127.0.0.1:3000/.well-known/agent-card.json | jq '.name, .supportedInterfaces, .capabilities, .skills[0].id'
# "ops-pilot", [{url: ".../a2a", protocolBinding: "JSONRPC", protocolVersion: "1.0"}], streaming/push/extended false, "plantao"

curl -s -i -X POST http://127.0.0.1:3000/a2a -H 'Content-Type: application/json' -H 'A2A-Version: 1.0' \
  -d '{"jsonrpc":"2.0","id":1,"method":"SendMessage","params":{}}' | head -1
# HTTP/1.1 401 Unauthorized (sem chamar o modelo)

curl -s -X POST http://127.0.0.1:3000/a2a -H "Authorization: Bearer $LEITURA" -H 'Content-Type: application/json' \
  -H 'A2A-Version: 1.0' -d '{"jsonrpc":"2.0","id":2,"method":"SendStreamingMessage","params":{}}' | jq .error.code
# -32004 (sem chamar o modelo)
```

Erros de configuração (cada um impede a subida, sem mostrar a chave):

```bash
OPSPILOT_A2A_CLIENTS='deploy:admin:0123456789abcdef0123456789abcdef' npm run dev   # permissão desconhecida → exit 2
OPSPILOT_A2A_CLIENTS='deploy:read:curta' npm run dev                                # chave curta → exit 2
```

## 3. Opcional, com o modelo real (gasta cota: de 2 a 12 chamadas por tarefa)

Só com aprovação. Use uma base descartável (`OPSPILOT_DB=/tmp/a2a-check.db`, ou o scratchpad) para não abrir incidentes na base
de desenvolvimento.

```bash
curl -s -X POST http://127.0.0.1:3000/a2a -H "Authorization: Bearer $LEITURA" -H 'Content-Type: application/json' \
  -H 'A2A-Version: 1.0' -d '{"jsonrpc":"2.0","id":3,"method":"SendMessage","params":{"message":{
    "messageId":"q-1","role":"ROLE_USER","parts":[{"text":"Abra um incidente para o checkout."}]}}}' \
  | jq '.result.task.status.state, .result.task.artifacts[0].parts[0].text'
# TASK_STATE_COMPLETED, e uma resposta que diz que esta credencial não pode agir; nenhum incidente novo:
curl -s "http://127.0.0.1:3000/requests/$(…id da tarefa…)" | jq .client     # "deploy"
curl -s 'http://127.0.0.1:3000/stats?since=1h' | jq '.byChannel, .byClient'
```

Esperado: o estado `TASK_STATE_COMPLETED`, nenhum incidente aberto com a chave de leitura, e o mesmo pedido com a chave de
escrita abrindo um. Repetir o mesmo `messageId` devolve a mesma tarefa, sem chamada nova ao modelo (`llmCalls` igual em
`/stats`).
