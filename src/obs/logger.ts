// As duas saídas do log (015, specs/015-request-trace/contracts/logging.md): uma linha JSON por acontecimento, no servidor, e as
// linhas de texto de sempre, na arena e nos benches, que são o padrão dos módulos.
import type { Log, LogEvent } from "./events.ts";
import { currentRequestId } from "./request-context.ts";

type Write = (line: string) => void;
/** No Node, `console.error` não lança se o stderr falhar. */
const toStderr: Write = (line) => console.error(line);

export interface LoggerOptions {
  write?: Write;
  now?: () => Date;
}

const WARNINGS: ReadonlySet<LogEvent["event"]> = new Set([
  "router.failed",
  "summary.failed",
  "summary.discarded",
  "recall.failed",
  "learning.discarded",
  "learning.failed",
  "model.fallback",
  "a2a.refused",
  "a2a.insecure_host",
]);
const ERRORS: ReadonlySet<LogEvent["event"]> = new Set([
  "request.save_failed",
  "model.unavailable",
  "internal.error",
  "server.shutdown_failed",
]);

function levelOf(entry: LogEvent): "info" | "warn" | "error" {
  if (entry.event === "request.end") return (entry.status ?? 0) >= 500 ? "error" : "info";
  if (ERRORS.has(entry.event)) return "error";
  return WARNINGS.has(entry.event) ? "warn" : "info";
}

/** O log do servidor. Nunca lança: perder uma linha não pode custar a resposta de ninguém. */
export function createLogger({ write = toStderr, now = () => new Date() }: LoggerOptions = {}): Log {
  return (entry) => {
    try {
      const { event, ...fields } = entry;
      const filled = Object.entries(fields).filter(([, value]) => value !== undefined && value !== null);
      write(
        JSON.stringify({
          ts: now().toISOString(),
          level: levelOf(entry),
          event,
          requestId: currentRequestId(), // fora de um pedido, o JSON o omite
          ...Object.fromEntries(filled),
        }),
      );
    } catch {
      // sem ter onde contar
    }
  };
}

/** As linhas de texto dos contratos 008, 009, 011, 013 e 014. */
export const textLog =
  (write: Write = toStderr): Log =>
  (entry) =>
    write(`[ops-pilot] ${describe(entry)}`);

function describe(entry: LogEvent): string {
  switch (entry.event) {
    case "router.failed":
      return `roteador: falhou (${entry.failure})`;
    case "summary.failed":
      return `resumo: falhou ${entry.stage === "chamada" ? "na chamada" : "ao guardar"} (${entry.failure})`;
    case "summary.discarded":
      return `resumo: descartado (${entry.reason})`;
    case "recall.failed":
      return `pedido atendido sem memória: ${entry.failure}`;
    case "learning.saved":
      return `aprendizado: gravado ${entry.memoryId}${entry.replaced ? ", no lugar do anterior" : ""}`;
    case "learning.discarded":
      return `aprendizado: descartado (${entry.reason})`;
    case "learning.failed":
      return `aprendizado: falhou ${entry.stage === "análise" ? "na análise" : "ao gravar"} (${entry.failure})`;
    case "model.fallback":
      return `modelo: ${entry.from} falhou (${entry.failure}) em ${entry.stage}; usando a reserva ${entry.to}`;
    case "model.unavailable":
      return `modelo: nenhum modelo respondeu (${entry.failure}) em ${entry.stage}`;
    case "a2a.insecure_host":
      return `A2A: o servidor escuta em ${entry.host}, fora do loopback; as chaves trafegam sem cifra (use um proxy com TLS)`;
    default:
      return entry.event; // só o servidor os emite, e em JSON
  }
}
