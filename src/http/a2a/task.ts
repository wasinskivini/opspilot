// De um pedido do /chat a uma Task do A2A (021, research R7, data-model.md "Task"). Puro: a mesma tarefa sai da resposta, do
// erro ou do registro, e o GetTask devolve o que o SendMessage devolveu.
import type { RequestRecord } from "../../store/request-store.ts";
import { toHttpError } from "../errors.ts";
import type { ChatResponse } from "../schemas.ts";
import { Task } from "./protocol.ts";

/** O texto de `status.message` de uma tarefa que falhou, por código. Fixo: nada do erro interno sai. */
export const FAILURE_TEXT: Readonly<Record<string, string>> = Object.freeze({
  MODEL_UNAVAILABLE: "Nenhum modelo respondeu.",
  TIMEOUT: "O pedido passou do prazo e foi interrompido.",
  CLIENT_CLOSED: "A conexão caiu antes da resposta; o que foi executado até ali continua valendo.",
  INTERNAL: "Erro interno do ops-pilot.",
});

const RESPONSE = { artifactId: "resposta", name: "resposta" } as const;

function completed(
  id: string,
  conversationId: string,
  answer: string,
  timestamp: string,
  metadata: { strategy: string | null; stoppedBy: string | null; llmCalls?: number | undefined; modelUsed?: string | undefined },
): Task {
  return Task.parse({
    id,
    contextId: conversationId,
    status: { state: "TASK_STATE_COMPLETED", timestamp },
    artifacts: [{ ...RESPONSE, parts: [{ text: answer, mediaType: "text/markdown" }] }],
    metadata,
  });
}

function failed(id: string, conversationId: string | null, timestamp: string, error: Record<string, unknown> & { code: string }): Task {
  return Task.parse({
    id,
    ...(conversationId === null ? {} : { contextId: conversationId }),
    status: {
      state: "TASK_STATE_FAILED",
      timestamp,
      message: {
        messageId: `${id}:status`,
        role: "ROLE_AGENT",
        parts: [{ text: FAILURE_TEXT[error.code] ?? FAILURE_TEXT.INTERNAL! }],
      },
    },
    metadata: { error },
  });
}

/** A resposta 200 do /chat como tarefa concluída. */
export function completedTask(body: ChatResponse, finishedAt: Date): Task {
  const { requestId, conversationId, answer, strategy, stoppedBy, metrics } = body;
  return completed(requestId, conversationId, answer, finishedAt.toISOString(), {
    strategy,
    stoppedBy,
    llmCalls: metrics.llmCalls,
    modelUsed: metrics.modelUsed,
  });
}

/** O que seria 500, 503 ou 504 no /chat, como tarefa que falhou: só o código, os modelos e as ferramentas executadas. */
export function failedTask(id: string, conversationId: string | null, error: unknown, finishedAt: Date): Task {
  const { body } = toHttpError(error);
  const { code } = body.error;
  const details =
    body.error.code === "MODEL_UNAVAILABLE"
      ? { models: body.error.models, toolsExecuted: body.error.toolsExecuted }
      : body.error.code === "TIMEOUT"
        ? { timeoutSeconds: body.error.timeoutSeconds }
        : {};
  return failed(id, conversationId, finishedAt.toISOString(), { code: code in FAILURE_TEXT ? code : "INTERNAL", ...details });
}

/** A tarefa de um pedido registrado, para o GetTask e para a mensagem repetida (research R9). */
export function taskFromRecord(record: RequestRecord): Task {
  const { id, startedAt, durationMs, outcome, errorCode, conversationId, route, stoppedBy, metrics, events } = record;
  const timestamp = new Date(Date.parse(startedAt) + durationMs).toISOString();
  if (outcome === "completed") {
    const answer = events.findLast((event) => event.type === "answer" && event.node === "resposta");
    return completed(id, conversationId!, String(answer?.text ?? ""), timestamp, {
      strategy: route,
      stoppedBy,
      llmCalls: metrics?.llmCalls,
      modelUsed: metrics?.modelUsed,
    });
  }
  const code = outcome === "client_closed" ? "CLIENT_CLOSED" : (errorCode ?? "INTERNAL");
  return failed(id, conversationId, timestamp, { code: code in FAILURE_TEXT ? code : "INTERNAL" });
}
