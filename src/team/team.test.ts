// Estratégia `team` (020, contracts/team.md "Casos de teste"). Sem rede: ScriptedModel e store em memória.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import type { BaseMessage } from "@langchain/core/messages";
import { createMemoryTools } from "../agents/memory-tools.ts";
import { withReflection } from "../agents/reflection.ts";
import { INTERRUPTED, type RunResult } from "../agents/strategy.ts";
import { callTool, callTools, reply, ScriptedModel, structured, type ScriptStep } from "../agents/testing/scripted-model.ts";
import { createTools } from "../agents/tools.ts";
import type { TraceEvent } from "../agents/trace.ts";
import { SqliteMemoryStore } from "../memory/memory-store.ts";
import { fakeEmbed } from "../memory/testing/fake-embed.ts";
import { createMemoryStore } from "../store/memory.ts";
import type { OpsStore } from "../store/ops-store.ts";
import { createTeamStrategy, MAX_HANDOFFS } from "./team.ts";
import { FACTS, HAPPY, handoff, OPEN_CHECKOUT, plan } from "./testing/team-script.ts";

const NOW = () => new Date("2026-12-18T09:00:00.000Z");

class Calls extends BaseCallbackHandler {
  name = "calls";
  count = 0;
  constructor() {
    super();
    this.awaitHandlers = true;
  }
  override handleChatModelStart() {
    this.count += 1;
  }
}

function setup(script: readonly ScriptStep[], { extraTools = [] as ReturnType<typeof createTools> } = {}) {
  const store = createMemoryStore({ now: NOW });
  const model = new ScriptedModel([...script]);
  let t = 0;
  const strategy = createTeamStrategy({ model, tools: [...createTools(store), ...extraTools], now: () => (t += 100) });
  return { store, model, strategy };
}

const types = (result: RunResult) => result.trace.map((e) => e.type);
const handoffs = (result: RunResult) =>
  result.trace.flatMap((e): Array<Extract<TraceEvent, { type: "handoff" }>> => (e.type === "handoff" ? [e] : []));
const observations = (result: RunResult) =>
  result.trace.flatMap((e): Array<Extract<TraceEvent, { type: "observation" }>> => (e.type === "observation" ? [e] : []));
const text = (messages: BaseMessage[]) => messages.map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");
const openIncidents = async (store: OpsStore) => (await store.listIncidents("all")).map((i) => i.service);

describe("team: fluxo completo (caso 1)", () => {
  it("analista, planejador, executor e fim: o incidente no store, um handoff por decisão e a resposta do fechamento", async () => {
    const { store, model, strategy } = setup(HAPPY);
    const calls = new Calls();
    const result = await strategy.run("abra o que for preciso para o checkout", { callbacks: [calls] });

    assert.equal(strategy.name, "team");
    assert.equal(result.stoppedBy, "answer", result.error);
    assert.equal(result.answer, "Abri o **INC-001** para o checkout-api.");
    assert.deepEqual(await openIncidents(store), ["checkout-api"]);
    assert.deepEqual(
      handoffs(result).map(({ turn, to }) => [turn, to]),
      [[1, "analista"], [2, "planejador"], [3, "executor"], [4, "fim"]],
    );
    assert.deepEqual(types(result), [
      "handoff", "action", "observation", "thought",
      "handoff", "plan",
      "handoff", "action", "observation", "thought",
      "handoff", "answer",
    ]);
    assert.deepEqual(result.trace.find((e) => e.type === "plan"), { type: "plan", steps: ["open_incident checkout-api: motivo de checkout-api"] });

    // Caso 10: todas as chamadas contam, também as dos agentes dos papéis.
    assert.equal(result.metrics.llmCalls, HAPPY.length);
    assert.equal(calls.count, result.metrics.llmCalls);
    assert.equal(model.received.length, result.metrics.llmCalls);
  });

  it("todo papel recebe o pedido inteiro, o quadro e a instrução; o fechamento vê o resultado", async () => {
    const { model, strategy } = setup(HAPPY);
    await strategy.run("abra o que for preciso para o checkout");
    const [sup1, analyst, , sup2, planner, sup3, executor, , sup4, closer] = model.received.map(text);
    for (const prompt of [sup1, analyst, sup2, planner, sup3, executor, sup4, closer]) {
      assert.ok(prompt!.includes("abra o que for preciso para o checkout"));
      assert.ok(prompt!.includes("Fatos:"));
    }
    assert.match(analyst!, /levante os alertas firing/);
    assert.match(sup2!, new RegExp(FACTS.slice(0, 20)));
    assert.match(planner!, /planeje a partir dos alertas/);
    assert.match(executor!, /1\. open_incident checkout-api: motivo de checkout-api/);
    assert.match(closer!, /open_incident checkout-api → done/);
    assert.match(closer!, /relate o incidente aberto/);
  });
});

