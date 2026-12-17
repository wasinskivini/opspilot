import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { IncidentNotFoundError } from "../domain/errors.ts";
import { createMemoryStore } from "../store/memory.ts";
import { createPlanAndExecuteStrategy } from "./plan-and-execute.ts";
import { createReactStrategy } from "./react.ts";
import { DEFAULT_FEEDBACK, observationOf, withReflection } from "./reflection.ts";
import type { ReasoningStrategy, RunOptions, RunResult } from "./strategy.ts";
import { CallObserver } from "./testing/call-observer.ts";
import { callTool, reply, ScriptedModel, structured, type ScriptStep } from "./testing/scripted-model.ts";
import { createTools } from "./tools.ts";

const QUESTION = "Quais alertas estão disparando agora?";
const BASE_ANSWER = "Há 2 alertas disparando: ALT-001 e ALT-002.";
const FIRING = { alerts: [{ id: "ALT-001" }, { id: "ALT-002" }, { id: "ALT-003" }] };

/** Estratégia base falsa: devolve sempre o mesmo resultado (prova que a camada envolve qualquer uma). */
function fakeBase(overrides: Partial<RunResult> = {}) {
  let runs = 0;
  const result: RunResult = {
    answer: BASE_ANSWER,
    trace: [
      { type: "action", tool: "list_alerts", args: { status: "firing" } },
      { type: "observation", tool: "list_alerts", result: FIRING },
      { type: "answer", text: BASE_ANSWER },
    ],
    metrics: { llmCalls: 2, latencyMs: 10 },
    stoppedBy: "answer",
    ...overrides,
  };
  const strategy: ReasoningStrategy = {
    name: "fake",
    async run() {
      runs += 1;
      return structuredClone(result);
    },
  };
  return { strategy, runs: () => runs };
}

const verdict = (approved: boolean, feedback = "") => structured("verdict", { approved, feedback });

function clock(...values: number[]): () => number {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)]!;
}

function setup(script: ScriptStep[], options: { maxReflections?: number; base?: Partial<RunResult> } = {}) {
  const model = new ScriptedModel(script);
  const base = fakeBase(options.base);
  const strategy = withReflection(base.strategy, {
    model,
    now: clock(1000, 1600),
    ...(options.maxReflections !== undefined ? { maxReflections: options.maxReflections } : {}),
  });
  return { model, base, strategy };
}

const promptOf = (model: ScriptedModel, call: number) =>
  model.received[call]!.map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");
const types = (result: RunResult) => result.trace.map((e) => e.type);

