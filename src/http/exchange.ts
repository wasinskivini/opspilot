// Um pedido que executa o grafo, comum ao /chat e ao A2A (021): o id, o relógio e o que já foi feito. Sem lógica de HTTP além
// disso: quem executa e registra é o servidor (server.ts).
import type { StructuredToolInterface } from "@langchain/core/tools";
import { randomUUID } from "node:crypto";
import type { ChatProgress } from "../agents/conversation.ts";
import type { ReceivedRequest } from "./request-record.ts";

/** Numa falha, quanto a resposta espera o grafo parar para o registro ter o trace até ali (015, research R2). */
export const SETTLE_MS = 250;

/** Um pedido, desde antes da leitura do corpo (no /chat) ou desde a autenticação (no A2A). */
export interface Exchange {
  id: string;
  startedAt: string;
  elapsed(): number;
  /** Presente desde que a execução começa: daí em diante, todo desfecho é registrado. */
  execution?: { received: ReceivedRequest; progress: ChatProgress; done: Promise<unknown> };
}

export function newExchange(): Exchange {
  const started = performance.now();
  return { id: randomUUID(), startedAt: new Date().toISOString(), elapsed: () => performance.now() - started };
}

/** O que um pedido executa, já validado. */
export interface Run {
  message: string;
  conversationId?: string | undefined;
  userId?: string | undefined;
  reflect: boolean;
  /** A rota pedida pelo cliente; sem ela, o roteador decide (013). */
  override?: string | undefined;
  /** As ferramentas deste pedido: as de memória (008) ou só as de leitura (021) já resolvidas. */
  tools: StructuredToolInterface[];
  /** Quem pede e o que pode, só no A2A (021, research R6): vai ao builder, e não à conversa. */
  preface?: string | undefined;
  /** Só no A2A (021). */
  origin?: { client: string; messageId: string } | undefined;
}

/** Espera `work` acabar, bem ou mal, por até `ms`. */
export async function settled(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<void>((resolve) => void (timer = setTimeout(resolve, ms)));
  const over = () => undefined;
  await Promise.race([work.then(over, over), limit]);
  clearTimeout(timer);
}
