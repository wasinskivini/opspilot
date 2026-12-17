// Um pedido de chat dentro de uma conversa (feature 007). Desde a 013, o pedido roda no grafo de produção
// (src/graph/production-graph.ts): contexto (007, 008, 011, 012) → roteador → estratégia → resposta. Contratos:
// specs/013-unified-graph/contracts/production-graph.md e, para o que o nó de contexto faz,
// specs/012-context-budget/contracts/context-builder.md.
import {
  runProductionGraph,
  type ChatInput,
  type ChatProgress,
  type ChatResult,
  type GraphContext,
} from "../graph/production-graph.ts";

export type { ChatInput, ChatProgress, ChatResult };
export type ChatContext = GraphContext;

/**
 * A troca só é gravada depois de uma execução concluída e dentro do prazo: um pedido que falha não
 * deixa pergunta sem resposta no histórico.
 * @throws ConversationNotFoundError antes de rotear ou executar, se `conversationId` não existir
 * @throws o motivo do sinal, se abortado durante o recall, o resumo, o roteador ou a execução
 */
export function runChat(input: ChatInput, context: ChatContext): Promise<ChatResult> {
  return runProductionGraph(input, context);
}
