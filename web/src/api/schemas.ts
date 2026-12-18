// O que a tela aceita da API, com zod (constituição III). Schemas próprios: os do servidor trariam o LangChain para o navegador.
// `contract.test.ts` compara os dois (017, research R3). Tolerantes: um campo, um evento ou um código novo não quebra a tela.
import { z } from "zod";

const text = z.string();
const node = { node: text };

const KNOWN = {
  summarize: z.object({ type: z.literal("summarize"), ...node, messages: z.number(), summary: text, promptTokens: z.number().nullable() }),
  route: z.object({ type: z.literal("route"), ...node, route: text, reason: text, source: text, failure: text.optional() }),
  fallback: z.object({ type: z.literal("fallback"), ...node, from: text, to: text, failure: text, attempts: z.number() }),
  thought: z.object({ type: z.literal("thought"), ...node, text }),
  action: z.object({ type: z.literal("action"), ...node, tool: text, args: z.record(text, z.unknown()) }),
  observation: z.object({ type: z.literal("observation"), ...node, tool: text, result: z.unknown().optional(), error: text.optional() }),
  plan: z.object({ type: z.literal("plan"), ...node, steps: z.array(text) }),
  critique: z.object({
    type: z.literal("critique"),
    ...node,
    text,
    decision: text.optional(),
    verdict: text.optional(),
    remainingSteps: z.array(text),
  }),
  answer: z.object({ type: z.literal("answer"), ...node, text }),
  // Modo equipe (020): `to` é texto livre, para um destino novo não esconder a passagem.
  handoff: z.object({ type: z.literal("handoff"), ...node, turn: z.number(), to: text, brief: text, failure: text.optional() }),
};

type KnownType = keyof typeof KNOWN;
export const TRACE_TYPES = Object.keys(KNOWN) as KnownType[];
export type KnownEvent = { [T in KnownType]: z.infer<(typeof KNOWN)[T]> }[KnownType];
/** Um tipo que a tela não conhece, ou um conhecido fora do formato: aparece de forma genérica. */
export interface UnknownEvent {
  type: "unknown";
  name: string;
  node: string | null;
  raw: unknown;
}
export type TraceItem = KnownEvent | UnknownEvent;

const isKnown = (type: unknown): type is KnownType => typeof type === "string" && Object.hasOwn(KNOWN, type);
const textOr = <T>(value: unknown, other: T) => (typeof value === "string" ? value : other);

function toTraceItem(raw: unknown): TraceItem {
  const { type, node } = (typeof raw === "object" && raw !== null ? raw : {}) as { type?: unknown; node?: unknown };
  const parsed = isKnown(type) ? KNOWN[type].safeParse(raw) : undefined;
  if (parsed?.success) return parsed.data;
  return { type: "unknown", name: textOr(type, "evento sem tipo"), node: textOr(node, null), raw };
}
export const TraceItem = z.unknown().transform(toTraceItem);

/** Resposta 200 do `/chat`. */
export const ChatReply = z.object({
  requestId: text,
  conversationId: text,
  answer: text,
  stoppedBy: text,
  trace: z.array(TraceItem),
});

/** Resposta 202: uma ação espera a decisão da pessoa (contracts/approval.md). O servidor só a manda a partir da feature de aprovação. */
export const PendingReply = z.object({
  requestId: text,
  conversationId: text.nullable(),
  pending: z.object({ approvalId: text.min(1), action: text.min(1), args: z.record(text, z.unknown()) }),
});

/** Do `GET /requests/:id`, só o que a tela usa. */
export const RequestRecord = z.object({ requestId: text, trace: z.array(TraceItem) });

/** Códigos de `ErrorBody`, do servidor. */
export const SERVER_CODES = [
  "INVALID_BODY",
  "INVALID_QUERY",
  "PAYLOAD_TOO_LARGE",
  "UNKNOWN_STRATEGY",
  "NOT_FOUND",
  "ORIGIN_NOT_ALLOWED",
  "REQUEST_NOT_FOUND",
  "CONVERSATION_NOT_FOUND",
  "TIMEOUT",
  "MODEL_UNAVAILABLE",
  "INTERNAL",
] as const;
/** Do contrato de aprovação, que o servidor só cumpre na feature de aprovação. */
export const PLANNED_CODES: readonly string[] = ["APPROVAL_NOT_FOUND", "APPROVAL_ALREADY_DECIDED"];

export const Decision = z.enum(["approve", "deny"]);
export type Decision = z.infer<typeof Decision>;

const Issue = z.object({ path: text, message: text });
export type Issue = z.infer<typeof Issue>;

/** Um detalhe fora do formato é ignorado: o código basta para explicar o erro. */
const detail = <S extends z.ZodType>(schema: S) => schema.optional().catch(undefined);

export const ApiError = z.object({
  requestId: detail(text),
  error: z.object({
    code: text,
    message: text,
    issues: detail(z.array(Issue)),
    toolsExecuted: detail(z.array(text)),
    timeoutSeconds: detail(z.number()),
    /** Num 409 de aprovação: a decisão que valeu. */
    decision: detail(Decision),
  }),
});
