// Contrato das conversas do POST /chat (specs/007-persistent-conversation/contracts/conversation-store.md e o delta
// de specs/011-history-summary/contracts/conversation-store.md).
// Separado do OpsStore: seed, reset e restore dos dados de operação não tocam nas conversas.
import type { ConversationSummary, NewMessage, StoredMessage } from "../domain/schemas.ts";

export interface LoadedConversation {
  summary: ConversationSummary | null;
  /** As mensagens que o resumo ainda não cobre, da mais antiga para a mais nova. */
  messages: StoredMessage[];
}

export interface ConversationStore {
  /** Emite um id novo e único. Não grava nada: a conversa existe a partir do primeiro `append`. */
  create(): Promise<string>;
  /** Grava as mensagens na ordem da lista, todas ou nenhuma. */
  append(conversationId: string, messages: readonly NewMessage[]): Promise<void>;
  /** @throws ConversationNotFoundError se não houver nada gravado com este id */
  load(conversationId: string): Promise<LoadedConversation>;
  /**
   * Cria ou substitui o resumo da conversa. Se o guardado cobre mais mensagens, não muda nada: dois pedidos
   * simultâneos podem resumir, e vale o mais completo.
   */
  saveSummary(conversationId: string, summary: Omit<ConversationSummary, "updatedAt">): Promise<void>;
}
