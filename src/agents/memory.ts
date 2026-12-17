// Recall dos fatos sobre a pessoa (feature 008, contracts/memory.md), sem nunca derrubar o pedido. Quem os põe no texto,
// dentro do teto, é o `buildContext` (feature 012).
import { ExecutionTimeoutError } from "../domain/errors.ts";
import type { RecalledMemory } from "../domain/schemas.ts";
import type { MemoryStore } from "../memory/memory-store.ts";
import { failureType } from "./failure.ts";
import type { Log } from "../obs/events.ts";
import { textLog } from "../obs/logger.ts";

/** Espera máxima pelo recall: um modelo ainda sendo baixado não pode consumir o prazo do pedido. */
export const RECALL_TIMEOUT_MS = 10_000;

export interface RecallOptions {
  timeoutMs?: number;
  /** Diagnóstico do servidor. Padrão: stderr. */
  log?: Log;
}

/**
 * Os fatos próximos da mensagem. Nunca lança: com falha ou demora, o pedido segue sem memória e o motivo
 * vai para o `log`, sem a mensagem, os fatos nem a pessoa. Depois do limite, a carga do modelo continua em
 * segundo plano, e um pedido seguinte a aproveita.
 */
export async function recallOrNothing(
  memories: MemoryStore,
  userId: string,
  message: string,
  { timeoutMs = RECALL_TIMEOUT_MS, log = textLog() }: RecallOptions = {},
): Promise<RecalledMemory[]> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new ExecutionTimeoutError(timeoutMs)), timeoutMs);
  });
  try {
    return await Promise.race([memories.recall(userId, message), timeout]);
  } catch (error) {
    // A causa diz mais que o erro da memória, que é sempre o mesmo. Só o tipo: a mensagem pode repetir textos (015, R7).
    log({ event: "recall.failed", failure: failureType(error instanceof Error ? (error.cause ?? error) : error) });
    return [];
  } finally {
    clearTimeout(timer);
  }
}
