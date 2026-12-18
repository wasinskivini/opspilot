// Contrato do registro dos pedidos do /chat (specs/015-request-trace/contracts/request-store.md).
// O Model não conhece os tipos de evento nem as métricas do agente: guarda os eventos pela forma (`node`, `type` e o resto).
import { z } from "zod";

export const RequestOutcome = z.enum(["completed", "failed", "client_closed"]);
export type RequestOutcome = z.infer<typeof RequestOutcome>;

/** Contagens por fonte e o que foi cortado: lidas inteiras, por isso guardadas em JSON. */
const Counts = z.record(z.string(), z.union([z.number(), z.boolean()]));

const RequestMetrics = z.object({
  llmCalls: z.number().int().min(0),
  latencyMs: z.number().min(0),
  historyMessages: z.number().int().min(0),
  /** `null` quando o provedor não informa. */
  promptTokens: z.number().int().min(1).nullable(),
  modelUsed: z.string().min(1),
  contextBreakdown: Counts,
  contextCuts: Counts,
});

const StoredEvent = z.looseObject({ node: z.string().min(1), type: z.string().min(1) });

/** Um pedido e o seu trace, como data-model.md descreve. */
export const RequestRecord = z
  .object({
    id: z.uuid(),
    startedAt: z.iso.datetime(),
    durationMs: z.number().min(0),
    outcome: RequestOutcome,
    /** `null` só se o cliente saiu: ninguém recebeu um status. */
    status: z.number().int().nullable(),
    errorCode: z.string().min(1).nullable(),
    conversationId: z.string().min(1).nullable(),
    userId: z.string().min(1).nullable(),
    message: z.string(),
    /** `null` se o pedido acabou antes de o roteador decidir. */
    route: z.string().min(1).nullable(),
    stoppedBy: z.string().min(1).nullable(),
    /** O cliente do A2A (021); `null` num pedido do /chat. Vem junto com `messageId`. */
    client: z.string().min(1).nullable(),
    /** O `messageId` da mensagem do A2A, para a idempotência (021, research R9). */
    messageId: z.string().min(1).nullable(),
    /** `null` se a estratégia não devolveu resultado. */
    metrics: RequestMetrics.nullable(),
    events: z.array(StoredEvent),
  })
  .superRefine(({ outcome, status, errorCode, stoppedBy, metrics, client, messageId }, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if ((status === null) !== (outcome === "client_closed")) issue("status", "null só em client_closed, e sempre nele");
    if ((errorCode !== null) !== (outcome === "failed")) issue("errorCode", "presente só em failed, e sempre nele");
    if ((stoppedBy === null) !== (metrics === null)) issue("metrics", "stoppedBy e metrics vêm juntos");
    if ((client === null) !== (messageId === null)) issue("messageId", "client e messageId vêm juntos");
  });
export type RequestRecord = z.infer<typeof RequestRecord>;

/** O que as estatísticas usam de um pedido (016). Sem textos da conversa. */
export const RequestFacts = z.object({
  route: z.string().nullable(),
  /** O que respondeu por último; `null` se a estratégia não devolveu resultado. */
  model: z.string().nullable(),
  /** O modelo principal, se o pedido trocou para a reserva. */
  switchedFrom: z.string().nullable(),
  outcome: RequestOutcome,
  durationMs: z.number().min(0),
  promptTokens: z.number().int().nullable(),
  /** O cliente do A2A; `null` no /chat (021). */
  client: z.string().nullable(),
});
export type RequestFacts = z.infer<typeof RequestFacts>;

export interface RequestStore {
  /** Guarda o pedido e os eventos numa transação. @throws se o id já existir ou a base falhar; nada fica gravado */
  save(record: RequestRecord): Promise<void>;
  /** Eventos na ordem de `seq`. @throws RequestNotFoundError */
  load(id: string): Promise<RequestRecord>;
  /** Como `load`, só se o pedido veio deste cliente do A2A (021). @throws RequestNotFoundError, também se for de outro */
  loadFor(client: string, id: string): Promise<RequestRecord>;
  /** O id do pedido que este cliente fez com esta mensagem, ou `null` (021, research R9). */
  findByMessage(client: string, messageId: string): Promise<string | null>;
  /** Se este cliente tem algum pedido nesta conversa (021, research R10). */
  ownsContext(client: string, conversationId: string): Promise<boolean>;
  /** Os pedidos que começaram a partir de `from` (ISO 8601, UTC), do mais antigo para o mais novo. */
  listSince(from: string): Promise<RequestFacts[]>;
}