describe("team: o que cada papel pode fazer (casos 2, 3, 4, 5 e 11)", () => {
  it("o analista não abre incidente: a ferramenta não existe para ele", async () => {
    const { store, strategy } = setup([
      handoff("analista"),
      callTool("open_incident", OPEN_CHECKOUT),
      reply("Não consegui abrir."),
      handoff("fim"),
      reply("Nada foi aberto."),
    ]);
    const result = await strategy.run("abra um incidente para o checkout");
    assert.equal(result.stoppedBy, "answer", result.error);
    assert.deepEqual(await openIncidents(store), []);
    assert.ok(observations(result)[0]!.error);
  });

  it("forget_preference não vai para o analista (caso 11)", async () => {
    const memories = new SqliteMemoryStore(":memory:", { embed: fakeEmbed().embed });
    const extraTools = createMemoryTools(memories, "ana");
    const { strategy } = setup([handoff("analista"), callTool("forget_preference", { id: "MEM-001" }), reply("ok"), handoff("fim"), reply("ok")], { extraTools });
    const result = await strategy.run("esqueça minha preferência");
    assert.match(observations(result)[0]!.error ?? "", /forget_preference/);
    memories.close();
  });

  it("o planejador não tem ferramentas: pedir uma é uma saída inválida, e o store não muda", async () => {
    const { store, strategy } = setup([handoff("planejador"), callTool("open_incident", OPEN_CHECKOUT)]);
    const result = await strategy.run("abra um incidente para o checkout");
    assert.deepEqual(await openIncidents(store), []);
    assert.equal(result.stoppedBy, "error");
  });

  it("ação fora do plano é recusada sem tocar o store; a do plano, na mesma passagem, roda (SC-001)", async () => {
    const { store, strategy } = setup([
      handoff("planejador"),
      plan(["open_incident", "checkout-api"]),
      handoff("executor"),
      callTools([
        ["open_incident", { title: "Pagamentos", service: "payments", severity: "high" }],
        ["open_incident", OPEN_CHECKOUT],
      ]),
      reply("Abri um, o outro foi recusado."),
      handoff("fim"),
      reply("Abri o INC-001."),
    ]);
    const result = await strategy.run("abra incidentes");
    assert.deepEqual(await openIncidents(store), ["checkout-api"]);
    const [refused, done] = observations(result);
    assert.equal(refused!.error, "OUT_OF_PLAN: a ação open_incident payments não está no plano");
    assert.equal(done!.error, undefined);
    assert.equal((done!.result as { incident: { id: string } }).incident.id, "INC-001");
  });

  it("uma ação do plano roda uma vez só, mesmo noutra passagem do executor", async () => {
    const { store, model, strategy } = setup([
      handoff("planejador"),
      plan(["open_incident", "checkout-api"]),
      handoff("executor"),
      callTool("open_incident", OPEN_CHECKOUT),
      reply("Abri."),
      handoff("executor", "confira se falta algo"),
      callTool("open_incident", OPEN_CHECKOUT),
      reply("Recusado."),
      handoff("fim"),
      reply("Abri o INC-001."),
    ]);
    const result = await strategy.run("abra o do checkout");
    assert.deepEqual(await openIncidents(store), ["checkout-api"]);
    assert.equal(observations(result)[1]!.error, "OUT_OF_PLAN: a ação open_incident checkout-api já foi tentada neste pedido");
    assert.match(text(model.received.at(-1)!), /open_incident checkout-api → refused: a ação open_incident checkout-api já foi tentada/);
  });

  it("erro de domínio na ação do plano: failed no quadro, com o código", async () => {
    const { model, strategy } = setup([
      handoff("planejador"),
      plan(["resolve_incident", "INC-099"]),
      handoff("executor"),
      callTool("resolve_incident", { id: "INC-099" }),
      reply("Não existe."),
      handoff("fim"),
      reply("O INC-099 não existe."),
    ]);
    await strategy.run("resolva o INC-099");
    assert.match(text(model.received.at(-1)!), /resolve_incident INC-099 → failed: \{"error":\{"code":"INCIDENT_NOT_FOUND"/);
  });

  it("executor sem plano: nenhuma chamada ao modelo, e a recusa vai para o quadro", async () => {
    const { store, model, strategy } = setup([handoff("executor"), handoff("fim"), reply("Nada foi feito: não havia plano.")]);
    const result = await strategy.run("abra o do checkout");
    assert.equal(result.stoppedBy, "answer", result.error);
    assert.equal(result.metrics.llmCalls, 3);
    assert.deepEqual(await openIncidents(store), []);
    assert.deepEqual(types(result), ["handoff", "thought", "handoff", "answer"]);
    assert.match(text(model.received[1]!), /executor → refused: não há plano no quadro/);
  });

  it("plano vazio: o executor também não chama o modelo", async () => {
    const { model, strategy } = setup([
      handoff("planejador"),
      structured("plan", { actions: [], rationale: "nada a fazer" }),
      handoff("executor"),
      handoff("fim"),
      reply("Nada a fazer."),
    ]);
    const result = await strategy.run("veja se precisa de algo");
    assert.equal(result.metrics.llmCalls, 5);
    assert.match(text(model.received[3]!), /executor → refused: o plano não tem ações/);
  });
});

describe("team: teto e falhas (US4, casos 6 a 9)", () => {
  const partial = (result: RunResult) => result.answer.startsWith("Resposta parcial:");

  it("supervisor que nunca encerra: 8 passagens, nenhuma 9ª chamada, parcial do quadro (SC-002)", async () => {
    const model = new ScriptedModel([handoff("executor", "tente de novo")], { repeatLast: true });
    const strategy = createTeamStrategy({ model, tools: createTools(createMemoryStore({ now: NOW })) });
    const result = await strategy.run("abra o do checkout");
    assert.equal(result.stoppedBy, "iteration-limit");
    assert.equal(model.callCount, MAX_HANDOFFS); // o executor sem plano não chama o modelo
    assert.deepEqual(handoffs(result).map((h) => h.turn), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.ok(result.answer.startsWith("Resposta parcial: limite de 8 passagens atingido. Ações: executor: recusada (não há plano no quadro)"));
    assert.deepEqual(result.trace.at(-1), { type: "answer", text: result.answer });
  });

  it("maxIterations menor que o teto: vale ele", async () => {
    const model = new ScriptedModel([handoff("executor")], { repeatLast: true });
    const result = await createTeamStrategy({ model, tools: [] }).run("x", { maxIterations: 3 });
    assert.equal(result.stoppedBy, "iteration-limit");
    assert.equal(handoffs(result).length, 3);
    assert.match(result.answer, /^Resposta parcial: limite de 3 passagens atingido\./);
  });

  for (const [label, step, failure] of [
    ["destino fora do enum", structured("handoff", { next: "redator", brief: "escreva" }), undefined],
    ["brief só com espaços", handoff("analista", "   "), "ZodError"],
    ["erro do modelo", new Error("o modelo caiu: segredo do plantão"), "Error"],
  ] as const) {
    it(`supervisor com ${label}: handoff com failure, stoppedBy error e parcial, sem lançar (SC-004)`, async () => {
      const { strategy } = setup([step]);
      const result = await strategy.run("abra o do checkout");
      assert.equal(result.stoppedBy, "error");
      const [only] = handoffs(result);
      assert.equal(only!.to, "fim");
      assert.equal(only!.brief, "");
      if (failure !== undefined) assert.equal(only!.failure, failure);
      assert.ok(only!.failure);
      assert.equal(result.error, only!.failure);
      assert.ok(partial(result));
      assert.doesNotMatch(JSON.stringify(result), /segredo do plantão/);
    });
  }

  it("falha do analista: os eventos até ali, o tipo em error e a parcial", async () => {
    const { strategy } = setup([handoff("analista"), callTool("list_alerts", {}), new Error("caiu no meio")]);
    const result = await strategy.run("veja os alertas");
    assert.equal(result.stoppedBy, "error");
    assert.equal(result.error, "Error");
    assert.deepEqual(types(result), ["handoff", "action", "observation", "answer"]);
    assert.match(result.answer, /^Resposta parcial: a equipe falhou \(Error\)\. Nenhuma ferramenta foi executada\./);
  });

  it("saída inválida do planejador: falha do papel", async () => {
    const { strategy } = setup([handoff("planejador"), plan(["open_incident", "Checkout API"])]);
    const result = await strategy.run("abra o do checkout");
    assert.equal(result.stoppedBy, "error");
    assert.ok(result.error);
    assert.deepEqual(types(result), ["handoff", "answer"]);
  });

  it("falha do fechamento: parcial, com o que foi feito", async () => {
    const { strategy } = setup([
      handoff("planejador"),
      plan(["open_incident", "checkout-api"]),
      handoff("executor"),
      callTool("open_incident", OPEN_CHECKOUT),
      reply("Abri."),
      handoff("fim"),
      new Error("caiu no fim"),
    ]);
    const result = await strategy.run("abra o do checkout");
    assert.equal(result.stoppedBy, "error");
    assert.equal(result.answer, "Resposta parcial: a equipe falhou (Error). Ações: open_incident checkout-api: feita (INC-001).");
  });

  it("analista no próprio limite de iterações: não é falha; o que ele viu vai para o quadro e a equipe segue", async () => {
    const { model, strategy } = setup([
      handoff("analista"),
      callTool("list_alerts", {}),
      callTool("list_services", {}),
      callTool("list_incidents", {}),
      callTool("list_alerts", { status: "firing" }),
      handoff("fim", "relate o que foi visto"),
      reply("Vi os alertas."),
    ]);
    const result = await strategy.run("veja tudo");
    assert.equal(result.stoppedBy, "answer", result.error);
    assert.equal(model.callCount, 7);
    const closer = text(model.received.at(-1)!);
    assert.match(closer, /\(parou no limite de iterações\)/);
    assert.match(closer, /list_services → /);
  });

  it("sinal abortado entre passagens: nenhuma passagem nova, INTERRUPTED", async () => {
    const controller = new AbortController();
    const { model, strategy } = setup([
      () => {
        controller.abort();
        return handoff("analista");
      },
      callTool("list_alerts", {}),
    ]);
    const result = await strategy.run("veja os alertas", { signal: controller.signal });
    assert.equal(result.stoppedBy, "error");
    assert.equal(result.error, INTERRUPTED);
    assert.equal(model.callCount, 1);
    assert.ok(partial(result));
  });
});

describe("team: reflexão (caso 12)", () => {
  it("withReflection envolve a equipe como as outras estratégias", async () => {
    const { model, strategy } = setup([handoff("fim", "diga que está tudo calmo"), reply("Tudo calmo."), structured("verdict", { approved: true, feedback: "" })]);
    const result = await withReflection(strategy, { model }).run("como está o plantão?");
    assert.equal(result.stoppedBy, "answer", result.error);
    assert.equal(result.answer, "Tudo calmo.");
    assert.deepEqual(result.reflection, { approved: true, regenerations: 0 });
  });
});

describe("team: constantes", () => {
  it("teto de 8 passagens", () => {
    assert.equal(MAX_HANDOFFS, 8);
  });
});
