# Quickstart: validar o registro de pedidos e os logs

Contratos: [http.md](./contracts/http.md), [request-store.md](./contracts/request-store.md) e [logging.md](./contracts/logging.md).

## 1. Gates (sem custo)

```bash
npm run typecheck
npm test
```

## 2. Servidor com provedor falso (sem custo)

Suba `src/index.ts` sem o `.env` (`env -i`), com chave falsa, base temporária em arquivo, porta livre e o preload que troca o
`fetch` só para `openrouter.ai`, como na T026 da 014. Guarde o stderr num arquivo.

| Passo | Esperado |
|---|---|
| pedido normal | `requestId` no corpo igual ao do cabeçalho |
| `GET /requests/<id>` | `trace` e `metrics` iguais aos da resposta |
| reiniciar e repetir o `GET` | o mesmo corpo |
| os dois modelos falhando depois de `list_alerts` | 503 com `requestId`; o `GET` traz `outcome: "failed"`, `errorCode: "MODEL_UNAVAILABLE"` e a ferramenta no trace |
| cliente que desiste (`curl --max-time`) com o modelo travado | o `request.end` no stderr traz o id; o `GET` traz `outcome: "client_closed"` |
| JSON malformado | 400 com `requestId`; o `GET` desse id dá 404 |
| `GET /requests/nao-existe` e `GET /requests/%E0` | 404 `REQUEST_NOT_FOUND` |
| `grep -v '^{'` no stderr | só o aviso do `node:sqlite` |
| filtrar o stderr por um id com `jq` | `request.start`, um `trace` por evento, na ordem, `request.end` |
| texto marcado na mensagem e na resposta do modelo | não aparece no stderr |
| `npm run seed` na mesma base | o `GET` continua respondendo |

Pare o servidor e apague a base no fim.

## 3. Modelo real (gasta cota: 2 a 3 chamadas)

Só com confirmação:

```bash
curl -si localhost:3000/chat -H 'content-type: application/json' -d '{"message":"quais alertas estão disparando?"}' | grep -i x-request-id
curl -s localhost:3000/requests/<id> | jq '{outcome, strategy, metrics, trace: [.trace[] | "\(.node):\(.type)"]}'
```
