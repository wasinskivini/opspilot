# Data Model: Conversa persistente

Feature: [spec.md](./spec.md) · Decisões: [research.md](./research.md)

## Entidades

### ConversationMessage (`src/domain/schemas.ts`)

| Campo | Tipo | Regras |
|---|---|---|
| `role` | `"user" \| "assistant"` | enum zod `MessageRole`; igual ao `CHECK` da base |
| `content` | texto | pode ser vazio (resposta `""`); gravado inteiro |
| `createdAt` | ISO 8601 UTC | do relógio injetado, no momento da gravação |

`NewMessage` = `{ role, content }`: o que o chamador informa no `append`.

### Conversa

Não tem tabela própria: é o conjunto das mensagens com o mesmo `conversationId` (UUID v4 gerado pelo
servidor, opaco para o cliente).

```text
(sem id) --create()--> id emitido, nada gravado --append(troca)--> existe --append(troca)--> existe …
```

Não há transição de saída: conversas não expiram nem são apagadas. Antes do primeiro `append`, o id
equivale a inexistente.

### Troca

Par `[{ role: "user" }, { role: "assistant" }]` gravado numa única transação.
- `user.content` = a mensagem do pedido, aparada, **sem** o texto composto do histórico.
- `assistant.content` = o `answer` enviado na resposta, inclusive parcial.

### Histórico da execução

`lastMessages(id, HISTORY_LIMIT)`, com `HISTORY_LIMIT = 12`, da mais antiga para a mais nova. A
mensagem nova não está incluída. `metrics.historyMessages` é o tamanho dessa lista.

## Esquema SQLite

Na mesma base das operações (`OPSPILOT_DB`), criado pelo `SqliteConversationStore`:

```sql
CREATE TABLE IF NOT EXISTS messages (
  id              INTEGER PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content         TEXT NOT NULL,
  created_at      TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS messages_by_conversation ON messages (conversation_id, id);
```

- `id` é a posição: define a ordem mesmo com `created_at` iguais.
- Colunas conferidas na abertura, como nas outras tabelas: uma tabela `messages` diferente →
  `StoreUnavailableError` ("estrutura incompatível"), e o servidor sai com código 2.
- Sem chave estrangeira para as tabelas de operação: o texto pode citar um `INC-NNN` que o seed
  apagou (FR-018).
- Base anterior à feature: ganha a tabela e o índice na abertura, sem alterar as demais (FR-017).

## Mudanças em tipos existentes

| Tipo | Arquivo | Mudança |
|---|---|---|
| `ChatRequest` | `src/http/schemas.ts` | `+ conversationId?`: texto aparado, não vazio |
| `ChatResponse` | `src/http/schemas.ts` | deixa de ser o próprio `RunResult`: `+ conversationId` e `metrics.historyMessages` obrigatório, 0 a 12, preenchido pelo `runChat` |
| `ErrorBody` | `src/http/schemas.ts` | `+ { code: "CONVERSATION_NOT_FOUND", message, conversationId }` |
| `DomainError` | `src/domain/errors.ts` | `+ ConversationNotFoundError` (`CONVERSATION_NOT_FOUND`) |
| `ChatAppOptions` | `src/http/server.ts` | `+ conversations: ConversationStore`, obrigatório |

## O que cada desfecho grava

| Desfecho | Mensagens gravadas | Conversa nova passa a existir? |
|---|---|---|
| 200, `stoppedBy: "answer"` | pergunta + resposta | sim |
| 200, `iteration-limit` ou `error` | pergunta + resposta parcial | sim |
| 400, 404, 413, 422 | nenhuma | não |
| 504 ou cliente desconectado durante a execução | nenhuma | não |
| 500 (exceção, resultado fora do contrato, falha ao gravar) | nenhuma | não |
