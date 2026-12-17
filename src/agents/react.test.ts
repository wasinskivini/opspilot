import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import { createMemoryStore } from "../store/memory.ts";
import { createReactStrategy } from "./react.ts";
import type { RunResult } from "./strategy.ts";
import { CallObserver } from "./testing/call-observer.ts";
import { callTool, reply, ScriptedModel, type ScriptStep } from "./testing/scripted-model.ts";
import { createTools } from "./tools.ts";

const NOW = () => new Date("2026-11-25T09:00:00.000Z");

/** Relógio de latência: devolve os valores dados em ordem. */
function clock(...values: number[]): () => number {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)]!;
}

function setup(script: ScriptStep[], options?: { repeatLast?: boolean }) {
  const model = new ScriptedModel(script, options);
  const tools = createTools(createMemoryStore({ now: NOW }));
  const strategy = createReactStrategy({ model, tools, now: clock(1000, 1250) });
  return { model, strategy };
}

const types = (result: RunResult) => result.trace.map((e) => e.type);

describe("ReAct", () => {
  it("tem o nome react", () => {
    assert.equal(setup([]).strategy.name, "react");
  });

  it("(a) list_alerts firing → thought, action, observation, answer", async () => {
    const { model, strategy } = setup([
      callTool("list_alerts", { status: "firing" }, "Vou listar os alertas disparando."),
      reply("Há 3 alertas disparando: ALT-001, ALT-002 e ALT-003."),
    ]);
    const result = await strategy.run("Quais alertas estão disparando agora?");

    assert.deepEqual(types(result), ["thought", "action", "observation", "answer"]);
    assert.deepEqual(result.trace[1], { type: "action", tool: "list_alerts", args: { status: "firing" } });
    const observation = result.trace[2]!;
    assert.ok(observation.type === "observation");
    assert.deepEqual(
      (observation.result as { alerts: { id: string }[] }).alerts.map((a) => a.id),
      ["ALT-001", "ALT-002", "ALT-003"],
    );
    assert.equal(result.stoppedBy, "answer");
    assert.equal(result.answer, "Há 3 alertas disparando: ALT-001, ALT-002 e ALT-003.");
    assert.equal(result.metrics.llmCalls, 2);
    assert.equal(model.callCount, 2);
    assert.equal(result.error, undefined);

    const system = String(model.received[0]![0]!.content);
    assert.match(system, /list_services/, "orienta a usar o nome exato do serviço");
    assert.match(system, /sev2 = high/, "traz a convenção sevN");
    assert.match(system, /não o troque por outro/, "proíbe trocar serviço inexistente");
  });

  it("(b) open_incident aparece no trace com os argumentos", async () => {
    const args = { title: "Checkout lento", service: "checkout-api", severity: "critical" };
    const { strategy } = setup([callTool("open_incident", args), reply("Abri o INC-001.")]);
    const result = await strategy.run("Abra um incidente para o checkout");

    assert.deepEqual(result.trace[0], { type: "action", tool: "open_incident", args });
    const observation = result.trace[1]!;
    assert.ok(observation.type === "observation");
    assert.equal((observation.result as { incident: { id: string } }).incident.id, "INC-001");
  });

  it("(c) argumento inválido vira observação de erro e o modelo se corrige", async () => {
    const { strategy } = setup([
      callTool("list_alerts", { status: "bogus" }),
      callTool("list_alerts", { status: "firing" }),
      reply("Há 3 alertas disparando."),
    ]);
    const result = await strategy.run("Quais alertas estão disparando?");

    assert.deepEqual(types(result), ["action", "observation", "action", "observation", "answer"]);
    const invalid = result.trace[1]!;
    assert.ok(invalid.type === "observation" && invalid.error !== undefined);
    const valid = result.trace[3]!;
    assert.ok(valid.type === "observation" && valid.error === undefined);
    assert.equal(result.stoppedBy, "answer");
    assert.equal(result.metrics.llmCalls, 3);
  });

  it("(d) limite de iterações com modelo em loop preserva o trace parcial", async () => {
    for (const maxIterations of [1, 3]) {
      const { model, strategy } = setup([callTool("list_alerts", {})], { repeatLast: true });
      const result = await strategy.run("loop", { maxIterations });

      assert.equal(result.stoppedBy, "iteration-limit");
      assert.equal(result.metrics.llmCalls, maxIterations);
      assert.equal(model.callCount, maxIterations);
      assert.equal(result.trace.filter((e) => e.type === "action").length, maxIterations);
      assert.equal(result.trace.filter((e) => e.type === "observation").length, maxIterations);
      assert.equal(result.trace.at(-1)?.type, "answer");
      assert.match(result.answer, new RegExp(`^Resposta parcial: limite de ${maxIterations} iterações`));
    }
  });

  it("(e) falha do modelo → stoppedBy error, sem lançar, com a chamada que falhou contada", async () => {
    const { strategy } = setup([
      callTool("list_alerts", { status: "firing" }),
      new Error("provedor fora do ar"),
    ]);
    const result = await strategy.run("Quais alertas estão disparando?");

    assert.equal(result.stoppedBy, "error");
    assert.equal(result.error, "provedor fora do ar");
    assert.equal(result.metrics.llmCalls, 2);
    assert.deepEqual(types(result), ["action", "observation", "answer"]);
    assert.match(result.answer, /^Resposta parcial: a execução falhou \(provedor fora do ar\)/);
  });

  it("(f) latencyMs vem do relógio injetado", async () => {
    const { strategy } = setup([reply("Olá! Como posso ajudar no plantão?")]);
    const result = await strategy.run("olá");

    assert.equal(result.metrics.latencyMs, 250);
    assert.deepEqual(types(result), ["answer"]);
  });
});

