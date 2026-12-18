// O subconjunto do A2A 1.0 (binding JSON-RPC) que o ops-pilot aceita e devolve (021, contracts/a2a.md e data-model.md).
// Escrito com zod, sem o SDK (research R2): cada campo aceito está à vista, numa fronteira com autenticação. Controller: nada aqui
// conhece o agente nem o store.
import { z } from "zod";
import { MESSAGE_MAX } from "../schemas.ts";

/** A única versão do protocolo atendida (research R1). */
export const A2A_VERSION = "1.0";

/** Códigos JSON-RPC (contracts/a2a.md, "Erros"). Os de ocupado e limite ficam fora da faixa do protocolo (research R8). */
export const CODES = Object.freeze({
  PARSE: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL: -32603,
  UNAUTHENTICATED: -32000,
  TASK_NOT_FOUND: -32001,
  NOT_CANCELABLE: -32002,
  PUSH_NOT_SUPPORTED: -32003,
  UNSUPPORTED: -32004,
  CONTENT_TYPE: -32005,
  EXTENDED_CARD: -32007,
  VERSION: -32009,
  BUSY: -31001,
  RATE_LIMITED: -31002,
});

export interface FieldViolation {
  field: string;
  description: string;
}

/**
 * Um pedido recusado pelo protocolo, antes de existir tarefa. A mensagem é sempre fixa: nunca repete a chave, o texto da
 * mensagem nem um erro interno.
 */
export class A2aError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly http: number = 200,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = "A2aError";
  }

  static parse = () => new A2aError(CODES.PARSE, "Corpo que não é JSON.", 400);
  static invalidRequest = (http = 400) => new A2aError(CODES.INVALID_REQUEST, "Pedido JSON-RPC inválido.", http);
  static methodNotFound = () => new A2aError(CODES.METHOD_NOT_FOUND, "Método não encontrado.");
  static invalidParams = (violations: FieldViolation[]) =>
    new A2aError(CODES.INVALID_PARAMS, "Parâmetros inválidos.", 200, [
      { "@type": "type.googleapis.com/google.rpc.BadRequest", fieldViolations: violations },
    ]);
  static unknownContext = () => A2aError.invalidParams([{ field: "message.contextId", description: "contextId desconhecido" }]);
  static internal = () => new A2aError(CODES.INTERNAL, "Erro interno.");
  static unauthenticated = () => new A2aError(CODES.UNAUTHENTICATED, "Não autenticado.", 401);
  static taskNotFound = () => new A2aError(CODES.TASK_NOT_FOUND, "Tarefa não encontrada.");
  static notCancelable = () => new A2aError(CODES.NOT_CANCELABLE, "As tarefas do ops-pilot já terminam concluídas ou com falha.");
  static pushNotSupported = () => new A2aError(CODES.PUSH_NOT_SUPPORTED, "Notificações por push não são suportadas.");
  static unsupported = (what: string) => new A2aError(CODES.UNSUPPORTED, `Operação não suportada: ${what}.`);
  static contentType = () =>
    new A2aError(CODES.CONTENT_TYPE, "Só partes de texto são aceitas, e a saída é text/markdown ou text/plain.");
  static extendedCard = () => new A2aError(CODES.EXTENDED_CARD, "Não há cartão estendido.");
  static version = () => new A2aError(CODES.VERSION, `Versão do protocolo não suportada; use A2A-Version: ${A2A_VERSION}.`);
  static busy = () => new A2aError(CODES.BUSY, "Já há uma tarefa deste cliente em andamento.", 429);
  static rateLimited = (retryAfterSeconds: number) =>
    new A2aError(CODES.RATE_LIMITED, "Limite de tarefas por hora atingido.", 429, { retryAfterSeconds });
}

export const JsonRpcId = z.union([z.string(), z.number(), z.null()]);
export type JsonRpcId = z.infer<typeof JsonRpcId>;

export const JsonRpcRequest = z.object({
  jsonrpc: z.literal("2.0"),
  /** Ausente (notificação): respondido com `id: null`. */
  id: JsonRpcId.optional(),
  method: z.string().min(1),
  params: z.unknown().optional(),
});

export const JsonRpcError = z.object({
  jsonrpc: z.literal("2.0"),
  id: JsonRpcId,
  error: z.object({ code: z.int(), message: z.string().min(1), data: z.unknown().optional() }),
});
export type JsonRpcError = z.infer<typeof JsonRpcError>;

export function errorBody(id: JsonRpcId, error: A2aError): JsonRpcError {
  return JsonRpcError.parse({
    jsonrpc: "2.0",
    id,
    error: { code: error.code, message: error.message, ...(error.data === undefined ? {} : { data: error.data }) },
  });
}

// ---------------------------------------------------------------------------------------------
// Entrada
// ---------------------------------------------------------------------------------------------

const NON_TEXT = ["raw", "url", "data"] as const;
const OUTPUT_MODES = ["text/markdown", "text/plain"];

