// Trace do /chat no grafo de produção (013, research R6, data-model.md "RouteDecision", "RouteEvent" e "ChatTraceEvent").
// Puro: o evento de rota, o `node` de cada evento e a interface do roteador. `TraceEvent` (001/002) não muda, e as
// estratégias não sabem de nada disto.
import type { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import { z } from "zod";
import type { FallbackRecord } from "../agents/model-resilience.ts";
import { SummarizeEvent } from "../agents/summary.ts";
import { TraceEvent } from "../agents/trace.ts";

/** As etapas do grafo que não são estratégias. As estratégias usam o nome da rota. */
export const NODES = { context: "contexto", router: "roteador", response: "resposta" } as const;

export const REASON_MAX = 200;
export const CLIENT_REASON = "pedida no campo strategy";
export const FALLBACK_REASON = "rota padrão: o roteador falhou";

export const RouteSource = z.enum(["router", "client", "fallback"]);
export type RouteSource = z.infer<typeof RouteSource>;

const decisionShape = {
  route: z.string().min(1),
  reason: z.string().min(1).max(REASON_MAX),
  source: RouteSource,
  /** Tipo da falha (`failureType`), nunca a mensagem. Só com `fallback`, e sempre com ele. */
  failure: z.string().min(1).optional(),
};

const failureOnlyWithFallback = (
  decision: { source: RouteSource; failure?: string | undefined },
  ctx: z.RefinementCtx,
): void => {
  if ((decision.failure !== undefined) !== (decision.source === "fallback")) {
    ctx.addIssue({ code: "custom", path: ["failure"], message: "failure vem só com source fallback, e sempre com ele" });
  }
};

export const RouteDecision = z.object(decisionShape).superRefine(failureOnlyWithFallback);
export type RouteDecision = z.infer<typeof RouteDecision>;

const routeEventShape = { type: z.literal("route"), ...decisionShape };
export const RouteEvent = z.object(routeEventShape).superRefine(failureOnlyWithFallback);
export type RouteEvent = z.infer<typeof RouteEvent>;

const node = { node: z.string().min(1) };

/**
 * A troca do modelo principal para a reserva (014), no máximo uma por pedido. Não confundir com `source: "fallback"`, a rota
 * padrão de quando o roteador falha. `node` é a etapa em que a troca aconteceu.
 */
export const FallbackEvent = z.object({
  type: z.literal("fallback"),
  ...node,
  from: z.string().min(1),
  to: z.string().min(1),
  /** Tipo da última falha do principal, nunca a mensagem. */
  failure: z.string().min(1).max(100),
  /** Tentativas feitas no principal. */
  attempts: z.union([z.literal(1), z.literal(2)]),
});

/**
 * Um evento do trace do /chat: os de sempre, o `summarize` (011), o `route` e o `fallback` (014), cada um com a etapa que o
 * produziu.
 */
export const ChatTraceEvent = z
  .discriminatedUnion("type", [
    SummarizeEvent.extend(node),
    z.object({ ...routeEventShape, ...node }),
    FallbackEvent,
    ...TraceEvent.options.map((option) => option.extend(node)),
  ])
  .superRefine((event, ctx) => {
    if (event.type === "route") failureOnlyWithFallback(event, ctx);
  });
export type ChatTraceEvent = z.infer<typeof ChatTraceEvent>;

/** O roteador já decidido, com o custo da decisão. */
export interface RoutingResult extends RouteDecision {
  /** 0 ou 1: uma chamada que falha também conta. */
  llmCalls: number;
  latencyMs: number;
}

/** contracts/router.md. Implementado por `createRouter` (src/graph/router.ts). */
export interface Router {
  /** Nunca lança por falha do modelo: devolve a rota padrão. Lança só o motivo de `signal`, se ele abortar. */
  route(text: string, options: { callbacks?: BaseCallbackHandler[]; signal?: AbortSignal }): Promise<RoutingResult>;
}

/**
 * Pura. O trace do /chat: `summarize` em `contexto`, `route` em `roteador`, os eventos da estratégia com o nome da rota e o
 * último `answer` em `resposta`. Os rascunhos anteriores, como o reprovado pela reflexão, ficam com a rota, e também a
 * crítica que aprova a resposta, que vem depois dela. A troca de modelo (014) é o primeiro evento da etapa em que aconteceu.
 *
 * Serve também ao registro de um pedido que falhou (015): sem `decision`, ele parou antes da rota; com `delivered: false`, o
 * último `answer` fica com a rota, porque ninguém o recebeu.
 */
export function attributeNodes({
  summarize,
  decision,
  events,
  fallback = null,
  delivered = true,
}: {
  summarize: SummarizeEvent | null;
  decision: RouteDecision | null;
  events: readonly TraceEvent[];
  fallback?: FallbackRecord | null;
  delivered?: boolean;
}): ChatTraceEvent[] {
  const final = delivered ? events.findLastIndex((event) => event.type === "answer") : -1;
  const switchedAt = (stage: string): ChatTraceEvent[] =>
    fallback?.node === stage ? [FallbackEvent.parse({ type: "fallback", ...fallback })] : [];
  const untilRoute = [
    ...switchedAt(NODES.context),
    ...(summarize === null ? [] : [{ node: NODES.context, ...summarize }]),
    ...switchedAt(NODES.router),
  ];
  if (decision === null) return untilRoute;
  return [
    ...untilRoute,
    { node: NODES.router, type: "route" as const, ...decision },
    ...switchedAt(decision.route),
    ...events.map((event, i) => ({
      node: i === final ? NODES.response : decision.route,
      ...event,
    })),
  ];
}
