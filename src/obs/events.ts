// O que pode ir para o log (015, specs/015-request-trace/contracts/logging.md): uma união fechada, em que cada acontecimento tem
// os seus campos, e nenhum deles é texto livre. Textos da conversa ficam no registro do pedido, nunca aqui.
// Folha: não importa nenhuma camada, para todas poderem usá-la. Um evento do trace é lido só pela forma.

/** Metadados de um evento do trace: ids, contagens e tamanhos. Quais deles aparecem depende do `type`. */
interface TraceLine {
  event: "trace";
  seq: number;
  node: string;
  type: string;
  route?: unknown;
  source?: unknown;
  failure?: unknown;
  from?: unknown;
  to?: unknown;
  attempts?: unknown;
  messages?: unknown;
  promptTokens?: unknown;
  steps?: number;
  tool?: string;
  failed?: boolean;
  verdict?: unknown;
  decision?: unknown;
  remainingSteps?: number;
  /** Número da passagem do modo equipe (020); `seq` é a posição do evento. */
  turn?: unknown;
  /** Tamanho do texto, ou do valor em JSON, que ficou de fora. */
  chars?: number;
}

export type A2aRefusal = "unauthenticated" | "version" | "busy" | "rate_limited" | "unsupported" | "invalid";

export type LogEvent =
  /** `client`: o nome do cliente do A2A (021), só nas tarefas dele. */
  | { event: "request.start"; client?: string | undefined }
  | TraceLine
  | {
      event: "request.end";
      /** `null`: o cliente saiu antes de receber um. */
      status: number | null;
      outcome: "completed" | "failed" | "client_closed" | "rejected";
      code?: string | null | undefined;
      durationMs: number;
      conversationId?: string | null | undefined;
      strategy?: string | null | undefined;
      stoppedBy?: string | null | undefined;
      llmCalls?: number | undefined;
      promptTokens?: number | null | undefined;
      modelUsed?: string | undefined;
      /** Se GET /requests/:id encontra o pedido. */
      recorded: boolean;
      client?: string | undefined;
    }
  /** Um pedido ao A2A recusado antes de executar (021). `client` só depois da autenticação. */
  | { event: "a2a.refused"; reason: A2aRefusal; client?: string | undefined }
  /** A mesma mensagem de novo: a tarefa registrada foi devolvida sem executar (021, research R9). */
  | { event: "a2a.replayed"; client: string }
  /** Na subida: com o A2A habilitado fora do loopback, as chaves trafegam sem cifra (021, FR-019). */
  | { event: "a2a.insecure_host"; host: string }
  | { event: "request.save_failed"; failure: string }
  | { event: "router.failed"; failure: string }
  | { event: "summary.failed"; stage: "chamada" | "gravação"; failure: string }
  | { event: "summary.discarded"; reason: "vazio" }
  | { event: "recall.failed"; failure: string }
  | { event: "learning.saved"; memoryId: string; replaced: boolean }
  /** `reason`: um dos motivos fixos do refletor, nunca o fato. */
  | { event: "learning.discarded"; reason: string }
  | { event: "learning.failed"; stage: "análise" | "gravação"; failure: string }
  | { event: "model.fallback"; from: string; to: string; failure: string; attempts: number; stage: string }
  | { event: "model.unavailable"; failure: string; stage: string }
  /** `failure` é o tipo do erro, e `at`, posições do código: a mensagem do erro pode repetir a conversa. */
  | { event: "internal.error" | "server.shutdown_failed"; failure: string; at: string[] };

export type Log = (event: LogEvent) => void;

const textSize = (value: unknown): number => (typeof value === "string" ? value.length : 0);
const jsonSize = (value: unknown): number => JSON.stringify(value)?.length ?? 0;
const count = (value: unknown): number => (Array.isArray(value) ? value.length : 0);
/** O nome vem do modelo, que pode inventar qualquer texto. */
const toolName = (tool: unknown): string =>
  typeof tool === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(tool) ? tool : "desconhecida";

/** Pura. Um evento do trace do /chat → o que dele pode ir para o log. `seq` é a posição no trace, como no registro. */
export function traceMetadata(event: { node: string; type: string } & Record<string, unknown>, seq: number): TraceLine {
  const line: TraceLine = { event: "trace", seq, node: event.node, type: event.type };
  switch (event.type) {
    case "route":
      return { ...line, route: event.route, source: event.source, failure: event.failure };
    case "fallback":
      return { ...line, from: event.from, to: event.to, failure: event.failure, attempts: event.attempts };
    case "summarize":
      return { ...line, messages: event.messages, promptTokens: event.promptTokens, chars: textSize(event.summary) };
    case "plan":
      return { ...line, steps: count(event.steps) };
    case "action":
      return { ...line, tool: toolName(event.tool), chars: jsonSize(event.args) };
    case "observation": {
      const failed = event.error !== undefined;
      return { ...line, tool: toolName(event.tool), failed, chars: failed ? textSize(event.error) : jsonSize(event.result) };
    }
    case "critique":
      return {
        ...line,
        verdict: event.verdict,
        decision: event.decision,
        remainingSteps: count(event.remainingSteps),
        chars: textSize(event.text),
      };
    case "thought":
    case "answer":
      return { ...line, chars: textSize(event.text) };
    case "handoff":
      // O brief é texto do modelo: só o tamanho (020, contracts/http-chat.md "Garantias").
      return { ...line, turn: event.turn, to: event.to, failure: event.failure, chars: textSize(event.brief) };
    default:
      return line; // um tipo novo só leva campos depois de alguém escolher quais
  }
}

/**
 * Pura. As primeiras posições do código no stack de um erro. A mensagem vem no começo do stack, e pode ter linhas que imitam
 * posições: só conta o que vem depois dela, e, se ela não for encontrada, nada.
 */
export function codePositions(error: unknown, max = 5): string[] {
  if (!(error instanceof Error) || typeof error.stack !== "string") return [];
  const at = error.stack.indexOf(error.message);
  if (at < 0) return [];
  return error.stack
    .slice(at + error.message.length)
    .split("\n")
    .filter((line) => /^\s+at /.test(line))
    .slice(0, max)
    .map((line) => line.trim().slice("at ".length));
}
