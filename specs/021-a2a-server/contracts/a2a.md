# Contrato: A2A (Agent2Agent 1.0, binding JSON-RPC)

O ops-pilot como agente remoto A2A. Só existe com o A2A habilitado (`OPSPILOT_A2A_CLIENTS` preenchida, ver
[configuration.md](./configuration.md)). Desabilitado, as duas rotas abaixo dão o 404 `NOT_FOUND` de hoje.

As decisões estão em [../research.md](../research.md) (R1 a R16) e os formatos, em [../data-model.md](../data-model.md).

## Cartão

`GET /.well-known/agent-card.json` → 200 `application/json`, `Cache-Control: public, max-age=300`. Sem autenticação.

```json
{
  "name": "ops-pilot",
  "description": "Copiloto de plantão: consulta alertas, serviços, incidentes, runbooks e o status dos provedores, e abre ou resolve incidentes quando a credencial permite.",
  "version": "1.0.0",
  "supportedInterfaces": [
    { "url": "http://127.0.0.1:3000/a2a", "protocolBinding": "JSONRPC", "protocolVersion": "1.0" }
  ],
  "capabilities": { "streaming": false, "pushNotifications": false, "extendedAgentCard": false },
  "defaultInputModes": ["text/plain"],
  "defaultOutputModes": ["text/markdown", "text/plain"],
  "skills": [
    {
      "id": "plantao",
      "name": "Copiloto de plantão",
      "description": "Responde sobre o estado da produção e, com permissão de escrita, abre ou resolve incidentes. Em português.",
      "tags": ["alertas", "incidentes", "plantão"],
      "examples": [
        "Algum alerta disparando no checkout?",
        "Quais incidentes estão abertos agora, por severidade?",
        "O pagamentos está instável: investigue e abra o que for preciso."
      ]
    }
  ],
  "securitySchemes": { "bearer": { "httpAuthSecurityScheme": { "scheme": "Bearer" } } },
  "securityRequirements": [{ "schemes": { "bearer": { "list": [] } } }]
}
```

- `version` é a do `package.json`, e `url` é `OPSPILOT_A2A_URL` ou o padrão.
- O documento não muda com o cliente, e nenhum nome de cliente ou chave aparece nele.
- **Conferir na implementação**: a forma de `securityRequirements` (§4.5) num exemplo da especificação ou do SDK. Se diferir,
  vale a da especificação, e este contrato é atualizado.

## Endpoint

`POST /a2a`, com o corpo JSON-RPC 2.0 e no máximo 100 KB.

Cabeçalhos obrigatórios:

- `Authorization: Bearer <chave>`.
- `A2A-Version: 1.0`, ou `?A2A-Version=1.0` na URL.
- `Content-Type: application/json`.

Ordem das conferências, cada uma antes da seguinte:

1. **Origem** (017): com um `Origin` fora da lista, 403 `ORIGIN_NOT_ALLOWED` no formato de erro do `/chat`, porque ainda
   não se sabe se é um pedido JSON-RPC.
2. **Autenticação**: antes de ler o corpo. A falha dá HTTP 401, `WWW-Authenticate: Bearer realm="opspilot"` e o corpo
   `{"jsonrpc":"2.0","id":null,"error":{"code":-32000,"message":"Não autenticado."}}`.
3. **Corpo e envelope**: -32700 ou -32600 (HTTP 400), ou -32600 (HTTP 413) para corpo grande demais.
4. **Versão**: -32009.
5. **Método**: só `SendMessage` e `GetTask` executam. A tabela de erros diz o que os outros devolvem.
6. **Parâmetros**: -32602, com `data` listando os problemas como `{ "@type": "type.googleapis.com/google.rpc.BadRequest",
   "fieldViolations": [{ "field", "description" }] }`.

Todo erro JSON-RPC vai com HTTP 200, salvo os indicados. A resposta de sucesso é `{"jsonrpc":"2.0","id":<o do pedido>,
"result":...}`. Toda resposta do `POST /a2a` que passou da autenticação traz `X-Request-Id`, e numa tarefa executada ele é o
`Task.id`.

### `SendMessage`

Pedido:

```json
{
  "jsonrpc": "2.0", "id": 1, "method": "SendMessage",
  "params": {
    "message": {
      "messageId": "deploy-7f3a",
      "role": "ROLE_USER",
      "parts": [{ "text": "Algum alerta disparando no checkout?" }],
      "contextId": "opcional: o de uma tarefa anterior deste cliente"
    },
    "configuration": { "acceptedOutputModes": ["text/markdown"] }
  }
}
```

