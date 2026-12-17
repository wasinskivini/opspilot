// Roteador do /chat (013, research R3, contracts/router.md): escolhe a estratégia de cada pedido com saída estruturada
// `{ route, reason }`, a partir de uma tabela de rotas no prompt. Recebe o texto montado pelo `buildContext`, o mesmo que a
// estratégia vai receber. Uma falha nunca derruba o pedido: vira a rota padrão, com o tipo dela no trace e no log. Modelo,
// relógio e log são injetados.
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { z } from "zod";
import { runWithDeadline } from "../agents/deadline.ts";
import { failureType } from "../agents/failure.ts";
import { DEFAULT_ROUTE, requireRoute, type RouteCatalog } from "./routes.ts";
import { FALLBACK_REASON, REASON_MAX, type Router, type RoutingResult } from "./trace.ts";
import type { Log } from "../obs/events.ts";
import { textLog } from "../obs/logger.ts";

/** Quanto o pedido espera pelo roteador, dentro do prazo total do /chat. */
export const ROUTER_TIMEOUT_MS = 10_000;

/** Pura. As instruções do roteador, com uma linha da tabela por rota, na ordem do catálogo. */
export function routerPrompt(routes: RouteCatalog): string {
  const table = Object.entries(routes).map(([name, { when }]) => `| ${name} | ${when} |`);
  return [
    "Você é o roteador do OpsPilot, copiloto de plantão que gerencia alertas e incidentes de produção. Escolha a estratégia que vai",
    "atender a mensagem atual do plantonista. Use o resumo, a conversa anterior e os fatos só para entender a que ela se refere.",
    "Não responda à mensagem nem execute nada.",
    "",
    "| rota | quando usar |",
    "|---|---|",
    ...table,
    "",
    `Responda com a rota, exatamente um dos nomes da tabela, e o motivo em uma frase curta, em português. Na dúvida, use ${DEFAULT_ROUTE}.`,
  ].join("\n");
}

/** A saída estruturada pedida ao modelo: as rotas do catálogo como enum. */
export const routerOutput = (routes: RouteCatalog) =>
  z.object({
    route: z.enum(Object.keys(routes) as [string, ...string[]]).describe("o nome da rota escolhida"),
    reason: z.string().describe("uma frase justificando a escolha"),
  });

/** Aparado e com no máximo `REASON_MAX` caracteres. */
function clipReason(reason: string): string {
  const trimmed = reason.trim();
  return trimmed.length <= REASON_MAX ? trimmed : `${trimmed.slice(0, REASON_MAX - 1)}…`;
}

export interface RouterOptions {
  model: BaseChatModel;
  routes: RouteCatalog;
  /** Padrão: `ROUTER_TIMEOUT_MS`. */
  timeoutMs?: number;
  /** Relógio para a latência, em ms. Padrão: `performance.now`. */
  now?: () => number;
  /** Um acontecimento por falha, só com o tipo. Padrão: uma linha de texto no stderr. */
  log?: Log;
}

/** @throws UnknownStrategyError se o catálogo não tiver a rota padrão */
export function createRouter({
  model,
  routes,
  timeoutMs = ROUTER_TIMEOUT_MS,
  now = () => performance.now(),
  log = textLog(),
}: RouterOptions): Router {
  requireRoute(routes, DEFAULT_ROUTE);
  const output = routerOutput(routes);
  // O que vale como resposta: além do formato, um motivo que não seja só espaço.
  const answer = output.extend({ reason: z.string().trim().min(1) });
  // functionCalling: o método de saída estruturada já validado com o OpenRouter (001, R6), como na reflexão.
  const chooser = model.withStructuredOutput(output, { name: "route", method: "functionCalling" });
  const system = routerPrompt(routes);

  return {
    async route(text, { callbacks, signal }) {
      const started = now();
      try {
        const raw = await runWithDeadline(
          (limit) => chooser.invoke([["system", system], ["user", text]], { signal: limit, ...(callbacks ? { callbacks } : {}) }),
          { timeoutMs, ...(signal ? { signal } : {}) },
        );
        const { route, reason } = answer.parse(raw);
        return { route, reason: clipReason(reason), source: "router", llmCalls: 1, latencyMs: now() - started };
      } catch (error) {
        // Interrompido por quem chamou (cliente saiu, prazo do pedido): não é falha do roteador, e o pedido não segue.
        signal?.throwIfAborted();
        // Só o tipo: a mensagem do LangChain repete o texto do modelo (009, research R3).
        const failure = failureType(error);
        log({ event: "router.failed", failure });
        const fallback: RoutingResult = {
          route: DEFAULT_ROUTE,
          reason: FALLBACK_REASON,
          source: "fallback",
          failure,
          llmCalls: 1,
          latencyMs: now() - started,
        };
        return fallback;
      }
    },
  };
}
