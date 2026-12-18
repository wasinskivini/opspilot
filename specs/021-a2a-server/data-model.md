# Data Model: Ops-pilot como agente A2A

Os formatos do protocolo seguem o A2A 1.0 (research R1). Aqui fica só o subconjunto que o ops-pilot aceita ou devolve, com
as restrições que ele acrescenta. O contrato completo, com exemplos, está em [contracts/a2a.md](./contracts/a2a.md).

## A2aClient (configuração)

Um agente de fora autorizado. Vem de `OPSPILOT_A2A_CLIENTS` (contrato em [contracts/configuration.md](./contracts/configuration.md)).

| Campo | Tipo | Regra |
|---|---|---|
| `name` | string | `^[a-z][a-z0-9-]{1,31}$`; único entre os clientes. Aparece no registro, no log, nas estatísticas e no prefácio do pedido (research R6) |
| `permission` | `"read" \| "write"` | `read` não recebe `WRITE_TOOL_NAMES` (research R5) |
| `key` | string | `^[A-Za-z0-9_-]{32,256}$`; única entre os clientes. Nunca sai do objeto de configuração: nem log, nem erro, nem registro, nem cartão |

## A2aConfig

| Campo | Tipo | Regra |
|---|---|---|
| `clients` | `A2aClient[]` | Vazio = A2A desabilitado (FR-001) |
| `tasksPerHour` | inteiro | 1 a 1000, padrão 30 (`OPSPILOT_A2A_TASKS_PER_HOUR`) |
| `url` | URL `http(s)` absoluta | `OPSPILOT_A2A_URL`; padrão `http://{HOST}:{PORT}/a2a` (research R3) |

Com `clients` vazio, as outras duas variáveis são ignoradas, mas ainda validadas: um valor inválido impede a subida, como os
tetos do contexto.

## AgentCard (saída)

