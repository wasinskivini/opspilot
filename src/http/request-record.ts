// O registro de um pedido do /chat (015, data-model.md "Desfechos"): da resposta, ou do andamento e do erro, ao que é gravado, e
// de volta ao corpo do GET /requests/:id. Tudo puro: quem mede o tempo, grava e responde é o servidor.
import type { ChatProgress } from "../agents/conversation.ts";
import { attributeNodes, ChatTraceEvent, RouteDecision } from "../graph/trace.ts";
import type { RequestRecord } from "../store/request-store.ts";
import { ClientClosedError, toHttpError } from "./errors.ts";
import { ChatResponse, RequestResponse } from "./schemas.ts";

/** O que se sabe de um pedido antes de executá-lo. */
export interface ReceivedRequest {
  id: string;
  startedAt: string;
  message: string;
  userId?: string | undefined;
  /** Só nas tarefas do A2A (021): quem pediu e com que mensagem. */
  origin?: { client: string; messageId: string } | undefined;
}

const base = ({ id, startedAt, message, userId, origin }: ReceivedRequest, durationMs: number) => ({
  id,
  startedAt,
  durationMs,
  message,
  userId: userId ?? null,
  client: origin?.client ?? null,
  messageId: origin?.messageId ?? null,
});

export function completedRecord(request: ReceivedRequest, durationMs: number, response: ChatResponse): RequestRecord {
  const { conversationId, strategy, stoppedBy, metrics, trace } = response;
  return {
    ...base(request, durationMs),
    outcome: "completed",
    status: 200,
    errorCode: null,
    conversationId,
    route: strategy,
    stoppedBy,
    metrics,
    events: trace,
  };
}

/**
 * O registro de um pedido que não teve resposta 200, com o que `progress` mostra que foi feito. `null` para um pedido recusado
 * antes de executar, que não tem registro.
 */
export function failedRecord(
  request: ReceivedRequest,
  durationMs: number,
  error: unknown,
  progress: ChatProgress,
): RequestRecord | null {
  const closed = error instanceof ClientClosedError;
  const { status, body } = toHttpError(error);
  if (!closed && status < 500) return null;

  // Com o grafo concluído, a falha veio depois dele: vale o resultado inteiro, inclusive a resposta.
  const { result, outcome, summarize = null, decision, fallback = null } = progress;
  const trace =
    result?.trace ??
    attributeNodes({
      summarize,
      decision: decision === undefined ? null : RouteDecision.parse(decision),
      events: outcome?.trace ?? [],
      fallback,
      delivered: false,
    });
  // O que o GET não aceitaria fica de fora: a causa do 500 pode ser justamente um resultado fora do contrato.
  const metrics = ChatResponse.shape.metrics.safeParse(result?.metrics ?? progress.metrics).data ?? null;
  return {
    ...base(request, durationMs),
    outcome: closed ? "client_closed" : "failed",
    status: closed ? null : status,
    errorCode: closed ? null : body.error.code,
    conversationId: result?.conversationId ?? progress.conversationId ?? null,
    route: result?.strategy ?? decision?.route ?? null,
    stoppedBy: metrics === null ? null : ((result ?? outcome)?.stoppedBy ?? null),
    metrics,
    events: trace.filter((event) => ChatTraceEvent.safeParse(event).success),
  };
}

/** @throws ZodError se o registro não couber no contrato do GET */
export function toRequestResponse({ id, route, events, messageId: _messageId, ...rest }: RequestRecord): RequestResponse {
  // O messageId é do cliente e não ajuda a ler o pedido (021, contracts/http.md).
  return RequestResponse.parse({ requestId: id, strategy: route, trace: events, ...rest });
}
