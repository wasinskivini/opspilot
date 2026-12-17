import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UnknownStrategyError } from "../domain/errors.ts";
import { createMemoryStore } from "../store/memory.ts";
import { DEFAULT_STRATEGY, resolveStrategy, STRATEGIES, type StrategyCatalog } from "./index.ts";
import type { ReasoningStrategy, StrategyDeps } from "./strategy.ts";
import { ScriptedModel } from "./testing/scripted-model.ts";
import { createTools } from "./tools.ts";

function setup(): { model: ScriptedModel; deps: StrategyDeps } {
  const model = new ScriptedModel([]);
  return { model, deps: { model, tools: createTools(createMemoryStore()) } };
}

function unknownStrategy(fn: () => unknown): UnknownStrategyError {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof UnknownStrategyError, `esperava UnknownStrategyError, veio ${String(e)}`);
    return e;
  }
  assert.fail("resolveStrategy deveria ter lançado");
}

describe("catálogo de estratégias", () => {
  it("tem react e plan-and-execute, com react como padrão", () => {
    assert.deepEqual(Object.keys(STRATEGIES), ["react", "plan-and-execute"]);
    assert.equal(DEFAULT_STRATEGY, "react");
  });

  it("resolve cada nome do catálogo sem reflexão", () => {
    const { deps } = setup();
    assert.equal(resolveStrategy(STRATEGIES, "react", { reflect: false }, deps).name, "react");
    assert.equal(resolveStrategy(STRATEGIES, "plan-and-execute", { reflect: false }, deps).name, "plan-and-execute");
  });

  it("com reflect, envolve a estratégia na camada de reflexão", () => {
    const { deps } = setup();
    assert.equal(resolveStrategy(STRATEGIES, "react", { reflect: true }, deps).name, "reflect:react");
    assert.equal(
      resolveStrategy(STRATEGIES, "plan-and-execute", { reflect: true }, deps).name,
      "reflect:plan-and-execute",
    );
  });

  it("nome desconhecido lança UnknownStrategyError com o nome e as válidas", () => {
    const { deps } = setup();
    const error = unknownStrategy(() => resolveStrategy(STRATEGIES, "foo", { reflect: false }, deps));
    assert.equal(error.code, "UNKNOWN_STRATEGY");
    assert.equal(error.strategy, "foo");
    assert.deepEqual(error.validStrategies, ["react", "plan-and-execute"]);
    assert.doesNotMatch(error.message, /"reflect": true/);
  });

  it("os nomes são exatos: React não é react", () => {
    const { deps } = setup();
    const error = unknownStrategy(() => resolveStrategy(STRATEGIES, "React", { reflect: false }, deps));
    assert.equal(error.strategy, "React");
  });

  it("reflect:react não é nome do catálogo e a mensagem sugere reflect: true", () => {
    const { deps } = setup();
    const error = unknownStrategy(() => resolveStrategy(STRATEGIES, "reflect:react", { reflect: false }, deps));
    assert.equal(error.strategy, "reflect:react");
    assert.match(error.message, /"reflect": true/);
  });

  it("aceita um catálogo próprio", () => {
    const { deps } = setup();
    const fake: ReasoningStrategy = {
      name: "fake",
      run: async () => assert.fail("não deveria executar"),
    };
    const catalog: StrategyCatalog = { fake: () => fake };
    assert.equal(resolveStrategy(catalog, "fake", { reflect: false }, deps), fake);
    assert.equal(resolveStrategy(catalog, "fake", { reflect: true }, deps).name, "reflect:fake");
    const error = unknownStrategy(() => resolveStrategy(catalog, "react", { reflect: false }, deps));
    assert.deepEqual(error.validStrategies, ["fake"]);
  });

  it("resolver não chama o modelo", () => {
    const { model, deps } = setup();
    resolveStrategy(STRATEGIES, "react", { reflect: true }, deps);
    resolveStrategy(STRATEGIES, "plan-and-execute", { reflect: true }, deps);
    assert.equal(model.callCount, 0);
  });
});
