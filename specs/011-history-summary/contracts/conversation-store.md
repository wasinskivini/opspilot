# Contract: `ConversationStore` (delta da 007)

Altera [007/conversation-store.md](../../007-persistent-conversation/contracts/conversation-store.md). Tabela e tipos em
[data-model.md](../data-model.md).

```ts
interface ConversationStore {
  create(): Promise<string>;                                                     // sem mudança
  append(conversationId: string, messages: readonly NewMessage[]): Promise<void>; // sem mudança
  load(conversationId: string): Promise<LoadedConversation>;                      // no lugar de lastMessages
  saveSummary(conversationId: string, summary: { summary: string; coveredUntil: number }): Promise<void>;
}

interface LoadedConversation {
  summary: ConversationSummary | null;
  /** As ainda não cobertas pelo resumo, da mais antiga para a mais nova. */
  messages: StoredMessage[];
}
```

| Método | Erros | Regras |
|---|---|---|
| `load(id)` | `ConversationNotFoundError` | lê o resumo e depois as mensagens com id maior que `coveredUntil`; o erro vale para um id sem resumo e sem mensagens |
| `saveSummary(id, …)` | erro da base | cria ou substitui numa instrução só; se o guardado cobre mais mensagens, não muda nada e não lança |

- `lastMessages` deixa de existir. O servidor passa a exigir `create`, `append`, `load` e `saveSummary`.
- Uma base sem a tabela a ganha ao abrir. Com a tabela em outro formato: `StoreUnavailableError`, como nas demais.
- Mesmas regras de SQL: texto literal, valores como parâmetros.

## Casos de teste

- os de `lastMessages` que continuam valendo, com `load`: ordem, isolamento, textos difíceis, id inexistente, persistência;
- `load`: sem resumo, todas as mensagens; com resumo, só as posteriores, com outra conversa intercalada;
- `saveSummary`: cria; substitui por um que cobre mais ou o mesmo; ignora um que cobre menos; não toca em outra conversa;
- `CHECK`: texto vazio e `covered_until` 0 são recusados;
- arquivo: o resumo volta igual depois de reabrir;
- arquivo: base anterior à feature, com mensagens, operações e memórias, abre e mantém tudo;
- arquivo: seed, `reset()` e `restore()` não apagam resumos;
- arquivo: `conversation_summaries` com outras colunas → `StoreUnavailableError`.
