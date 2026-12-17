import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMemoryStore } from "../store/memory.ts";
import { createPlanAndExecuteStrategy } from "./plan-and-execute.ts";
import type { RunResult } from "./strategy.ts";
import { CallObserver } from "./testing/call-observer.ts";
import { callTool, reply, ScriptedModel, structured, type ScriptStep } from "./testing/scripted-model.ts";
import { createTools } from "./tools.ts";
import type { ReplanDecision } from "./trace.ts";

const NOW = () => new Date("2026-11-25T09:00:00.000Z");

function setup(script: ScriptStep[]) {
  const model = new ScriptedModel(script);
  const tools = createTools(createMemoryStore({ now: NOW }));
  let t = 0;
  const strategy = createPlanAndExecuteStrategy({ model, tools, now: () => (t += 500) });
  return { model, strategy };
}

const plan = (...steps: string[]) => structured("plan", { steps });
const replan = (decision: ReplanDecision, critique: string, extra: { steps?: string[]; answer?: string } = {}) =>
  structured("replan", { decision, critique, steps: [], answer: "", ...extra });
const types = (result: RunResult) => result.trace.map((e) => e.type);
const critiques = (result: RunResult) => result.trace.filter((e) => e.type === "critique");
const promptOf = (model: ScriptedModel, call: number) =>
  model.received[call]!.map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");

/** Plano longo: cada passo executa list_alerts e o revisor decide seguir. */
function longScript(steps: string[], executed: number): ScriptStep[] {
  const script: ScriptStep[] = [plan(...steps)];
  for (let i = 1; i <= executed; i++) {
    script.push(callTool("list_alerts", {}));
    script.push(replan("seguir", `Passo ${i} ok.`));
  }
  return script;
}