Sequência:

1. Valida a mensagem (data-model, "Mensagem recebida").
2. Se o `messageId` deste cliente já tem pedido registrado, devolve a tarefa dele sem executar e loga `a2a.replayed`.
3. Se veio `contextId`, confere a posse (`ownsContext`). Fora dela, -32602 com a mensagem `contextId desconhecido`.
4. Passa pela admissão: -31001 ou -31002.
5. Executa como o `/chat`, com três diferenças:
   - A mensagem é a junção das partes.
   - Não há `strategy` (o roteador decide), nem `reflect`, nem `userId`.
   - As ferramentas são filtradas pela permissão (research R5), e o prefácio de canal vai pelo builder (R6).
6. Registra com `client` e `messageId` e responde `{"task": Task}`.

Resultado concluído:

```json
{
  "jsonrpc": "2.0", "id": 1,
  "result": {
    "task": {
      "id": "3f1c…(requestId)",
      "contextId": "9b2e…(conversationId)",
      "status": { "state": "TASK_STATE_COMPLETED", "timestamp": "2026-12-18T14:03:11.204Z" },
      "artifacts": [{ "artifactId": "resposta", "name": "resposta", "parts": [{ "text": "…", "mediaType": "text/markdown" }] }],
      "metadata": { "strategy": "react", "stoppedBy": "answer", "llmCalls": 3, "modelUsed": "openai/gpt-4o-mini" }
    }
  }
}
```

Resultado que falhou: o que seria 500, 503 ou 504 no `/chat`, e a tarefa fica registrada.

```json
{
  "task": {
    "id": "…", "contextId": "…",
    "status": {
      "state": "TASK_STATE_FAILED", "timestamp": "…",
      "message": { "messageId": "…(requestId):status", "role": "ROLE_AGENT", "parts": [{ "text": "Nenhum modelo respondeu." }] }
    },
    "metadata": { "error": { "code": "MODEL_UNAVAILABLE", "models": ["…", "…"], "toolsExecuted": ["list_alerts"] } }
  }
}
```

| `code` | Texto de `status.message` |
|---|---|
| `MODEL_UNAVAILABLE` | Nenhum modelo respondeu. |
| `TIMEOUT` | O pedido passou do prazo e foi interrompido. (`metadata.error.timeoutSeconds` traz o prazo) |
| `CLIENT_CLOSED` | A conexão caiu antes da resposta; o que foi executado até ali continua valendo. (só no `GetTask` e na repetição) |
| `INTERNAL` | Erro interno do ops-pilot. |

Se o cliente desconectar, a execução para como no `/chat`, o registro fica `client_closed` e não sai resposta.

### `GetTask`

Pedido: `{ "method": "GetTask", "params": { "id": "<Task.id>", "historyLength": 0 } }`.

Resultado: a `Task` do registro (`loadFor(client, id)`), igual à que o `SendMessage` devolveu, salvo `status.timestamp`
(calculado de `startedAt + durationMs`) e, numa falha, os detalhes de `metadata.error`, que o registro não guarda (só fica
`code`). Um registro `client_closed` volta como `TASK_STATE_FAILED` com `code: "CLIENT_CLOSED"`. Responde -32001 para um id
inexistente, de outro cliente ou do `/chat`. Não passa pela admissão nem conta no limite.

## Erros

| Código | Nome | HTTP | Quando |
|---|---|---|---|
| -32700 | Parse error | 400 | Corpo que não é JSON |
| -32600 | Invalid Request | 400 / 413 | Envelope fora do JSON-RPC 2.0; corpo acima de 100 KB |
| -32601 | Method not found | 200 | Método fora da tabela abaixo |
| -32602 | Invalid params | 200 | Mensagem inválida; `contextId desconhecido` |
| -32603 | Internal error | 200 | Erro do servidor antes de existir tarefa (ex.: base indisponível na conferência) |
| -32000 | Não autenticado | 401 | Sem `Authorization: Bearer`, ou chave que não confere |
| -32001 | TaskNotFoundError | 200 | `GetTask` sem tarefa visível para o cliente |
| -32002 | TaskNotCancelableError | 200 | `CancelTask`: toda tarefa visível já é terminal |
| -32003 | PushNotificationNotSupportedError | 200 | `*TaskPushNotificationConfig*`; `configuration.taskPushNotificationConfig` |
| -32004 | UnsupportedOperationError | 200 | `SendStreamingMessage`, `SubscribeToTask`, `ListTasks`, `returnImmediately: true`, `message.taskId` |
| -32005 | ContentTypeNotSupportedError | 200 | Parte com `raw`, `url` ou `data`; `acceptedOutputModes` sem `text/markdown` nem `text/plain` |
| -32007 | ExtendedAgentCardNotConfiguredError | 200 | `GetExtendedAgentCard` |
| -32009 | VersionNotSupportedError | 200 | `A2A-Version` ausente ou diferente de `1.0` |
| -31001 | Ocupado | 429 | O cliente já tem uma tarefa em andamento |
| -31002 | Limite | 429 | Acima de `OPSPILOT_A2A_TASKS_PER_HOUR`; `Retry-After` e `data.retryAfterSeconds` |

