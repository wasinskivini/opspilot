// Catálogo de rotas do /chat (013, data-model.md "Route"): as estratégias que o roteador pode escolher.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ReasoningStrategy } from "../agents/strategy.ts";
import { ScriptedModel } from "../agents/testing/scripted-model.ts";
import { createTools } from "../agents/tools.ts";
import { UnknownStrategyError } from "../domain/errors.ts";
import { createMemoryStore } from "../store/memory.ts";
import { DEFAULT_ROUTE, requireRoute, resolveRoute, ROUTES, type RouteCatalog } from "./routes.ts";

function setup() {
  const model = new ScriptedModel([]);
  return { model, deps: { model, tools: createTools(createMemoryStore()) } };
}

function unknown(fn: () => unknown): UnknownStrategyError {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof UnknownStrategyError, `esperava UnknownStrategyError, veio ${String(e)}`);
    return e;
  }
  assert.fail("deveria ter lançado");
}

describe("ROUTES", () => {
  it("react, plan-and-execute, reflection e team, nessa ordem, cada uma com quando usar; react é a padrão", () => {
    assert.deepEqual(Object.keys(ROUTES), ["react", "plan-and-execute", "reflection", "team"]);
    for (const [name, route] of Object.entries(ROUTES)) {
      assert.equal(typeof route.create, "function", name);
      assert.ok(route.when.trim().length > 0, name);
    }
    assert.equal(DEFAULT_ROUTE, "react");
    assert.ok(Object.hasOwn(ROUTES, DEFAULT_ROUTE));
  });

  it("só reflection é marcada como já refletida", () => {
    assert.deepEqual(
      Object.entries(ROUTES as RouteCatalog).map(([name, route]) => [name, route.reflects === true]),
      [["react", false], ["plan-and-execute", false], ["reflection", true], ["team", false]],
    );
  });
});

describe("resolveRoute", () => {
  it("cria a estratégia de cada rota; reflection é o react com a reflexão", () => {
    const { deps } = setup();
    assert.equal(resolveRoute(ROUTES, "react", { reflect: false }, deps).name, "react");
    assert.equal(resolveRoute(ROUTES, "plan-and-execute", { reflect: false }, deps).name, "plan-and-execute");
    assert.equal(resolveRoute(ROUTES, "reflection", { reflect: false }, deps).name, "reflect:react");
    assert.equal(resolveRoute(ROUTES, "team", { reflect: false }, deps).name, "team");
  });

  it("reflect: true envolve react e plan-and-execute, e não envolve de novo a reflection (FR-003a)", () => {
    const { deps } = setup();
    assert.equal(resolveRoute(ROUTES, "react", { reflect: true }, deps).name, "reflect:react");
    assert.equal(resolveRoute(ROUTES, "plan-and-execute", { reflect: true }, deps).name, "reflect:plan-and-execute");
    assert.equal(resolveRoute(ROUTES, "reflection", { reflect: true }, deps).name, "reflect:react");
    assert.equal(resolveRoute(ROUTES, "team", { reflect: true }, deps).name, "reflect:team");
  });

  it("nome fora do catálogo: UnknownStrategyError com as quatro rotas; os nomes são exatos", () => {
    const { deps } = setup();
    for (const name of ["foo", "React", "reflect:react", "toString"]) {
      const error = unknown(() => resolveRoute(ROUTES, name, { reflect: false }, deps));
      assert.equal(error.strategy, name);
      assert.deepEqual(error.validStrategies, ["react", "plan-and-execute", "reflection", "team"]);
    }
  });

  it("aceita um catálogo próprio e não chama o modelo", () => {
    const { model, deps } = setup();
    const fake: ReasoningStrategy = { name: "fake", run: async () => assert.fail("não deveria executar") };
    const routes: RouteCatalog = { fake: { create: () => fake, when: "sempre" } };
    assert.equal(resolveRoute(routes, "fake", { reflect: false }, deps), fake);
    assert.equal(resolveRoute(routes, "fake", { reflect: true }, deps).name, "reflect:fake");
    for (const name of Object.keys(ROUTES)) resolveRoute(ROUTES, name, { reflect: true }, deps);
    assert.equal(model.callCount, 0);
  });
});

describe("requireRoute", () => {
  it("devolve o nome de uma rota e recusa o resto, sem criar nada", () => {
    for (const name of Object.keys(ROUTES)) assert.equal(requireRoute(ROUTES, name), name);
    assert.deepEqual(unknown(() => requireRoute(ROUTES, "planExecute")).validStrategies, Object.keys(ROUTES));
  });
});