describe("plan-and-execute", () => {
  it("tem o nome plan-and-execute", () => {
    assert.equal(setup([]).strategy.name, "plan-and-execute");
  });

  it("(a) plan → executor (tools) → replanner encerra, com llmCalls = 1 + 2 × passos", async () => {
    const { model, strategy } = setup([
      plan("Listar alertas disparando"),
      callTool("list_alerts", { status: "firing" }),
      replan("encerrar", "Alertas obtidos.", { answer: "Há 3 alertas: ALT-001, ALT-002, ALT-003." }),
    ]);
    const result = await strategy.run("Quais alertas estão disparando?");

    assert.deepEqual(types(result), ["plan", "action", "observation", "critique", "answer"]);
    assert.deepEqual(result.trace[0], { type: "plan", steps: ["Listar alertas disparando"] });
    assert.deepEqual(result.trace[3], {
      type: "critique",
      text: "Alertas obtidos.",
      decision: "encerrar",
      remainingSteps: [],
    });
    assert.equal(result.answer, "Há 3 alertas: ALT-001, ALT-002, ALT-003.");
    assert.equal(result.stoppedBy, "answer");
    assert.equal(result.metrics.llmCalls, 3);
    assert.equal(result.metrics.latencyMs, 500);
    assert.match(promptOf(model, 1), /Passo atual: Listar alertas disparando/, "o executor recebe o passo atual");
    assert.match(promptOf(model, 2), /ALT-001/, "o revisor recebe o resultado empurrado para done");
    for (const tool of [
      "list_alerts",
      "list_services",
      "open_incident",
      "resolve_incident",
      "list_incidents",
      "consultar_runbook",
    ]) {
      assert.match(promptOf(model, 2), new RegExp(`- ${tool}:`), "o revisor sabe quais ferramentas o executor tem");
    }
  });

  it("(b) plano de 10 passos executa no máximo 8 e para por limite", async () => {
    const steps = Array.from({ length: 10 }, (_, i) => `passo ${i + 1}`);
    const { model, strategy } = setup(longScript(steps, 8));
    const result = await strategy.run("plano longo");

    assert.equal(result.trace.filter((e) => e.type === "action").length, 8);
    assert.equal(result.stoppedBy, "iteration-limit");
    assert.equal(result.metrics.llmCalls, 17);
    assert.equal(model.callCount, 17);
    assert.equal(result.trace.at(-1)?.type, "answer");
    assert.match(result.answer, /^Resposta parcial: limite de 8 passos atingido/);
  });

  it("(c) maxIterations 2 executa no máximo 2 passos; seguir mantém os passos restantes", async () => {
    const { strategy } = setup(longScript(["a", "b", "c"], 2));
    const result = await strategy.run("três passos", { maxIterations: 2 });

    assert.equal(result.trace.filter((e) => e.type === "action").length, 2);
    assert.deepEqual(
      critiques(result).map((c) => c.type === "critique" && c.remainingSteps),
      [["b", "c"], ["c"]],
    );
    assert.equal(result.stoppedBy, "iteration-limit");
    assert.equal(result.metrics.llmCalls, 5);
  });

  it("(d) encerrar no meio do plano não executa passos extras", async () => {
    const { model, strategy } = setup([
      plan("a", "b", "c"),
      callTool("list_alerts", {}),
      replan("encerrar", "Já basta.", { answer: "Pronto." }),
    ]);
    const result = await strategy.run("pare cedo");

    assert.equal(result.trace.filter((e) => e.type === "action").length, 1);
    assert.equal(result.stoppedBy, "answer");
    assert.equal(model.callCount, 3);
  });

  it("(e) plano vazio vai direto ao revisor, que encerra", async () => {
    const { strategy } = setup([
      plan(),
      replan("encerrar", "Nada a executar.", { answer: "Olá! Em que posso ajudar no plantão?" }),
    ]);
    const result = await strategy.run("olá");

    assert.deepEqual(types(result), ["plan", "critique", "answer"]);
    assert.equal(result.answer, "Olá! Em que posso ajudar no plantão?");
    assert.equal(result.metrics.llmCalls, 2);
  });

  it("(f) erro de domínio de uma ferramenta vira observação", async () => {
    const { strategy } = setup([
      plan("Abrir incidente para xyz"),
      callTool("open_incident", { title: "x", service: "xyz", severity: "low" }),
      replan("encerrar", "Serviço não existe.", { answer: "O serviço xyz não existe." }),
    ]);
    const result = await strategy.run("Abra incidente para xyz");

    assert.deepEqual(result.trace[2], {
      type: "observation",
      tool: "open_incident",
      error: "SERVICE_NOT_FOUND: Serviço 'xyz' não existe. Serviços existentes: auth, checkout-api, notifications, payments, search",
    });
    assert.equal(result.stoppedBy, "answer");
  });

  it("(g) falha do modelo → stoppedBy error, sem lançar, com trace parcial", async () => {
    const { strategy } = setup([
      plan("a", "b"),
      callTool("list_alerts", { status: "firing" }),
      new Error("timeout do provedor"),
    ]);
    const result = await strategy.run("falha no revisor");

    assert.equal(result.stoppedBy, "error");
    assert.equal(result.error, "timeout do provedor");
    assert.equal(result.metrics.llmCalls, 3);
    assert.deepEqual(types(result), ["plan", "action", "observation", "answer"]);
  });

  it("(h) ajustar troca os passos restantes; passo sem ferramenta vira thought", async () => {
    const { model, strategy } = setup([
      plan("a", "b"),
      callTool("list_alerts", {}),
      replan("ajustar", "Trocar b por c.", { steps: ["c"] }),
      reply("Resumo feito."),
      replan("encerrar", "Fim.", { answer: "ok" }),
    ]);
    const result = await strategy.run("replanejar");

    assert.deepEqual(types(result), ["plan", "action", "observation", "critique", "thought", "critique", "answer"]);
    assert.deepEqual(result.trace[3], {
      type: "critique",
      text: "Trocar b por c.",
      decision: "ajustar",
      remainingSteps: ["c"],
    });
    assert.match(promptOf(model, 3), /Passo atual: c/);
    assert.match(promptOf(model, 3), /1\. a\n\s+Resultado:/, "o executor vê os passos já feitos");
  });

  it("(j) sem replanner: executa o plano inteiro e uma chamada final responde", async () => {
    const model = new ScriptedModel([
      plan("Listar alertas disparando", "Abrir incidente para checkout-api"),
      callTool("list_alerts", { status: "firing" }),
      callTool("open_incident", { title: "Latência", service: "checkout-api", severity: "critical" }),
      reply("Abri o INC-001 para o checkout-api."),
    ]);
    const strategy = createPlanAndExecuteStrategy({
      model,
      tools: createTools(createMemoryStore({ now: NOW })),
      replanner: false,
    });
    const result = await strategy.run("Abra um incidente para o checkout");

    assert.equal(strategy.name, "plan-and-execute-sem-replanner");
    assert.deepEqual(types(result), ["plan", "action", "observation", "action", "observation", "answer"]);
    assert.equal(result.answer, "Abri o INC-001 para o checkout-api.");
    assert.equal(result.stoppedBy, "answer");
    assert.equal(result.metrics.llmCalls, 1 + 2 + 1, "planner + 1 por passo + resposta final");
    assert.match(promptOf(model, 3), /INC-001/, "a resposta final vê os resultados dos passos");
  });

  it("(k) sem replanner: plano maior que o teto para por limite, sem chamada final", async () => {
    const steps = ["a", "b", "c"];
    const model = new ScriptedModel([plan(...steps), callTool("list_alerts", {}), callTool("list_alerts", {})]);
    const strategy = createPlanAndExecuteStrategy({
      model,
      tools: createTools(createMemoryStore({ now: NOW })),
      replanner: false,
    });
    const result = await strategy.run("três passos", { maxIterations: 2 });

    assert.equal(result.stoppedBy, "iteration-limit");
    assert.equal(result.metrics.llmCalls, 3);
    assert.equal(result.trace.filter((e) => e.type === "critique").length, 0);
  });

  it("(l) sem replanner: plano vazio vai direto para a resposta final", async () => {
    const model = new ScriptedModel([plan(), reply("Olá! Em que posso ajudar?")]);
    const strategy = createPlanAndExecuteStrategy({
      model,
      tools: createTools(createMemoryStore({ now: NOW })),
      replanner: false,
    });
    const result = await strategy.run("olá");

    assert.deepEqual(types(result), ["plan", "answer"]);
    assert.equal(result.metrics.llmCalls, 2);
  });

  it("(i) seguir sem passos restantes encerra com a crítica como resposta", async () => {
    const { strategy } = setup([plan("a"), callTool("list_alerts", {}), replan("seguir", "Tudo feito.")]);
    const result = await strategy.run("um passo");

    assert.equal(result.stoppedBy, "answer");
    assert.equal(result.answer, "Tudo feito.");
    assert.equal(result.trace.at(-1)?.type, "answer");
  });
});