const IncomingMessage = z.looseObject({
  messageId: z.string().trim().min(1).max(128),
  role: z.literal("ROLE_USER", { error: "só ROLE_USER" }),
  /** A forma de cada parte é conferida depois: uma parte que não é texto é -32005, não -32602. */
  parts: z.array(z.looseObject({})).min(1).max(20),
  contextId: z.string().trim().min(1).optional(),
  taskId: z.string().min(1).optional(),
});

const SendMessageParams = z.looseObject({
  message: IncomingMessage,
  configuration: z
    .looseObject({
      acceptedOutputModes: z.array(z.string()).optional(),
      historyLength: z.int().min(0).optional(),
      returnImmediately: z.boolean().optional(),
      taskPushNotificationConfig: z.unknown().optional(),
    })
    .optional(),
});

const GetTaskParams = z.looseObject({ id: z.string().min(1), historyLength: z.int().min(0).optional() });

const violations = (error: z.ZodError): FieldViolation[] =>
  error.issues.map((issue) => ({ field: issue.path.join("."), description: issue.message }));

function parseParams<S extends z.ZodType>(schema: S, params: unknown): z.infer<S> {
  const parsed = schema.safeParse(params ?? {});
  if (!parsed.success) throw A2aError.invalidParams(violations(parsed.error));
  return parsed.data;
}

export interface IncomingTask {
  messageId: string;
  /** As partes de texto juntas, aparadas. */
  text: string;
  contextId?: string;
}

/** `SendMessage` → o que a execução precisa (data-model.md, "Mensagem recebida"). @throws A2aError */
export function readSendMessage(params: unknown): IncomingTask {
  const { message, configuration } = parseParams(SendMessageParams, params);
  if (message.parts.some((part) => NON_TEXT.some((key) => key in part))) throw A2aError.contentType();
  if (configuration?.taskPushNotificationConfig !== undefined) throw A2aError.pushNotSupported();
  if (configuration?.returnImmediately === true) throw A2aError.unsupported("returnImmediately");
  if (message.taskId !== undefined) throw A2aError.unsupported("mensagem para uma tarefa já terminada");
  const modes = configuration?.acceptedOutputModes;
  if (modes !== undefined && !modes.some((mode) => OUTPUT_MODES.includes(mode))) throw A2aError.contentType();

  const texts = message.parts.map((part) => part.text);
  const bad = texts.findIndex((text) => typeof text !== "string");
  if (bad >= 0) throw A2aError.invalidParams([{ field: `message.parts.${bad}.text`, description: "obrigatório (texto)" }]);
  const text = (texts as string[]).join("\n\n").trim();
  if (text.length === 0 || text.length > MESSAGE_MAX) {
    throw A2aError.invalidParams([{ field: "message.parts", description: `o texto deve ter de 1 a ${MESSAGE_MAX} caracteres` }]);
  }
  return { messageId: message.messageId, text, ...(message.contextId === undefined ? {} : { contextId: message.contextId }) };
}

/** `GetTask` → o id. `historyLength` é aceito e ignorado (research R7). @throws A2aError */
export function readGetTask(params: unknown): { id: string } {
  return { id: parseParams(GetTaskParams, params).id };
}

// ---------------------------------------------------------------------------------------------
// Saída
// ---------------------------------------------------------------------------------------------

const TextPart = z.object({ text: z.string(), mediaType: z.string().optional() });

export const AgentMessage = z.object({
  messageId: z.string().min(1),
  role: z.literal("ROLE_AGENT"),
  parts: z.array(TextPart).min(1),
});

/** Só os dois estados terminais que o ops-pilot produz (research R7). */
export const TaskState = z.enum(["TASK_STATE_COMPLETED", "TASK_STATE_FAILED"]);

export const Task = z.object({
  id: z.string().min(1),
  contextId: z.string().min(1).optional(),
  status: z.object({ state: TaskState, timestamp: z.iso.datetime(), message: AgentMessage.optional() }),
  artifacts: z
    .array(z.object({ artifactId: z.string().min(1), name: z.string().min(1), parts: z.array(TextPart).min(1) }))
    .optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export type Task = z.infer<typeof Task>;

export const AgentCard = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  version: z.string().min(1),
  supportedInterfaces: z
    .array(z.object({ url: z.url(), protocolBinding: z.literal("JSONRPC"), protocolVersion: z.literal(A2A_VERSION) }))
    .min(1),
  capabilities: z.object({ streaming: z.literal(false), pushNotifications: z.literal(false), extendedAgentCard: z.literal(false) }),
  defaultInputModes: z.array(z.string()).min(1),
  defaultOutputModes: z.array(z.string()).min(1),
  skills: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        description: z.string().min(1),
        tags: z.array(z.string()).min(1),
        examples: z.array(z.string()).optional(),
      }),
    )
    .min(1),
  securitySchemes: z.record(z.string(), z.object({ httpAuthSecurityScheme: z.object({ scheme: z.literal("Bearer") }) })),
  securityRequirements: z.array(z.object({ schemes: z.record(z.string(), z.object({ list: z.array(z.string()) })) })),
});
export type AgentCard = z.infer<typeof AgentCard>;
