// As rotas do A2A (021, contracts/a2a.md): o cartão e o POST /a2a. Montadas por createApp só com clientes configurados, antes
// do parser de JSON do /chat: a chave é conferida antes de o corpo ser lido, e os erros saem em JSON-RPC.
// Controller: valida, confere a posse e a permissão, executa pelo mesmo caminho do /chat (`execute`) e traduz.
import type { StructuredToolInterface } from "@langchain/core/tools";
import express, { Router, type ErrorRequestHandler, type RequestHandler, type Response } from "express";
import type { A2aClient, A2aConfig } from "../../config/env.ts";
import { ConversationNotFoundError, RequestNotFoundError } from "../../domain/errors.ts";
import { failureType } from "../../agents/failure.ts";
import { codePositions, type A2aRefusal, type Log } from "../../obs/events.ts";
import { withRequestId } from "../../obs/request-context.ts";
import type { RequestStore } from "../../store/request-store.ts";
import { ClientClosedError, toHttpError } from "../errors.ts";
import { newExchange, type Exchange, type Run } from "../exchange.ts";
import { BODY_LIMIT_KB, type ChatResponse } from "../schemas.ts";
import { admit, EMPTY_ADMISSION, release } from "./admission.ts";
import { authenticate } from "./auth.ts";
import { agentCard } from "./card.ts";
import {
  A2A_VERSION,
  A2aError,
  CODES,
  errorBody,
  JsonRpcRequest,
  readGetTask,
  readSendMessage,
  Task,
  type JsonRpcId,
} from "./protocol.ts";
import { completedTask, failedTask, taskFromRecord } from "./task.ts";
import { WRITE_TOOL_NAMES } from "../../agents/tools.ts";

export const CARD_PATH = "/.well-known/agent-card.json";
export const A2A_PATH = "/a2a";

export interface A2aRoutesOptions {
  config: A2aConfig;
  version: string;
  /** O relógio da admissão (ms); só os testes o trocam. */
  now?: (() => number) | undefined;
  /** As ferramentas do servidor, antes do filtro de permissão. */
  tools: StructuredToolInterface[];
  requests: RequestStore;
  log: Log;
  execute(res: Response, exchange: Exchange, run: Run): Promise<ChatResponse>;
  recordFailure(exchange: Exchange, error: unknown, refused: { status: number; code: string | null }): Promise<void>;
}

/** Os métodos da 1.0 que o ops-pilot conhece e não atende, com o erro de cada um (contracts/a2a.md, "Erros"). */
const REFUSED_METHODS: Readonly<Record<string, () => A2aError>> = {
  CancelTask: A2aError.notCancelable,
  SendStreamingMessage: () => A2aError.unsupported("streaming"),
  SubscribeToTask: () => A2aError.unsupported("streaming"),
  ListTasks: () => A2aError.unsupported("ListTasks"),
  CreateTaskPushNotificationConfig: A2aError.pushNotSupported,
  GetTaskPushNotificationConfig: A2aError.pushNotSupported,
  ListTaskPushNotificationConfigs: A2aError.pushNotSupported,
  DeleteTaskPushNotificationConfig: A2aError.pushNotSupported,
  GetExtendedAgentCard: A2aError.extendedCard,
};

/** O motivo no log de cada recusa. A tarefa não encontrada é uma resposta, e não uma recusa. */
function refusalOf(code: number): A2aRefusal | null {
  switch (code) {
    case CODES.UNAUTHENTICATED:
      return "unauthenticated";
    case CODES.VERSION:
      return "version";
    case CODES.BUSY:
      return "busy";
    case CODES.RATE_LIMITED:
      return "rate_limited";
    case CODES.TASK_NOT_FOUND:
      return null;
    case CODES.METHOD_NOT_FOUND:
    case CODES.NOT_CANCELABLE:
    case CODES.UNSUPPORTED:
    case CODES.PUSH_NOT_SUPPORTED:
    case CODES.EXTENDED_CARD:
      return "unsupported";
    case CODES.INTERNAL:
      return null;
    default:
      return "invalid";
  }
}