O documento de `GET /.well-known/agent-card.json`, montado uma vez na subida (research R15). Os campos e os valores estão em
[contracts/a2a.md](./contracts/a2a.md#cartão). Invariantes:

- O cartão é o mesmo para todos os clientes.
- Nenhum `name` ou `key` de cliente aparece nele.
- `capabilities.streaming`, `capabilities.pushNotifications` e `capabilities.extendedAgentCard` são `false`.

## Mensagem recebida (`SendMessageRequest.message`)

| Campo | Regra no ops-pilot |
|---|---|
| `messageId` | Obrigatório, de 1 a 128 caracteres. Junto com o cliente, identifica a mensagem para a idempotência (research R9) |
| `role` | Só `ROLE_USER` |
| `parts` | De 1 a 20 itens, só com `text`. Juntos com `"\n\n"`, depois do `trim`, de 1 a 4000 caracteres (`MESSAGE_MAX` do `/chat`). Qualquer parte com `raw`, `url` ou `data` dá -32005 |
| `contextId` | Opcional. Se vier, precisa ser um contexto do próprio cliente (research R10) |
| `taskId` | Se vier, -32004: as tarefas nascem terminais |
| `metadata`, `extensions`, `referenceTaskIds` | Aceitos e ignorados |

`configuration` aceita:

- `acceptedOutputModes`: se vier, precisa incluir `text/markdown` ou `text/plain`, senão -32005.
- `historyLength`: ignorado.
- `returnImmediately`: só `false` ou ausente; `true` dá -32004.
- `taskPushNotificationConfig`: se vier, -32003.

## Task (saída)

Montada pela mesma função a partir da resposta 200, do erro traduzido ou do registro do pedido.

| Campo | Origem |
|---|---|
| `id` | `requestId` (015) |
| `contextId` | `conversationId`. Pode faltar numa tarefa que falhou antes de haver conversa |
| `status.state` | `TASK_STATE_COMPLETED` (registro `completed`) ou `TASK_STATE_FAILED` (registro `failed`) |
| `status.timestamp` | `startedAt + durationMs`, em ISO 8601 |
| `status.message` | Só na falha: `Message` do agente (`ROLE_AGENT`), com uma parte de texto fixa por `code` (ex.: "Nenhum modelo respondeu.") |
| `artifacts` | Só na conclusão: `[{ artifactId: "resposta", name: "resposta", parts: [{ text, mediaType: "text/markdown" }] }]` |
| `metadata` | `{ strategy, stoppedBy, llmCalls, modelUsed }` na conclusão; `{ error: { code, models?, toolsExecuted? } }` na falha |

Um registro `client_closed` vira `TASK_STATE_FAILED` com `code: "CLIENT_CLOSED"`, sem detalhes. O que rodou até a conexão
cair continua valendo, e é isso que a tarefa diz. Ela aparece no `GetTask` e na repetição da mesma mensagem (research R9).
Mudou na implementação: antes, a tarefa não existia e o `GetTask` dava -32001, o que escondia do cliente que ações podem ter
sido feitas.

Uma tarefa que falhou e é lida do registro traz só `code`, porque `models`, `toolsExecuted` e `timeoutSeconds` não são
guardados.

## RequestRecord (delta da 015)

| Campo novo | Tipo | Regra |
|---|---|---|
| `client` | string \| null | Nome do `A2aClient`; `null` no `/chat` |
| `messageId` | string \| null | O `messageId` da mensagem; `null` no `/chat` |

Os dois são `null` juntos ou presentes juntos (superRefine).

## Tabela `request_origins` (nova, em `SqliteRequestStore`)

```sql
CREATE TABLE IF NOT EXISTS request_origins (
  request_id TEXT PRIMARY KEY REFERENCES requests (id) ON DELETE CASCADE,
  client     TEXT NOT NULL,
  message_id TEXT NOT NULL,
  UNIQUE (client, message_id)
) STRICT;
```

- É gravada na mesma transação de `requests` e `trace_events`, só quando `client` não é `null`.
- A tabela `requests` não muda: uma base existente abre sem ser apagada (research R12).
- `UNIQUE (client, message_id)` é a segunda barreira da idempotência. Se dois pedidos com a mesma mensagem passarem pela
  conferência ao mesmo tempo, o que não deveria acontecer com uma tarefa por cliente, o segundo `save` falha e sai
  `request.save_failed`.

## RequestStore (delta)

| Método | Contrato |
|---|---|
| `save(record)` | Grava também a origem, se houver |
| `load(id)` | Devolve `client` e `messageId` |
| `loadFor(client, id)` | Como `load`, mas lança `RequestNotFoundError` se o pedido não tiver origem com este `client` |
| `findByMessage(client, messageId)` | O `id` do pedido, ou `null` |
| `ownsContext(client, conversationId)` | `true` se há ao menos um pedido com esta origem e esta conversa |
| `listSince(from)` | Cada `RequestFacts` traz também `client` |

## RequestFacts e estatísticas (delta da 016)

- `RequestFacts.client: string | null`.
- `requestStats` devolve também:
  - `byChannel: [{ channel: "chat" | "a2a", ...Summary }]`, os dois sempre presentes, mesmo com `total: 0`.
  - `byClient: [{ client, ...Summary }]`, só os clientes com pedidos na janela, na ordem de `groupBy`.

## Admissão (estado em memória do Controller)

```ts
interface Admission {
  inFlight: ReadonlySet<string>;                          // clientes com tarefa em andamento
  recent: ReadonlyMap<string, readonly number[]>;         // instantes (ms) das admissões na última hora
}
admit(state, client, now, limit):
  | { ok: true; state }                                   // inFlight + client, recent + now
  | { ok: false; reason: "busy" }
  | { ok: false; reason: "rate_limited"; retryAfterSeconds }  // ceil((mais antiga + 3_600_000 - now) / 1000)
release(state, client): state                             // inFlight - client, sempre, no finally
```

Puro. Quem guarda o estado é o handler. Repetições idempotentes (R9) não passam por `admit`.

## Transições

```text
POST /a2a ──401──▶ (nada)
   │ autenticado
   ├─ erro de envelope, versão ou parâmetros ──▶ erro JSON-RPC (nada registrado)
   ├─ messageId já concluído ──▶ Task registrada (a2a.replayed)
   ├─ admit = busy | rate_limited ──▶ 429 (nada registrado)
   └─ executa (runChat) ──▶ 200 → TASK_STATE_COMPLETED
                          ├─ 500/503/504 → TASK_STATE_FAILED
                          └─ cliente saiu → registro client_closed, sem resposta
```