describe("plan-and-execute: interrupção (feature 003)", () => {
  const args = { title: "Erro 500 no checkout", service: "checkout-api", severity: "high" };

  function interrupted(script: (abort: () => void) => ScriptStep[]) {
    const controller = new AbortController();
    const store = createMemoryStore({ now: NOW });
    const model = new ScriptedModel(script(() => controller.abort()));
    let t = 0;
    const strategy = createPlanAndExecuteStrategy({ model, tools: createTools(store), now: () => (t += 500) });
    return { controller, store, model, strategy };
  }

  it("abortar durante o planner: o executor nunca é chamado", async () => {
    const { controller, model, strategy } = interrupted((abort) => [
      () => {
        abort();
        return plan("Abrir o incidente (open_incident)");
      },
      callTool("open_incident", args),
      replan("encerrar", "Feito.", { answer: "Abri o INC-001." }),
    ]);

    const result = await strategy.run("Abra um incidente para o checkout-api", { signal: controller.signal });

    assert.equal(model.callCount, 1);
    assert.equal(result.stoppedBy, "error");
    assert.equal(result.error, "execução interrompida");
    assert.match(result.answer, /^Resposta parcial/);
  });

  it("abortar durante a chamada do executor: a ferramenta pedida não roda", async () => {
    const { controller, store, model, strategy } = interrupted((abort) => [
      plan("Abrir o incidente (open_incident)"),
      () => {
        abort();
        return callTool("open_incident", args);
      },
      replan("encerrar", "Feito.", { answer: "Abri o INC-001." }),
    ]);

    const result = await strategy.run("Abra um incidente para o checkout-api", { signal: controller.signal });

    assert.deepEqual(await store.listIncidents(), []);
    assert.equal(model.callCount, 2); // o replanner não foi chamado
    assert.equal(result.stoppedBy, "error");
    assert.equal(result.error, "execução interrompida");
  });
});

describe("plan-and-execute: callbacks das opções (010)", () => {
  const tools = createTools(createMemoryStore({ now: NOW }));

  for (const [name, replanner, last] of [
    ["com replanner", true, replan("encerrar", "ok", { answer: "fim" })],
    ["sem replanner", false, reply("fim")],
  ] as const) {
    it(`${name}: veem o início e o fim de cada chamada ao modelo, uma vez só`, async () => {
      const model = new ScriptedModel([plan("Listar"), callTool("list_alerts", {}), last]);
      const observer = new CallObserver();
      const strategy = createPlanAndExecuteStrategy({ model, tools, replanner });
      const result = await strategy.run("liste", { callbacks: [observer] });
      assert.equal(result.answer, "fim");
      assert.equal(observer.started.length, 3);
      assert.equal(result.metrics.llmCalls, 3);
      assert.deepEqual(observer.ended, observer.started);
    });
  }
});