describe("ReAct: interrupção (feature 003)", () => {
  const args = { title: "Erro 500 no checkout", service: "checkout-api", severity: "high" };

  it("abortar durante a chamada ao modelo impede a ação seguinte, sem lançar", async () => {
    const controller = new AbortController();
    const store = createMemoryStore({ now: NOW });
    const model = new ScriptedModel([
      () => {
        controller.abort(); // o prazo esgota enquanto o modelo pensa
        return callTool("open_incident", args);
      },
      reply("Abri o INC-001."),
    ]);
    const strategy = createReactStrategy({ model, tools: createTools(store), now: clock(1000, 1250) });

    const result = await strategy.run("Abra um incidente para o checkout-api", { signal: controller.signal });

    assert.equal(result.stoppedBy, "error");
    assert.equal(result.error, "execução interrompida");
    assert.equal(model.callCount, 1);
    assert.equal(result.metrics.llmCalls, 1);
    assert.deepEqual(await store.listIncidents(), []); // a ferramenta não rodou
    assert.match(result.answer, /^Resposta parcial: a execução falhou \(execução interrompida\)/);
    assert.equal(result.trace.at(-1)!.type, "answer");
  });

  it("com o sinal já abortado, o modelo não é chamado e nada é gravado", async () => {
    const controller = new AbortController();
    controller.abort();
    const store = createMemoryStore({ now: NOW });
    const model = new ScriptedModel([callTool("open_incident", args), reply("Abri o INC-001.")]);
    const strategy = createReactStrategy({ model, tools: createTools(store), now: clock(1000, 1250) });

    const result = await strategy.run("Abra um incidente", { signal: controller.signal });

    assert.equal(result.stoppedBy, "error");
    assert.equal(result.error, "execução interrompida");
    assert.equal(model.callCount, 0);
    assert.deepEqual(await store.listIncidents(), []);
  });
});

describe("ReAct: callbacks das opções (010)", () => {
  const script = () => [callTool("list_alerts", {}), reply("Há 6 alertas.")];

  it("veem o início e o fim de cada chamada ao modelo, uma vez só", async () => {
    const observer = new CallObserver();
    const result = await setup(script()).strategy.run("liste", { callbacks: [observer] });
    assert.equal(result.metrics.llmCalls, 2);
    assert.equal(observer.started.length, 2);
    assert.deepEqual(observer.ended, observer.started);
  });

  it("um callback que lança não muda o resultado", async () => {
    const warn = mock.method(console, "warn", () => undefined); // o LangChain avisa no stderr
    try {
      const expected = await setup(script()).strategy.run("liste");
      const observer = new CallObserver(new Error("defeito"));
      assert.deepEqual(await setup(script()).strategy.run("liste", { callbacks: [observer] }), expected);
      assert.equal(observer.started.length, 2);
    } finally {
      warn.mock.restore();
    }
  });
});
