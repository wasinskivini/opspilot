// Contrato HTTP do POST /chat (003, 007, 008 e 010 a 014, contracts/http-chat.md e data-model.md) e do GET /requests/:id (015,
// contracts/http.md) e do GET /stats (016, contracts/http.md). Tudo validado com zod na fronteira (constituição III): o pedido ao entrar, a resposta e os erros ao sair.
import { z } from "zod";
import { Metrics, RunResult } from "../agents/strategy.ts";
import { LITERAL_LIMIT } from "../agents/summary.ts";
import { ContextCuts } from "../context/context-builder.ts";
import { ContextBreakdown } from "../context/tokens.ts";
import { UserId } from "../domain/schemas.ts";
import { ChatTraceEvent } from "../graph/trace.ts";
import { DEFAULT_SINCE, SINCE } from "../stats/request-stats.ts";
import { RequestOutcome } from "../store/request-store.ts";

export const MESSAGE_MAX = 4000;
/** Limite do corpo aceito pelo parser de JSON. */
export const BODY_LIMIT_KB = 100;
export const BODY_NOT_OBJECT = "o corpo deve ser um objeto JSON (Content-Type: application/json)";
export const UNKNOWN_FIELD = "campo desconhecido";

/** Corpo do pedido. Estrito: um campo digitado errado (`stratgy`) não cai no padrão. */
export const ChatRequest = z.strictObject(
  {
    message: z
      .string({ error: "obrigatória (texto)" })
      .trim()
      .min(1, { error: "não pode ser vazia" })
      .max(MESSAGE_MAX, { error: `até ${MESSAGE_MAX} caracteres` }),
    /** Ausente: o roteador escolhe (013). Presente: vale esta, sem roteador. */
    strategy: z
      .string({ error: "deve ser texto (nome da estratégia)" })
      .trim()
      .min(1, { error: "não pode ser vazia" })
      .optional(),
    reflect: z.boolean({ error: "deve ser booleano (true ou false)" }).default(false),
    /** Opaco para o cliente: um texto que não seja de uma conversa é 404, não 400 (007, research R7). */
    conversationId: z
      .string({ error: "deve ser texto (id devolvido por uma resposta anterior)" })
      .trim()
      .min(1, { error: "não pode ser vazio" })
      .optional(),
    /** Quem está falando, para a memória (008). Declarado pelo cliente: não há autenticação. */
    userId: UserId.optional(),
  },
  { error: (issue) => (issue.code === "unrecognized_keys" ? UNKNOWN_FIELD : BODY_NOT_OBJECT) },
);
export type ChatRequest = z.infer<typeof ChatRequest>;

/** Resposta 200: o resultado de execução das features 001/002, mais a conversa (007) e o que veio depois. */
export const ChatResponse = RunResult.extend({
  /** O mesmo do cabeçalho `X-Request-Id`: reabre o pedido em GET /requests/:id (015). */
  requestId: z.uuid(),
  conversationId: z.string().min(1),
  /** A rota efetiva, escolhida pelo roteador, pelo cliente ou a padrão por falha (013). */
  strategy: z.string().min(1),
  /** `summarize` (011) quando há, `route` (013) e os da execução, todos com o `node` que os produziu. */
  trace: z.array(ChatTraceEvent),
  metrics: Metrics.extend({
    /** Mensagens anteriores que foram no pedido, depois dos cortes; as cobertas pelo resumo não contam (011 e 012). */
    historyMessages: z.number().int().min(0).max(LITERAL_LIMIT),
    /** Real, informado pelo provedor; `null` quando ele não informa (feature 010). */
    promptTokens: z.number().int().min(1).nullable(),
    /** Estimativa por fonte, nas mesmas chamadas. */
    contextBreakdown: ContextBreakdown,
    /** O que ficou de fora por orçamento (feature 012). */
    contextCuts: ContextCuts,
    /** Id do modelo que produziu a resposta final: o principal ou a reserva (feature 014). */
    modelUsed: z.string().min(1),
  }),
});
export type ChatResponse = z.infer<typeof ChatResponse>;

