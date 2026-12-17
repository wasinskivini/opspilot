// Tradução de erros para HTTP (research.md R8). Só a borda conhece status (constituição IV).
// `toHttpError` é pura: recebe o erro e devolve status + corpo validado pelo contrato.
import type { z } from "zod";
import {
  ConversationNotFoundError,
  ExecutionTimeoutError,
  ModelUnavailableError,
  RequestNotFoundError,
  UnknownStrategyError,
} from "../domain/errors.ts";
import { OriginNotAllowedError } from "./cors.ts";
import { BODY_LIMIT_KB, ErrorBody, UNKNOWN_FIELD, type Issue } from "./schemas.ts";

export const INVALID_BODY_MESSAGE = "Corpo do pedido inválido.";
export const INTERNAL_MESSAGE = "Erro interno. Tente de novo.";

/** Corpo do pedido fora do contrato. Erro de protocolo, por isso fica na camada HTTP. */
export class InvalidBodyError extends Error {
  constructor(readonly issues: Issue[]) {
    super(INVALID_BODY_MESSAGE);
    this.name = "InvalidBodyError";
  }
}

/** Parâmetros da URL fora do contrato (016). */
export class InvalidQueryError extends Error {
  constructor(readonly issues: Issue[]) {
    super("Parâmetros da consulta inválidos.");
    this.name = "InvalidQueryError";
  }
}

/** O cliente fechou a conexão antes da resposta: motivo do aborto, não uma falha a registrar. */
export class ClientClosedError extends Error {
  constructor() {
    super("O cliente desconectou antes da resposta.");
    this.name = "ClientClosedError";
  }
}

/** Nenhuma rota atende o método + caminho pedidos. */
export class RouteNotFoundError extends Error {
  constructor(method: string, path: string) {
    super(`Rota ${method} ${path} não existe. Use POST /chat, GET /requests/:id ou GET /stats.`);
    this.name = "RouteNotFoundError";
  }
}

/** Issues do zod → `{ path, message }`. Campos desconhecidos viram uma issue cada. */
export function toIssues(error: z.ZodError): Issue[] {
  return error.issues.flatMap((issue) => {
    const path = issue.path.map(String).join(".");
    if (issue.code === "unrecognized_keys") {
      return issue.keys.map((key) => ({ path: path ? `${path}.${key}` : key, message: UNKNOWN_FIELD }));
    }
    return [{ path, message: issue.message }];
  });
}

/** Erros do body-parser do Express trazem um `type` (research.md R4). */
function bodyParserType(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("type" in error)) return undefined;
  return typeof error.type === "string" ? error.type : undefined;
}

/** O Express não conseguiu decodificar um parâmetro da URL, e só GET /requests/:id tem um (015, research R10). */
const isUndecodableUrl = (error: unknown): boolean =>
  error instanceof URIError && (error as { status?: unknown }).status === 400;

export interface HttpError {
  status: number;
  body: ErrorBody;
}

export function toHttpError(error: unknown): HttpError {
  const { status, body } = classify(error);
  return { status, body: ErrorBody.parse(body) };
}

function classify(error: unknown): HttpError {
  if (error instanceof InvalidBodyError) {
    return { status: 400, body: { error: { code: "INVALID_BODY", message: error.message, issues: error.issues } } };
  }
  if (error instanceof InvalidQueryError) {
    return { status: 400, body: { error: { code: "INVALID_QUERY", message: error.message, issues: error.issues } } };
  }
  switch (bodyParserType(error)) {
    case "entity.parse.failed":
      return {
        status: 400,
        body: {
          error: {
            code: "INVALID_BODY",
            message: INVALID_BODY_MESSAGE,
            issues: [{ path: "", message: "JSON malformado" }],
          },
        },
      };
    case "entity.too.large":
      return {
        status: 413,
        body: { error: { code: "PAYLOAD_TOO_LARGE", message: `Corpo do pedido acima de ${BODY_LIMIT_KB} kb.` } },
      };
  }
  if (error instanceof OriginNotAllowedError) {
    return { status: 403, body: { error: { code: "ORIGIN_NOT_ALLOWED", message: error.message } } };
  }
  if (error instanceof UnknownStrategyError) {
    return {
      status: 422,
      body: {
        error: {
          code: "UNKNOWN_STRATEGY",
          message: error.message,
          strategy: error.strategy,
          validStrategies: [...error.validStrategies],
        },
      },
    };
  }
  if (error instanceof ConversationNotFoundError) {
    return {
      status: 404,
      body: {
        error: { code: "CONVERSATION_NOT_FOUND", message: error.message, conversationId: error.conversationId },
      },
    };
  }
  if (error instanceof RequestNotFoundError || isUndecodableUrl(error)) {
    const { code, message } = new RequestNotFoundError();
    return { status: 404, body: { error: { code, message } } };
  }
  if (error instanceof ExecutionTimeoutError) {
    return {
      status: 504,
      body: { error: { code: "TIMEOUT", message: error.message, timeoutSeconds: error.timeoutMs / 1000 } },
    };
  }
  if (error instanceof ModelUnavailableError) {
    const { code, message, models, toolsExecuted } = error;
    return { status: 503, body: { error: { code, message, models: [...models], toolsExecuted: [...toolsExecuted] } } };
  }
  if (error instanceof RouteNotFoundError) {
    return { status: 404, body: { error: { code: "NOT_FOUND", message: error.message } } };
  }
  // Qualquer outro erro (defeito, base fora do ar, resposta fora do contrato): nada do original sai.
  return { status: 500, body: { error: { code: "INTERNAL", message: INTERNAL_MESSAGE } } };
}