describe("withReflection", () => {
  it("(e) nome reflect:<base>", () => {
    assert.equal(setup([]).strategy.name, "reflect:fake");
  });

  it("(a) aprovação na primeira avaliação custa 1 chamada extra", async () => {
    const { model, base, strategy } = setup([verdict(true, "Bate com as observações.")]);
    const result = await strategy.run(QUESTION);

    assert.equal(base.runs(), 1, "a base roda uma vez só");
    assert.deepEqual(types(result), ["action", "observation", "answer", "critique"]);
    assert.deepEqual(result.trace.at(-1), {
      type: "critique",
      text: "Bate com as observações.",
      verdict: "aprovada",
      remainingSteps: [],
    });
    assert.equal(result.answer, BASE_ANSWER);
    assert.equal(result.stoppedBy, "answer");
    assert.deepEqual(result.reflection, { approved: true, regenerations: 0 });
    assert.equal(result.metrics.llmCalls, 3);
    assert.equal(model.callCount, 1);
  });

  it("(b) reprova, regenera e aprova: 3 chamadas extras", async () => {
    const fixed = "Há 3 alertas disparando: ALT-001, ALT-002 e ALT-003.";
    const { strategy } = setup([
      verdict(false, "Falta o ALT-003, que está nas observações."),
      reply(fixed),
      verdict(true, "Agora bate."),
    ]);
    const result = await strategy.run(QUESTION);

    assert.deepEqual(types(result), ["action", "observation", "answer", "critique", "answer", "critique"]);
    assert.equal(result.trace[3]!.type === "critique" && result.trace[3]!.verdict, "reprovada");
    assert.deepEqual(result.trace[4], { type: "answer", text: fixed });
    assert.equal(result.answer, fixed);
    assert.deepEqual(result.reflection, { approved: true, regenerations: 1 });
    assert.equal(result.metrics.llmCalls, 2 + 3);
  });

  it("(c) reprova sempre: para em maxReflections (2) e a última resposta é a final", async () => {
    const { model, strategy } = setup([
      verdict(false, "errado 1"),
      reply("tentativa 1"),
      verdict(false, "errado 2"),
      reply("tentativa 2"),
      verdict(false, "errado 3"),
    ]);
    const result = await strategy.run(QUESTION);

    assert.deepEqual(result.reflection, { approved: false, regenerations: 2 });
    assert.equal(model.callCount, 5, "2 × maxReflections + 1");
    assert.equal(result.metrics.llmCalls, 2 + 5);
    assert.equal(result.answer, "tentativa 2");
    assert.deepEqual(result.trace.findLast((e) => e.type === "answer"), { type: "answer", text: "tentativa 2" });
    assert.equal(result.stoppedBy, "answer");
  });

  it("(d) latência do relógio injetado cobre a execução inteira", async () => {
    const { strategy } = setup([verdict(true)]);
    assert.equal((await strategy.run(QUESTION)).metrics.latencyMs, 600);
  });

  it("(f) o crítico vê pedido, observações e resposta; a regeneração vê o feedback e a resposta reprovada", async () => {
    const { model, strategy } = setup([verdict(false, "Falta o ALT-003."), reply("ok"), verdict(true)]);
    await strategy.run(QUESTION);

    const critic = promptOf(model, 0);
    assert.match(critic, /Pedido: Quais alertas estão disparando agora\?/);
    assert.match(critic, /Observações:\n- list_alerts → \{"alerts":\[\{"id":"ALT-001"\}/);
    assert.match(critic, /ALT-003/);
    assert.match(critic, /Resposta: Há 2 alertas disparando: ALT-001 e ALT-002\./);

    const regeneration = promptOf(model, 1);
    assert.match(regeneration, /Falta o ALT-003\./);
    assert.match(regeneration, /Há 2 alertas disparando: ALT-001 e ALT-002\./);
    assert.match(regeneration, /ALT-003/, "a regeneração recebe as mesmas observações");
  });

  it("(f) sem observações, o crítico é avisado disso", async () => {
    const { model, strategy } = setup([verdict(true)], {
      base: { answer: "Olá!", trace: [{ type: "answer", text: "Olá!" }] },
    });
    await strategy.run("olá");
    assert.match(promptOf(model, 0), /sem observações/);
  });

  it("(g) reprovação sem feedback usa o feedback padrão", async () => {
    const { model, strategy } = setup([verdict(false, "  "), reply("nova"), verdict(true)]);
    const result = await strategy.run(QUESTION);

    assert.equal(result.trace[3]!.type === "critique" && result.trace[3]!.text, DEFAULT_FEEDBACK);
    assert.ok(promptOf(model, 1).includes(DEFAULT_FEEDBACK));
  });

  it("(h) veredito inválido é erro, nunca aprovação", async () => {
    for (const bad of [structured("verdict", { feedback: "sem approved" }), reply("sem tool call")]) {
      const { strategy } = setup([bad]);
      const result = await strategy.run(QUESTION);
      assert.equal(result.stoppedBy, "error");
      assert.notEqual(result.reflection?.approved, true);
      assert.equal(result.answer, BASE_ANSWER);
    }
  });

  it("(i) falha do crítico: erro, approved null, última resposta preservada, sem lançar", async () => {
    const { strategy } = setup([new Error("provedor fora do ar")]);
    const result = await strategy.run(QUESTION);

    assert.equal(result.stoppedBy, "error");
    assert.equal(result.error, "provedor fora do ar");
    assert.deepEqual(result.reflection, { approved: null, regenerations: 0 });
    assert.equal(result.answer, BASE_ANSWER);
    assert.equal(result.metrics.llmCalls, 2 + 1, "a chamada que falhou conta");
  });

  it("(i) falha na regeneração: erro, approved false, trace termina na crítica que reprovou", async () => {
    const { strategy } = setup([verdict(false, "errado"), new Error("timeout")]);
    const result = await strategy.run(QUESTION);

    assert.equal(result.stoppedBy, "error");
    assert.deepEqual(result.reflection, { approved: false, regenerations: 0 });
    assert.equal(result.answer, BASE_ANSWER);
    assert.equal(result.trace.at(-1)?.type, "critique");
    assert.equal(result.metrics.llmCalls, 2 + 2);
  });

  it("(j) maxReflections 0 só avalia; valores inválidos falham ao criar a camada", async () => {
    const { strategy } = setup([verdict(false, "errado")], { maxReflections: 0 });
    const result = await strategy.run(QUESTION);
    assert.deepEqual(result.reflection, { approved: false, regenerations: 0 });
    assert.equal(result.metrics.llmCalls, 2 + 1);

    const { strategy: base } = fakeBase();
    for (const maxReflections of [-1, 1.5]) {
      assert.throws(() => withReflection(base, { model: new ScriptedModel([]), maxReflections }));
    }
  });
});

describe("observationOf", () => {
  it("lista resultado e erro de cada observação, uma por linha", () => {
    assert.equal(
      observationOf([
        { type: "observation", tool: "list_alerts", result: { alerts: [] } },
        { type: "thought", text: "ignorado" },
        { type: "observation", tool: "open_incident", error: "SERVICE_NOT_FOUND: x" },
      ]),
      '- list_alerts → {"alerts":[]}\n- open_incident → ERRO: SERVICE_NOT_FOUND: x',
    );
  });
});

describe("withReflection: base que não respondeu (US2)", () => {
  it("limite ou erro na base: resultado volta como veio, sem chamar o modelo", async () => {
    for (const stoppedBy of ["iteration-limit", "error"] as const) {
      const partial = "Resposta parcial: limite de 1 iterações atingido.";
      const { model, strategy } = setup([verdict(true)], {
        base: {
          stoppedBy,
          answer: partial,
          ...(stoppedBy === "error" ? { error: "provedor fora do ar" } : {}),
          trace: [{ type: "answer", text: partial }],
        },
      });
      const result = await strategy.run(QUESTION);

      assert.equal(model.callCount, 0);
      assert.equal(result.stoppedBy, stoppedBy);
      assert.equal(result.answer, partial);
      assert.deepEqual(types(result), ["answer"]);
      assert.deepEqual(result.reflection, { approved: null, regenerations: 0 });
      assert.equal(result.metrics.llmCalls, 2);
    }
  });
});

describe("withReflection + plan-and-execute real (US2)", () => {
  it("críticas do replanner têm decision, as da reflexão têm verdict, nunca as duas", async () => {
    const model = new ScriptedModel([
      structured("plan", { steps: ["Listar alertas disparando (list_alerts)"] }),
      callTool("list_alerts", { status: "firing" }),
      structured("replan", {
        decision: "encerrar",
        critique: "Alertas obtidos.",
        steps: [],
        answer: "Há 3 alertas: ALT-001, ALT-002 e ALT-003.",
      }),
      verdict(true, "Bate com as observações."),
    ]);
    const tools = createTools(createMemoryStore());
    const strategy = withReflection(createPlanAndExecuteStrategy({ model, tools }), { model });
    const result = await strategy.run(QUESTION);

    assert.equal(strategy.name, "reflect:plan-and-execute");
    assert.deepEqual(types(result), ["plan", "action", "observation", "critique", "answer", "critique"]);
    const critiques = result.trace.filter((e) => e.type === "critique");
    assert.equal(critiques[0]!.type === "critique" && critiques[0]!.decision, "encerrar");
    assert.equal(critiques[0]!.type === "critique" && critiques[0]!.verdict, undefined);
    assert.equal(critiques[1]!.type === "critique" && critiques[1]!.verdict, "aprovada");
    assert.equal(critiques[1]!.type === "critique" && critiques[1]!.decision, undefined);
    assert.equal(result.metrics.llmCalls, 3 + 1);
    assert.deepEqual(result.reflection, { approved: true, regenerations: 0 });
  });
});

describe("withReflection + ReAct real (ScriptedModel compartilhado)", () => {
  it("regenera sem rodar ferramenta de novo: o store só tem o INC-001", async () => {
    const store = createMemoryStore({ now: () => new Date("2026-11-27T09:00:00.000Z") });
    const model = new ScriptedModel([
      callTool("open_incident", { title: "Checkout lento", service: "checkout-api", severity: "critical" }),
      reply("Abri o INC-001 e o INC-002."),
      verdict(false, "Só o INC-001 aparece nas observações."),
      reply("Abri o INC-001 para o checkout-api."),
      verdict(true, "Bate com as observações."),
    ]);
    const strategy = withReflection(createReactStrategy({ model, tools: createTools(store) }), { model });
    const result = await strategy.run("Abra um incidente para o checkout");

    assert.equal(strategy.name, "reflect:react");
    assert.deepEqual(types(result), ["action", "observation", "answer", "critique", "answer", "critique"]);
    assert.equal(result.answer, "Abri o INC-001 para o checkout-api.");
    assert.deepEqual(result.reflection, { approved: true, regenerations: 1 });
    assert.equal(result.metrics.llmCalls, 2 + 3);
    assert.equal(result.trace.filter((e) => e.type === "action").length, 1);
    await assert.rejects(store.resolveIncident("INC-002"), IncidentNotFoundError);
  });
});

describe("withReflection: interrupção (feature 003)", () => {
  /** Base que registra as opções recebidas e ignora o sinal (como uma estratégia qualquer). */
  function recordingBase(over: Partial<RunResult> = {}) {
    const received: Array<RunOptions | undefined> = [];
    const strategy: ReasoningStrategy = {
      name: "fake",
      async run(_input, options) {
        received.push(options);
        return {
          answer: BASE_ANSWER,
          trace: [
            { type: "action", tool: "list_alerts", args: { status: "firing" } },
            { type: "observation", tool: "list_alerts", result: FIRING },
            { type: "answer", text: BASE_ANSWER },
          ],
          metrics: { llmCalls: 2, latencyMs: 10 },
          stoppedBy: "answer",
          ...over,
        };
      },
    };
    return { strategy, received };
  }

  it("repassa as opções, com o sinal, à base sem alteração", async () => {
    const base = recordingBase();
    const model = new ScriptedModel([verdict(true)]);
    const { signal } = new AbortController();
    const options = { maxIterations: 4, signal };
    await withReflection(base.strategy, { model }).run(QUESTION, options);
    assert.equal(base.received[0], options);
  });

  it("base interrompida volta como veio, sem crítico", async () => {
    const base = recordingBase({ stoppedBy: "error", error: "execução interrompida" });
    const model = new ScriptedModel([verdict(true)]);
    const result = await withReflection(base.strategy, { model }).run(QUESTION);
    assert.equal(model.callCount, 0);
    assert.equal(result.error, "execução interrompida");
    assert.deepEqual(result.reflection, { approved: null, regenerations: 0 });
  });

  it("sinal abortado antes da crítica: nenhuma chamada ao modelo, mesmo que a base o ignore", async () => {
    const base = recordingBase();
    const model = new ScriptedModel([verdict(true)]);
    const controller = new AbortController();
    controller.abort();

    const result = await withReflection(base.strategy, { model }).run(QUESTION, { signal: controller.signal });

    assert.equal(model.callCount, 0);
    assert.equal(result.stoppedBy, "error");
    assert.equal(result.error, "execução interrompida");
    assert.equal(result.answer, BASE_ANSWER);
    assert.deepEqual(result.reflection, { approved: null, regenerations: 0 });
  });

  it("abortar durante a crítica: nenhuma regeneração começa", async () => {
    const base = recordingBase();
    const controller = new AbortController();
    const model = new ScriptedModel([
      () => {
        controller.abort();
        return verdict(false, "Faltou o ALT-003.");
      },
      reply("Há 3 alertas disparando: ALT-001, ALT-002 e ALT-003."),
      verdict(true),
    ]);

    const result = await withReflection(base.strategy, { model }).run(QUESTION, { signal: controller.signal });

    assert.equal(model.callCount, 1);
    assert.equal(result.stoppedBy, "error");
    assert.equal(result.error, "execução interrompida");
    assert.equal(result.answer, BASE_ANSWER); // a última resposta gerada
    assert.equal(result.reflection!.regenerations, 0);
  });
});

describe("withReflection: callbacks das opções (010)", () => {
  it("veem a estratégia base, o crítico e a regeneração", async () => {
    const model = new ScriptedModel([
      callTool("list_alerts", {}),
      reply("Há 9 alertas."),
      verdict(false, "São 6."),
      reply("Há 6 alertas."),
      verdict(true),
    ]);
    const base = createReactStrategy({ model, tools: createTools(createMemoryStore()) });
    const observer = new CallObserver();
    const result = await withReflection(base, { model }).run(QUESTION, { callbacks: [observer] });
    assert.equal(result.answer, "Há 6 alertas.");
    assert.equal(result.metrics.llmCalls, 5);
    assert.equal(observer.started.length, 5);
    assert.deepEqual(observer.ended, observer.started);
  });
});