/** A linha que diz ao modelo quem pede e o que pode (research R6). O nome tem formato restrito (A2aClient.name). */
export function prefaceFor({ name, permission }: A2aClient): string {
  return permission === "read"
    ? `Pedido do agente externo "${name}" pelo A2A, com permissão só de leitura: não há ferramentas para abrir nem ` +
        "resolver incidentes. Se ele pedir uma ação, diga que esta credencial não pode agir e descreva o que seria feito."
    : `Pedido do agente externo "${name}" pelo A2A.`;
}

/** As ferramentas de um cliente: sem as de escrita, para quem só lê (research R5). */
export const toolsFor = (permission: A2aClient["permission"], tools: readonly StructuredToolInterface[]) =>
  permission === "read" ? tools.filter((t) => !WRITE_TOOL_NAMES.includes(t.name)) : [...tools];

interface Locals {
  a2aClient?: A2aClient;
}
const clientOf = (res: Response): A2aClient => (res.locals as Locals).a2aClient!;

export function a2aRoutes(options: A2aRoutesOptions): Router {
  const { config, version, requests, log, execute, recordFailure, tools, now = Date.now } = options;
  const card = agentCard(config, version);
  // Em memória, por processo: admit e release são síncronos, então duas tarefas nunca passam juntas pela mesma vaga.
  let admission = EMPTY_ADMISSION;
  const router = Router();

  router.get(CARD_PATH, (_req, res) => {
    res.set("Cache-Control", "public, max-age=300").json(card);
  });

  /** Responde um erro do protocolo, com o status HTTP e o `Retry-After` do limite. */
  function refuse(res: Response, id: JsonRpcId, error: A2aError, client?: string): void {
    const reason = refusalOf(error.code);
    if (reason !== null) log({ event: "a2a.refused", reason, client });
    if (error.code === CODES.UNAUTHENTICATED) res.set("WWW-Authenticate", 'Bearer realm="opspilot"');
    const retry = (error.data as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
    if (error.code === CODES.RATE_LIMITED && retry !== undefined) res.set("Retry-After", String(retry));
    res.status(error.http).json(errorBody(id, error));
  }

  // Antes de ler o corpo: sem chave válida, nada da mensagem é lido (research R4).
  const authenticated: RequestHandler = (req, res, next) => {
    const client = authenticate(req.get("authorization"), config.clients);
    if (client === null) return refuse(res, null, A2aError.unauthenticated());
    (res.locals as Locals).a2aClient = client;
    next();
  };

  const respond = (res: Response, id: JsonRpcId, task: Task) => {
    res.status(200).json({ jsonrpc: "2.0", id, result: { task: Task.parse(task) } });
  };

  async function sendMessage(res: Response, id: JsonRpcId, params: unknown, exchange: Exchange): Promise<void> {
    const client = clientOf(res);
    const incoming = readSendMessage(params);
    // A mesma mensagem de novo: a tarefa registrada, sem executar nem contar no limite (research R9).
    const previous = await requests.findByMessage(client.name, incoming.messageId);
    if (previous !== null) {
      log({ event: "a2a.replayed", client: client.name });
      return respond(res, id, taskFromRecord(await requests.loadFor(client.name, previous)));
    }
    // Só o contexto do próprio cliente; o inexistente, o de outro e o do /chat recebem a mesma recusa (research R10).
    if (incoming.contextId !== undefined && !(await requests.ownsContext(client.name, incoming.contextId))) {
      throw A2aError.unknownContext();
    }
    // Uma por vez e um limite por hora (research R12): recusada aqui, a tarefa não chama o modelo nem é registrada.
    const admitted = admit(admission, client.name, now(), config.tasksPerHour);
    if (!admitted.ok) {
      throw admitted.reason === "busy" ? A2aError.busy() : A2aError.rateLimited(admitted.retryAfterSeconds);
    }
    admission = admitted.state;
    try {
      await runTask(res, id, client, incoming, exchange);
    } finally {
      admission = release(admission, client.name);
    }
  }

  async function runTask(
    res: Response,
    id: JsonRpcId,
    client: A2aClient,
    incoming: ReturnType<typeof readSendMessage>,
    exchange: Exchange,
  ): Promise<void> {
    const origin = { client: client.name, messageId: incoming.messageId };
    const run: Run = {
      message: incoming.text,
      conversationId: incoming.contextId,
      reflect: false,
      tools: toolsFor(client.permission, tools),
      preface: prefaceFor(client),
      origin,
    };

    let body: ChatResponse;
    try {
      body = await withRequestId(exchange.id, () => {
        log({ event: "request.start", client: client.name });
        return execute(res, exchange, run);
      });
    } catch (error) {
      if (error instanceof ConversationNotFoundError) {
        // O contexto era do cliente, mas a conversa nunca foi gravada (a primeira tarefa falhou): o mesmo -32602 (research R10).
        await withRequestId(exchange.id, () => recordFailure(exchange, error, { status: 404, code: error.code }));
        throw A2aError.unknownContext();
      }
      const { status, body: failure } = toHttpError(error);
      await withRequestId(exchange.id, () => recordFailure(exchange, error, { status, code: failure.error.code }));
      if (error instanceof ClientClosedError || res.destroyed || res.headersSent) return;
      if (status < 500) throw A2aError.internal();
      const conversationId = exchange.execution?.progress.conversationId ?? null;
      return respond(res, id, failedTask(exchange.id, conversationId, error, new Date()));
    }
    respond(res, id, completedTask(body, new Date()));
  }

  async function getTask(res: Response, id: JsonRpcId, params: unknown): Promise<void> {
    const { id: taskId } = readGetTask(params);
    try {
      respond(res, id, taskFromRecord(await requests.loadFor(clientOf(res).name, taskId)));
    } catch (error) {
      if (error instanceof RequestNotFoundError) throw A2aError.taskNotFound();
      throw error;
    }
  }

  const handle: RequestHandler = async (req, res) => {
    const exchange = newExchange();
    res.set("X-Request-Id", exchange.id);
    const client = clientOf(res).name;
    const envelope = JsonRpcRequest.safeParse(req.body);
    if (!envelope.success) return refuse(res, null, A2aError.invalidRequest(), client);
    const { id = null, method, params } = envelope.data;
    const version = req.get("a2a-version") ?? (typeof req.query["A2A-Version"] === "string" ? req.query["A2A-Version"] : undefined);
    try {
      if (version?.trim() !== A2A_VERSION) throw A2aError.version();
      if (method === "SendMessage") return await sendMessage(res, id, params, exchange);
      if (method === "GetTask") return await getTask(res, id, params);
      throw (REFUSED_METHODS[method] ?? A2aError.methodNotFound)();
    } catch (error) {
      if (!(error instanceof A2aError)) {
        log({ event: "internal.error", failure: failureType(error), at: codePositions(error) });
        error = A2aError.internal();
      }
      if (res.headersSent || res.destroyed) return;
      refuse(res, id, error as A2aError, client);
    }
  };

  // Os erros do parser (JSON malformado, corpo grande demais) também saem em JSON-RPC.
  const protocolErrors: ErrorRequestHandler = (error, _req, res, _next) => {
    const type = (error as { type?: unknown }).type;
    const translated =
      type === "entity.parse.failed"
        ? A2aError.parse()
        : type === "entity.too.large"
          ? A2aError.invalidRequest(413)
          : (log({ event: "internal.error", failure: failureType(error), at: codePositions(error) }), A2aError.internal());
    if (res.headersSent) return;
    refuse(res, null, translated, (res.locals as Locals).a2aClient?.name);
  };

  // `strict: false`: um JSON válido que não é objeto é pedido inválido (-32600), e não JSON malformado (-32700).
  router.post(A2A_PATH, authenticated, express.json({ limit: `${BODY_LIMIT_KB}kb`, strict: false }), handle);
  router.use(A2A_PATH, protocolErrors);
  return router;
}
