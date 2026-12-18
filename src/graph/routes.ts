// Catálogo de rotas do /chat (013, research R4, data-model.md "Route"): as estratégias que viram nós do grafo de produção e
// que o roteador pode escolher. `STRATEGIES` (src/agents/index.ts) continua sendo o catálogo da arena e não muda.
import { createPlanAndExecuteStrategy } from "../agents/plan-and-execute.ts";
import { createReactStrategy } from "../agents/react.ts";
import { withReflection } from "../agents/reflection.ts";
import type { ReasoningStrategy, StrategyDeps } from "../agents/strategy.ts";
import { UnknownStrategyError } from "../domain/errors.ts";
import { createTeamStrategy } from "../team/team.ts";

export interface Route {
  create: (deps: StrategyDeps) => ReasoningStrategy;
  /** Uma linha da tabela do roteador: quando usar a rota. */
  when: string;
  /** A estratégia já passa pela reflexão: `reflect: true` não a envolve de novo (FR-003a). */
  reflects?: boolean;
}

/** A ordem das chaves é a ordem da tabela do roteador. */
export type RouteCatalog = Readonly<Record<string, Route>>;

export const ROUTES = {
  react: {
    create: createReactStrategy,
    when:
      "consultas e ações simples, com uma ou poucas ferramentas: listar ou contar alertas e incidentes, ver o status de " +
      "um provedor, abrir ou resolver um incidente, perguntas de acompanhamento",
  },
  "plan-and-execute": {
    create: createPlanAndExecuteStrategy,
    when:
      "pedidos com várias etapas ou vários itens que dependem uns dos outros: abrir incidentes para vários alertas, " +
      "comparar serviços, seguir um runbook passo a passo",
  },
  reflection: {
    create: (deps) => withReflection(createReactStrategy(deps), { model: deps.model }),
    when:
      // Restrita em 2026-12-15: com "contagens" aqui, "quantos alertas críticos?" ia para a reflexão (research R4).
      "só quando o plantonista pede para conferir ou confirmar antes de agir ou de reportar: checar se o que foi aberto " +
      "ou resolvido está certo, números que vão para um relatório",
    reflects: true,
  },
  // 020: supervisor, analista, planejador e executor sobre um quadro (src/team/, research R8).
  team: {
    create: createTeamStrategy,
    when:
      "investigar antes de agir: descobrir o que está acontecendo com um serviço, decidir o que fazer e abrir ou resolver " +
      "incidentes com base no que foi encontrado",
  },
} satisfies RouteCatalog;

export type RouteName = keyof typeof ROUTES;

/** Vale quando o roteador falha ou devolve algo fora do catálogo. */
export const DEFAULT_ROUTE: RouteName = "react";

/**
 * O nome, se for de uma rota do catálogo. Não cria nada: serve para recusar o pedido antes de executar.
 * @throws UnknownStrategyError com as rotas do catálogo. Nomes exatos, e nada herdado do protótipo
 */
export function requireRoute(routes: RouteCatalog, name: string): string {
  if (!Object.hasOwn(routes, name)) throw new UnknownStrategyError(name, Object.keys(routes));
  return name;
}

/**
 * Cria a estratégia da rota. Com `reflect`, envolve na reflexão (002), a menos que a rota já reflita.
 * @throws UnknownStrategyError se `name` não for uma rota do catálogo
 */
export function resolveRoute(
  routes: RouteCatalog,
  name: string,
  { reflect }: { reflect: boolean },
  deps: StrategyDeps,
): ReasoningStrategy {
  const route = routes[requireRoute(routes, name)]!;
  const strategy = route.create(deps);
  return reflect && route.reflects !== true ? withReflection(strategy, { model: deps.model }) : strategy;
}