/** Resposta 200 do GET /requests/:id: o registro do pedido e o trace. O que o pedido não chegou a ter vem `null`. */
export const RequestResponse = z.object({
  requestId: z.uuid(),
  startedAt: z.iso.datetime(),
  durationMs: z.number().min(0),
  outcome: RequestOutcome,
  status: z.number().int().nullable(),
  errorCode: z.string().min(1).nullable(),
  conversationId: z.string().min(1).nullable(),
  userId: z.string().min(1).nullable(),
  /** O cliente do A2A que fez a tarefa (021); `null` num pedido do /chat. */
  client: z.string().min(1).nullable(),
  message: z.string(),
  strategy: z.string().min(1).nullable(),
  stoppedBy: RunResult.shape.stoppedBy.nullable(),
  metrics: ChatResponse.shape.metrics.nullable(),
  trace: ChatResponse.shape.trace,
});
export type RequestResponse = z.infer<typeof RequestResponse>;

/** Parâmetros do GET /stats. Estrito: um nome digitado errado não cai no padrão. */
export const StatsQuery = z.strictObject({
  since: z
    .string({ error: "use um só" })
    .regex(SINCE, { error: "use um inteiro de 1 a 99999 seguido de m, h ou d (ex.: 24h)" })
    .default(DEFAULT_SINCE),
});

const summaryShape = {
  total: z.number().int().min(0),
  errors: z.number().int().min(0),
  promptTokens: z.number().int().min(0).nullable(),
  costUsd: z.number().min(0).nullable(),
  durationMs: z.object({ p50: z.number().min(0).nullable(), p95: z.number().min(0).nullable() }),
  unknown: z.object({ promptTokens: z.number().int().min(0), costUsd: z.number().int().min(0) }),
};

/** Resposta 200 do GET /stats. Um valor que não se conhece é `null`, e `unknown` conta os pedidos fora de cada soma. */
export const StatsResponse = z.object({
  since: z.string(),
  from: z.iso.datetime(),
  ...summaryShape,
  byRoute: z.array(z.object({ route: z.string().nullable(), ...summaryShape })),
  byModel: z.array(z.object({ model: z.string().nullable(), ...summaryShape })),
  /** 021: sempre `chat` e `a2a`, nesta ordem. */
  byChannel: z.array(z.object({ channel: z.enum(["chat", "a2a"]), ...summaryShape })),
  /** 021: só os clientes do A2A com pedidos na janela. */
  byClient: z.array(z.object({ client: z.string().min(1), ...summaryShape })),
});
export type StatsResponse = z.infer<typeof StatsResponse>;

export const Issue = z.object({
  /** Segmentos unidos por ponto; `""` = o corpo inteiro. */
  path: z.string(),
  message: z.string().min(1),
});
export type Issue = z.infer<typeof Issue>;

const message = z.string().min(1);

/** Formato único de erro: `{ error: { code, message, ...detalhes } }`. `requestId` acompanha só os do /chat (015). */
export const ErrorBody = z.object({
  requestId: z.string().min(1).optional(),
  error: z.discriminatedUnion("code", [
    z.object({ code: z.literal("INVALID_BODY"), message, issues: z.array(Issue).min(1) }),
    z.object({ code: z.literal("INVALID_QUERY"), message, issues: z.array(Issue).min(1) }),
    z.object({ code: z.literal("PAYLOAD_TOO_LARGE"), message }),
    z.object({
      code: z.literal("UNKNOWN_STRATEGY"),
      message,
      strategy: z.string(),
      validStrategies: z.array(z.string()),
    }),
    z.object({ code: z.literal("NOT_FOUND"), message }),
    /** 403: o navegador está numa origem fora da lista (017). */
    z.object({ code: z.literal("ORIGIN_NOT_ALLOWED"), message }),
    z.object({ code: z.literal("REQUEST_NOT_FOUND"), message }),
    z.object({ code: z.literal("CONVERSATION_NOT_FOUND"), message, conversationId: z.string() }),
    z.object({ code: z.literal("TIMEOUT"), message, timeoutSeconds: z.number().positive() }),
    z.object({
      code: z.literal("MODEL_UNAVAILABLE"),
      message,
      models: z.array(z.string()).min(1),
      /** Nomes das ferramentas já executadas no pedido, na ordem: o efeito delas continua valendo (014). */
      toolsExecuted: z.array(z.string()),
    }),
    z.object({ code: z.literal("INTERNAL"), message }),
  ]),
});
export type ErrorBody = z.infer<typeof ErrorBody>;
