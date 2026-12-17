// Catálogo único de estratégias (feature 003, contracts/strategy-catalog.md). HTTP e arena
// resolvem estratégias por aqui. A reflexão é uma opção sobre qualquer item, não um item.
import { UnknownStrategyError } from "../domain/errors.ts";
import { createPlanAndExecuteStrategy } from "./plan-and-execute.ts";
import { createReactStrategy } from "./react.ts";
import { withReflection } from "./reflection.ts";
import type { ReasoningStrategy, StrategyDeps } from "./strategy.ts";

export type StrategyFactory = (deps: StrategyDeps) => ReasoningStrategy;
export type StrategyCatalog = Readonly<Record<string, StrategyFactory>>;

/** O catálogo real. Registrar uma fábrica aqui a expõe no POST /chat e na arena. */
export const STRATEGIES = {
  react: createReactStrategy,
  "plan-and-execute": createPlanAndExecuteStrategy,
} satisfies StrategyCatalog;

export type CatalogStrategyName = keyof typeof STRATEGIES;

export const DEFAULT_STRATEGY: CatalogStrategyName = "react";

/**
 * Cria a estratégia `name` do catálogo; com `reflect`, envolve-a na camada de reflexão (002).
 * Não executa nada. Nomes exatos (diferenciam maiúsculas).
 * @throws UnknownStrategyError se `name` não estiver no catálogo
 */
export function resolveStrategy(
  catalog: StrategyCatalog,
  name: string,
  { reflect }: { reflect: boolean },
  deps: StrategyDeps,
): ReasoningStrategy {
  // hasOwn: nomes herdados do protótipo (ex.: "toString") não são estratégias.
  const factory = Object.hasOwn(catalog, name) ? catalog[name] : undefined;
  if (!factory) throw new UnknownStrategyError(name, Object.keys(catalog));
  const strategy = factory(deps);
  return reflect ? withReflection(strategy, { model: deps.model }) : strategy;
}
