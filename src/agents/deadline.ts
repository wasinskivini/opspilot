// Prazo de uma execução (feature 003, contracts/strategy-catalog.md "Prazo"). O relógio fica isolado
// aqui (constituição VI): quem chama só escolhe o prazo em ms.
import { ExecutionTimeoutError } from "../domain/errors.ts";

/** Prazo do POST /chat: 180 s, contando a reflexão. */
export const CHAT_TIMEOUT_MS = 180_000;

/**
 * Executa `run` com um prazo. Ao esgotar, aborta o sinal entregue a `run` e rejeita com
 * `ExecutionTimeoutError`. Se o `signal` externo (ex.: cliente desconectado) abortar antes, aborta
 * também e rejeita com o motivo dele. O timer é sempre limpo.
 */
export async function runWithDeadline<T>(
  run: (signal: AbortSignal) => Promise<T>,
  { timeoutMs, signal }: { timeoutMs: number; signal?: AbortSignal },
): Promise<T> {
  signal?.throwIfAborted();

  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  let onExternalAbort: (() => void) | undefined;

  const stopped = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const timeout = new ExecutionTimeoutError(timeoutMs);
      controller.abort(timeout);
      reject(timeout);
    }, timeoutMs);
    if (signal) {
      onExternalAbort = () => {
        controller.abort(signal.reason);
        reject(signal.reason);
      };
      signal.addEventListener("abort", onExternalAbort, { once: true });
    }
  });

  try {
    return await Promise.race([run(controller.signal), stopped]);
  } finally {
    clearTimeout(timer);
    if (onExternalAbort) signal?.removeEventListener("abort", onExternalAbort);
  }
}