As mensagens dos erros são fixas e nunca repetem a chave, o texto da mensagem nem um `error.message` interno. Nenhum erro
desta tabela cria tarefa ou registro.

## Permissão

| Permissão | Ferramentas entregues ao grafo | Prefácio (research R6) |
|---|---|---|
| `read` | todas menos `open_incident` e `resolve_incident` (e nunca `forget_preference`) | o de leitura |
| `write` | todas as do `/chat` sem `userId` | o de escrita |

O filtro vale para todas as rotas (`react`, `plan-and-execute`, `reflection`, `team`), porque é aplicado antes do grafo.

## Log

- `request.start` e `request.end` levam `client`, conforme as regras do 015.
- `a2a.refused { reason, client? }`: `client` só depois da autenticação.
- `a2a.replayed { client }`.
- `a2a.insecure_host { host }`, na subida.

Nenhuma linha leva a chave, o `messageId`, o texto da mensagem ou o `contextId`.

## Casos de teste (sem rede, modelo roteirizado)

1. O cartão sem autenticação tem os campos obrigatórios da 1.0, e nele não aparece nenhum nome de cliente nem chave.
2. Com o A2A desabilitado, o cartão e o `POST /a2a` dão 404 `NOT_FOUND`, e o resto dos testes do servidor passa sem mudança.
3. Sem chave, com chave errada, com `Bearer` vazio e com outro esquema (`Basic`): 401 com desafio, nenhuma chamada ao modelo
   e nenhum registro.
4. Um `Origin` fora da lista dá 403 antes da autenticação.
5. Uma consulta com cliente `read` dá `TASK_STATE_COMPLETED`, com o artefato, `contextId` e o registro com `client` e
   `messageId`.
6. Com cliente `read`, um modelo que tenta `open_incident` em cada uma das 4 rotas: a ferramenta não existe, o store fica
   igual e a resposta vem com o prefácio de leitura no corpo enviado.
7. Com cliente `write`, a mesma tarefa abre o incidente, e o trace e o registro trazem o cliente.
8. A segunda tarefa no mesmo `contextId` leva o histórico. O `contextId` de outro cliente, de uma conversa do `/chat` ou
   inexistente dá -32602, com a mesma mensagem nos três casos.
9. O mesmo `messageId` duas vezes executa uma só vez, e a segunda resposta é a mesma tarefa.
10. A segunda tarefa simultânea do mesmo cliente dá -31001. Outro cliente, ao mesmo tempo, passa.
11. A tarefa de número N+1 na janela dá -31002 com `Retry-After`, sem chamar o modelo.
12. Partes com `data`, `url` ou `raw`, `returnImmediately: true`, `taskId`, os métodos não suportados e a versão errada dão
    o código da tabela, sem chamar o modelo.
13. Modelo indisponível dá `TASK_STATE_FAILED` com `MODEL_UNAVAILABLE`, `models` e `toolsExecuted`. O prazo dá `TIMEOUT`. Os
    dois ficam registrados e acessíveis pelo `GetTask`.
14. O `GetTask` da própria tarefa devolve a mesma `Task`. O de outro cliente ou do `/chat` dá -32001. O de um registro
    `client_closed` dá `TASK_STATE_FAILED` com `CLIENT_CLOSED`.
15. Varredura de segredos: com a chave `k-…` conhecida, depois dos casos 3, 5, 10, 13 e 14, a chave não aparece no stderr,
    em nenhuma resposta nem na base.
16. Um cliente A2A mínimo escrito no teste (cartão → `SendMessage` → `GetTask`), só com o que está neste contrato, completa o
    fluxo (SC-001).
