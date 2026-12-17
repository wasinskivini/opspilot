# Contract: `ConversationStore`

Interface em `src/store/conversation-store.ts`. Implementação: `SqliteConversationStore`
(`src/store/sqlite-conversation-store.ts`). Tipos e esquema em [data-model.md](../data-model.md).

Mudado por [011/conversation-store.md](../../011-history-summary/contracts/conversation-store.md): `load` no lugar de `lastMessages`, mais `saveSummary`.

```ts
interface ConversationStore {
  create(): Promise<string>;
  append(conversationId: string, messages: readonly NewMessage[]): Promise<void>;
  lastMessages(conversationId: string, limit: number): Promise<ConversationMessage[]>;
}
```

| Método | Erros | Regras |
|---|---|---|
| `create()` | — | id novo e único. Não grava: a conversa existe a partir do primeiro `append` |
| `append(id, messages)` | erro da base | todas ou nenhuma, na ordem da lista, numa transação; data do relógio |
| `lastMessages(id, limit)` | `ConversationNotFoundError` | as `limit` mais recentes, da mais antiga para a mais nova; menos se não houver tantas; o erro vale para um id sem nenhuma mensagem |

## `SqliteConversationStore`

```ts
class SqliteConversationStore implements ConversationStore {
  // caminho obrigatório: quem compõe (src/index.ts) já tem o de OPSPILOT_DB; ":memory:" nos testes
  constructor(path: string, options?: { now?: () => Date; newId?: () => string }); // @throws StoreUnavailableError
  readonly _db: DatabaseSync; // os testes gravam direto por ela para provar o CHECK
  close(): void;
}
```

- Mesmas regras de SQL do `SqliteOpsStore` (004): `prepare` com texto literal e valores como
  parâmetros; `exec` só para SQL constante; `BEGIN IMMEDIATE` no `append`.
- Abertura e mensagens de erro iguais às do `SqliteOpsStore`, pelo módulo comum
  `src/store/sqlite-db.ts`.
- Não lê nem altera as tabelas de operação, e o `SqliteOpsStore` não lê nem altera `messages`.

## Casos de teste (`:memory:`, e arquivo temporário só onde indicado)

- `create` devolve ids distintos, e o id sem `append` é inexistente para `lastMessages`;
- `append` + `lastMessages`: ordem, autoria, data do relógio;
- limite: 14 mensagens, `limit` 12 → da 3ª à 14ª; as 14 continuam na tabela;
- isolamento entre duas conversas intercaladas;
- `append` com uma mensagem inválida no meio: nenhuma é gravada;
- `CHECK` recusa `role` fora do domínio e aceita cada valor de `MessageRole`;
- texto com aspas, `;`, emoji, quebra de linha e tabulação volta igual (NUL à parte: research R10);
- conteúdo vazio é aceito;
- SQL só literal (mesma varredura estática da 004, sobre os dois arquivos novos);
- arquivo: persiste entre aberturas;
- arquivo: base criada só pelo `SqliteOpsStore`, com incidente, ganha a tabela e mantém os dados;
- arquivo: `reset()` e `restore()` do `SqliteOpsStore` não apagam mensagens;
- arquivo: tabela `messages` com outras colunas → `StoreUnavailableError`.
