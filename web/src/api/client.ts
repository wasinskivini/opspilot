// As chamadas à API. Nunca lançam, e nunca repetem: o agente pode ter aberto um incidente antes da falha (017, FR-004).
import type { z } from "zod";
import { ApiError, ChatReply, PendingReply, RequestRecord, type Decision, type Issue, type TraceItem } from "./schemas.ts";

/** Acima dos 180 s da API: quem desiste primeiro é ela, que sabe dizer o que aconteceu. */
export const TIMEOUT_MS = 200_000;

export interface ApiFailure {
  kind: "api";
  status: number;
  code: string;
  message: string;
  requestId?: string;
  issues?: Issue[];
  toolsExecuted?: string[];
  timeoutSeconds?: number;
  decision?: Decision;
}
export type Failure =
  | ApiFailure
  /** Sem resposta: não se sabe se o pedido foi executado. */
  | { kind: "unreachable"; url: string }
  /** Houve resposta, mas não é a do OpsPilot. */
  | { kind: "unexpected"; status: number; url: string };

export interface Reply {
  kind: "reply";
  requestId: string;
  conversationId: string;
  answer: string;
  partial: boolean;
  trace: TraceItem[];
}
/** Nada foi executado: a ação espera a decisão. */
export interface Pending {
  kind: "pending";
  requestId: string;
  /** `null` se a conversa começou neste pedido e ainda não foi gravada. */
  conversationId: string | null;
  approvalId: string;
  action: string;
  args: Record<string, unknown>;
}
export interface Failed {
  kind: "failure";
  failure: Failure;
}
/** O trace guardado de um pedido. */
export interface Recorded {
  kind: "trace";
  trace: TraceItem[];
}
export type TraceResult = Recorded | Failed;
export type CallResult = Reply | Pending | Failed;

export interface Client {
  sendMessage(message: string, conversationId: string | null): Promise<CallResult>;
  decide(approvalId: string, decision: Decision): Promise<CallResult>;
  /** Só consulta. */
  loadRequest(requestId: string): Promise<TraceResult>;
}

export interface ClientOptions {
  /** Sem barra no fim. */
  baseUrl: string;
  fetch?: typeof fetch;
  timeout?: (ms: number) => AbortSignal;
}

const defined = <T extends object>(value: T) =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

export function createClient({
  baseUrl,
  fetch = (input, init) => globalThis.fetch(input, init),
  timeout = (ms) => AbortSignal.timeout(ms),
}: ClientOptions): Client {
  const failed = (failure: Failure): Failed => ({ kind: "failure", failure });

  async function exchange(path: string, body: unknown): Promise<{ status: number; text: string }> {
    const signal = timeout(TIMEOUT_MS);
    const expired = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    const request = async () => {
      const response = await fetch(`${baseUrl}${path}`, {
        signal,
        credentials: "omit",
        cache: "no-store",
        ...(body === undefined
          ? {}
          : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      });
      return { status: response.status, text: await response.text() };
    };
    return Promise.race([request(), expired]);
  }

  /** `read` escolhe, pelo status de sucesso, o schema e o resultado. O resto é falha. */
  async function call<R>(path: string, body: unknown, read: (status: number, json: unknown) => R | undefined): Promise<R | Failed> {
    let status: number;
    let text: string;
    try {
      ({ status, text } = await exchange(path, body));
    } catch {
      return failed({ kind: "unreachable", url: baseUrl });
    }
    const json = parseJson(text);
    const success = read(status, json);
    if (success !== undefined) return success;
    const error = status >= 400 ? parse(ApiError, json) : undefined;
    if (error === undefined) return failed({ kind: "unexpected", status, url: baseUrl });
    return failed(defined<ApiFailure>({ kind: "api", status, requestId: error.requestId, ...error.error }));
  }

  return {
    sendMessage: (message, conversationId) =>
      call("/chat", { message, ...(conversationId === null ? {} : { conversationId }) }, readReply),
    decide: (approvalId, decision) => call(`/approvals/${encodeURIComponent(approvalId)}`, { decision }, readReply),
    loadRequest: (requestId) => call(`/requests/${encodeURIComponent(requestId)}`, undefined, readRecord),
  };
}

function readReply(status: number, json: unknown): Reply | Pending | undefined {
  if (status === 202) {
    const asked = parse(PendingReply, json);
    if (asked === undefined) return undefined;
    const { requestId, conversationId, pending } = asked;
    return { kind: "pending", requestId, conversationId, ...pending };
  }
  const body = status === 200 ? parse(ChatReply, json) : undefined;
  if (body === undefined) return undefined;
  const { requestId, conversationId, answer, stoppedBy, trace } = body;
  return { kind: "reply", requestId, conversationId, answer, partial: stoppedBy !== "answer", trace };
}

function readRecord(status: number, json: unknown): Recorded | undefined {
  const record = status === 200 ? parse(RequestRecord, json) : undefined;
  return record && { kind: "trace", trace: record.trace };
}

function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> | undefined {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
