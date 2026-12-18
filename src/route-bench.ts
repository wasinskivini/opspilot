// Route-bench (Controller/CLI): mede o roteador do /chat com o modelo real (feature 013, SC-005).
//   npm run route-bench
// 13 chamadas ao modelo configurado, com custo. Não abre OPSPILOT_DB e não executa estratégias nem ferramentas.
// Contrato: specs/013-unified-graph/contracts/route-bench.md, com o delta de specs/020-team-mode/contracts/route-bench.md.
import { setTimeout as sleep } from "node:timers/promises";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { createModel } from "./agents/model.ts";
import { ConfigError, loadOpenRouterEnv } from "./config/env.ts";
import { buildContext, DEFAULT_CONTEXT_BUDGET } from "./context/context-builder.ts";
import { createRouter } from "./graph/router.ts";
import { ROUTES, type RouteName } from "./graph/routes.ts";
import type { RoutingResult } from "./graph/trace.ts";
import { textLog } from "./obs/logger.ts";

export interface Reference {
  message: string;
  expected: RouteName;
}

/** Mensagens de plantão sobre o cenário Mercadinho, com a rota que a tabela do roteador indica. */
export const MESSAGES: readonly Reference[] = [
  { message: "quais alertas estão disparando?", expected: "react" },
  { message: "o GitHub está fora do ar agora?", expected: "react" },
  // Contagem direta, sem pedido de conferência: react (research R4, 2026-12-15).
  { message: "quantos alertas críticos?", expected: "react" },
  { message: "resolva o incidente do auth, o deploy já foi revertido", expected: "react" },
  { message: "abra um incidente sev2 para cada alerta crítico e me diga o runbook de cada um", expected: "plan-and-execute" },
  {
    message: "compare os alertas do checkout-api e do auth e abra um incidente para o serviço mais afetado",
    expected: "plan-and-execute",
  },
  { message: "siga o runbook do auth passo a passo e me diga o que encontrou em cada etapa", expected: "plan-and-execute" },
  { message: "confirme quantos incidentes estão abertos agora e quais serviços eles afetam", expected: "reflection" },
  {
    message: "vou encerrar o plantão: confira se todos os incidentes de pagamento foram mesmo resolvidos",
    expected: "reflection",
  },
  { message: "vou reportar à diretoria quantos alertas críticos tivemos hoje; confirme o número exato", expected: "reflection" },
  // 020: a ação depende do que for descoberto (specs/020-team-mode/contracts/route-bench.md).
  { message: "o checkout está instável: veja o que está acontecendo e abra o que for preciso", expected: "team" },
  {
    message: "descubra por que o auth está alertando e, se for nosso, abra um incidente; se for do GitHub, só me avise",
    expected: "team",
  },
  { message: "veja se os incidentes abertos ainda têm alerta disparando e resolva os que não têm mais", expected: "team" },
];

/** Meta: rotas corretas em 13 (013 SC-005 e 020 SC-005, pelo menos 80%). */
export const GOAL = 11;
/** Entre as chamadas do comando: modelos gratuitos do OpenRouter aceitam cerca de 20 por minuto. */
const PAUSE_MS = 3500;

export interface RouteResult extends Reference {
  decision: RoutingResult;
  /** Escolhida pelo roteador e igual à esperada; a rota padrão de uma falha nunca é acerto. */
  hit: boolean;
}

export async function measure(
  model: BaseChatModel,
  { pauseMs = 0, log }: { pauseMs?: number; log?: (line: string) => void } = {},
): Promise<RouteResult[]> {
  const router = createRouter({ model, routes: ROUTES, ...(log ? { log: textLog(log) } : {}) });
  const results: RouteResult[] = [];
  for (const [i, reference] of MESSAGES.entries()) {
    if (i > 0) await sleep(pauseMs);
    // Sem conversa nem fatos: o texto é o que o /chat montaria para a primeira mensagem.
    const { text } = buildContext({ summary: null, messages: [], facts: [], message: reference.message }, DEFAULT_CONTEXT_BUDGET);
    const decision = await router.route(text, {});
    results.push({ ...reference, decision, hit: decision.source === "router" && decision.route === reference.expected });
  }
  return results;
}

export function score(results: readonly RouteResult[]) {
  const hits = results.filter((r) => r.hit).length;
  const failures = results.filter((r) => r.decision.source === "fallback").length;
  return { hits, total: results.length, goal: GOAL, failures, ok: hits >= GOAL };
}

export function formatReport(results: readonly RouteResult[]): string {
  const line = (cells: string[]) => cells.map((cell, i) => cell.padEnd([20, 10, 5, 7, 0][i]!)).join(" ").trimEnd();
  const { hits, total, goal, failures, ok } = score(results);
  return [
    ...results.map(({ message, expected, decision, hit }) => {
      const outcome = decision.source === "fallback" ? `FALHOU (${decision.failure})` : hit ? "certo" : "ERRADO";
      return [
        `[${outcome}] ${message}`,
        `    esperada ${expected}, escolhida ${decision.route} em ${Math.round(decision.latencyMs)} ms: ${decision.reason}`,
      ].join("\n");
    }),
    "",
    line(["medida", "resultado", "meta", "falhas", "situação"]),
    line(["rotas corretas", `${hits}/${total}`, String(goal), String(failures), ok ? "ok" : "ABAIXO DA META"]),
  ].join("\n");
}

async function main(argv: string[]): Promise<number> {
  if (argv.length > 0) {
    console.error(`argumento inesperado "${argv[0]}"\nuso: npm run route-bench`);
    return 2;
  }
  let config;
  try {
    config = loadOpenRouterEnv(process.env);
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e;
    console.error(e.message);
    return 2;
  }
  console.log(`Medindo o roteador com ${config.model}: ${MESSAGES.length} chamadas...\n`);
  const results = await measure(createModel(config), { pauseMs: PAUSE_MS });
  console.log(formatReport(results));
  return score(results).ok ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
