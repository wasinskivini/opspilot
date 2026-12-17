// Grafo de produção do /chat (013, contracts/production-graph.md): contexto → roteador → estratégia → resposta. Base
// `:memory:`, estratégias e roteador falsos; o modelo só atende a reflexão e o resumo.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { beforeEach, describe, it } from "node:test";
import { createModelSessions, type ModelSession, type ModelSessions } from "../agents/model-resilience.ts";
import type { ReasoningStrategy, RunOptions, RunResult } from "../agents/strategy.ts";
import { createSummarizer, type Summarizer } from "../agents/summary.ts";
import { echoSummary } from "../agents/testing/echo-summary.ts";
import { ScriptedModel, structured } from "../agents/testing/scripted-model.ts";
import { DEFAULT_CONTEXT_BUDGET, buildContext } from "../context/context-builder.ts";
import { ConversationNotFoundError, ExecutionTimeoutError, ModelUnavailableError } from "../domain/errors.ts";
import { SqliteMemoryStore } from "../memory/memory-store.ts";
import { fakeEmbed } from "../memory/testing/fake-embed.ts";
import type { ConversationStore } from "../store/conversation-store.ts";
import { SqliteConversationStore } from "../store/sqlite-conversation-store.ts";
import { runProductionGraph, type ChatProgress, type GraphContext } from "./production-graph.ts";
import type { RouteCatalog } from "./routes.ts";
import { ChatTraceEvent, CLIENT_REASON, type Router, type RoutingResult } from "./trace.ts";

const result = (over: Partial<RunResult> = {}): RunResult => ({
  answer: "resposta",
  trace: [
    { type: "action", tool: "list_alerts", args: {} },
    { type: "observation", tool: "list_alerts", result: { alerts: [] } },
    { type: "answer", text: "resposta" },
  ],
  metrics: { llmCalls: 2, latencyMs: 12.5 },
  stoppedBy: "answer",
  ...over,
});

let conversations: SqliteConversationStore;
let memories: SqliteMemoryStore;
let summarizer: Summarizer;
/** Quem rodou e com que texto. */
let runs: Array<{ route: string; input: string; options: RunOptions | undefined }>;
let routed: Array<{ text: string; callbacks: unknown[]; signal: boolean }>;

beforeEach(() => {
  conversations = new SqliteConversationStore(":memory:");
  memories = new SqliteMemoryStore(":memory:", { embed: fakeEmbed().embed });
  summarizer = createSummarizer({ model: new ScriptedModel([echoSummary], { repeatLast: true }), conversations });
  runs = [];
  routed = [];
});

type Behaviour = (options: RunOptions | undefined) => Promise<RunResult>;
const strategy = (route: string, behaviour: Behaviour = async () => result()): ReasoningStrategy => ({
  name: route,
  async run(input, options) {
    runs.push({ route, input, options });
    return behaviour(options);
  },
});
const catalog = (behaviours: Record<string, Behaviour> = {}): RouteCatalog =>
  Object.fromEntries(
    ["react", "plan-and-execute", "reflection"].map((name) => [
      name,
      { create: () => strategy(name, behaviours[name]), when: `quando ${name}`, ...(name === "reflection" ? { reflects: true } : {}) },
    ]),
  );

const choosing = (route: string, over: Partial<RoutingResult> = {}): Router => ({
  async route(text, { callbacks = [], signal }) {
    routed.push({ text, callbacks, signal: signal !== undefined });
    return { route, reason: `escolhi ${route}`, source: "router", llmCalls: 1, latencyMs: 7, ...over };
  },
});

const PRIMARY = "p/principal";
const RESERVE = "p/reserva";
/** Uma sessão que o teste controla: `watch` a recebe antes de o grafo começar. */
const watching = (watch: (session: ModelSession) => void): ModelSessions => {
  const sessions = createModelSessions({ primary: PRIMARY, reserve: RESERVE });
  return {
    run: (run) =>
      sessions.run((session) => {
        watch(session);
        return run(session);
      }),
  };
};

function context(over: Partial<GraphContext> = {}): GraphContext {
  return {
    sessions: createModelSessions({ primary: PRIMARY }),
    conversations,
    memories,
    summarizer,
    budget: DEFAULT_CONTEXT_BUDGET,
    routes: catalog(),
    router: choosing("react"),
    deps: { model: new ScriptedModel([]), tools: [] },
    reflect: false,
    ...over,
  };
}

const stored = () => conversations._db.prepare("SELECT count(*) AS n FROM messages").get() as { n: number };

describe("runProductionGraph: fluxo", () => {
  it("contexto → roteador → rota → resposta: trace com node, um route e métricas somadas", async () => {
    const reply = await runProductionGraph({ message: "oi" }, context({ router: choosing("plan-and-execute") }));

    assert.deepEqual(runs.map((r) => [r.route, r.input]), [["plan-and-execute", "oi"]]);
    assert.equal(reply.strategy, "plan-and-execute");
    assert.deepEqual(
      reply.trace.map((e) => [e.node, e.type]),
      [
        ["roteador", "route"],
        ["plan-and-execute", "action"],
        ["plan-and-execute", "observation"],
        ["resposta", "answer"],
      ],
    );
    assert.deepEqual(reply.trace[0], { node: "roteador", type: "route", route: "plan-and-execute", reason: "escolhi plan-and-execute", source: "router" });
    for (const event of reply.trace) assert.ok(ChatTraceEvent.safeParse(event).success);
    assert.equal(reply.metrics.llmCalls, 3);
    assert.equal(reply.metrics.latencyMs, 19.5);
    assert.equal(stored().n, 2);
  });

  it("o roteador recebe o texto da estratégia, o medidor e o sinal", async () => {
    const { conversationId } = await runProductionGraph({ message: "um" }, context());
    const loaded = await conversations.load(conversationId);
    const signal = new AbortController().signal;
    await runProductionGraph({ message: "dois", conversationId }, context({ signal }));

    const expected = buildContext({ summary: null, messages: loaded.messages, facts: [], message: "dois" }, DEFAULT_CONTEXT_BUDGET).text;
    assert.equal(routed[1]!.text, expected);
    assert.equal(runs[1]!.input, expected);
    assert.equal(routed[1]!.signal, true);
    // Um medidor por pedido, o mesmo para o roteador e a estratégia.
    assert.equal(routed[1]!.callbacks.length, 1);
    assert.deepEqual(runs[1]!.options!.callbacks, routed[1]!.callbacks);
    assert.notEqual(routed[0]!.callbacks[0], routed[1]!.callbacks[0]);
  });

  it("cada rota leva ao seu nó", async () => {
    for (const route of ["react", "plan-and-execute", "reflection"]) {
      const reply = await runProductionGraph({ message: "oi" }, context({ router: choosing(route) }));
      assert.equal(runs.at(-1)!.route, route);
      assert.equal(reply.strategy, route);
      assert.equal(reply.trace[1]!.node, route);
    }
  });

  it("com resumo refeito: summarize em contexto, antes do route", async () => {
    let id: string | undefined;
    // 8 turnos guardam 16 mensagens: o 9º pedido refaz o resumo (011).
    for (let i = 0; i < 8; i++) id = (await runProductionGraph({ message: `m${i}`, ...(id ? { conversationId: id } : {}) }, context())).conversationId;
    const reply = await runProductionGraph({ message: "de novo", conversationId: id! }, context());
    assert.deepEqual(reply.trace.slice(0, 2).map((e) => [e.node, e.type]), [["contexto", "summarize"], ["roteador", "route"]]);
  });

  it("reflect: true chega à estratégia da rota escolhida", async () => {
    const model = new ScriptedModel([structured("verdict", { approved: true, feedback: "" })]);
    const reply = await runProductionGraph({ message: "oi" }, context({ reflect: true, deps: { model, tools: [] } }));
    assert.equal(model.callCount, 1);
    assert.deepEqual(reply.reflection, { approved: true, regenerations: 0 });
    assert.ok(reply.trace.some((e) => e.type === "critique" && e.node === "react"));
  });
});

describe("runProductionGraph: override (FR-010, FR-018)", () => {
  it("com override, o roteador não é chamado e o route é do cliente", async () => {
    const reply = await runProductionGraph({ message: "oi" }, context({ override: "plan-and-execute" }));
    assert.deepEqual(routed, []);
    assert.equal(runs[0]!.route, "plan-and-execute");
    assert.deepEqual(reply.trace[0], { node: "roteador", type: "route", route: "plan-and-execute", reason: CLIENT_REASON, source: "client" });
    assert.equal(reply.metrics.llmCalls, 2);
    assert.equal(reply.metrics.latencyMs, 12.5);
  });
});

describe("runProductionGraph: falhas e prazos", () => {
  it("conversa desconhecida: rejeita antes do roteador e da estratégia", async () => {
    await assert.rejects(runProductionGraph({ message: "oi", conversationId: "nao-existe" }, context()), ConversationNotFoundError);
    assert.deepEqual([routed.length, runs.length, stored().n], [0, 0, 0]);
  });

  it("prazo durante o roteador: lança o motivo, não executa nem grava", async () => {
    const controller = new AbortController();
    const slow: Router = {
      async route() {
        controller.abort(new ExecutionTimeoutError(10));
        await sleep(1);
        return { route: "react", reason: "tarde", source: "router", llmCalls: 1, latencyMs: 1 };
      },
    };
    await assert.rejects(runProductionGraph({ message: "oi" }, context({ router: slow, signal: controller.signal })), ExecutionTimeoutError);
    assert.deepEqual([runs.length, stored().n], [0, 0]);
  });

  it("prazo durante a estratégia: lança o motivo e não grava", async () => {
    const controller = new AbortController();
    const routes = catalog({
      react: async () => {
        controller.abort(new ExecutionTimeoutError(10));
        return result({ stoppedBy: "error", error: "execução interrompida" });
      },
    });
    await assert.rejects(runProductionGraph({ message: "oi" }, context({ routes, signal: controller.signal })), ExecutionTimeoutError);
    assert.equal(stored().n, 0);
  });

  it("resposta parcial por limite ou erro: grava, com o route no trace", async () => {
    for (const stoppedBy of ["iteration-limit", "error"] as const) {
      const routes = catalog({ react: async () => result({ stoppedBy, answer: "parcial", ...(stoppedBy === "error" ? { error: "x" } : {}) }) });
      const reply = await runProductionGraph({ message: "oi" }, context({ routes }));
      assert.equal(reply.stoppedBy, stoppedBy);
      assert.equal(reply.trace[0]!.type, "route");
    }
    assert.equal(stored().n, 4);
  });
});

describe("runProductionGraph: sessão de modelo (014)", () => {
  it("cada nó marca a sua etapa antes de chamar o modelo", async () => {
    let session!: ModelSession;
    const stages: string[] = [];
    const note = () => void stages.push(session.stage);
    const { conversationId } = await runProductionGraph({ message: "um" }, context());
    await runProductionGraph(
      { message: "dois", conversationId },
      context({
        sessions: watching((s) => (session = s)),
        summarizer: { refresh: async (_id, { messages }) => (note(), { summary: null, messages, event: null }) },
        router: { route: async (text, options) => (note(), choosing("plan-and-execute").route(text, options)) },
        routes: catalog({ "plan-and-execute": async () => (note(), result()) }),
      }),
    );
    assert.deepEqual(stages, ["contexto", "roteador", "plan-and-execute"]);
  });

  it("modelUsed é o último modelo que respondeu; sem resposta, o principal", async () => {
    const none = await runProductionGraph({ message: "oi" }, context({ sessions: watching(() => {}) }));
    assert.equal(none.metrics.modelUsed, PRIMARY);
    const reserve = await runProductionGraph({ message: "oi" }, context({ sessions: watching((s) => (s.lastModel = RESERVE)) }));
    assert.equal(reserve.metrics.modelUsed, RESERVE);
  });

  it("cada pedido abre a sua sessão", async () => {
    const seen = new Set<ModelSession>();
    const ctx = context({ sessions: watching((s) => seen.add(s)) });
    await runProductionGraph({ message: "um" }, ctx);
    await runProductionGraph({ message: "dois" }, ctx);
    assert.equal(seen.size, 2);
  });
});

describe("runProductionGraph: nenhum modelo (014, US3)", () => {
  const failed = result({
    answer: "parcial",
    stoppedBy: "error",
    error: "provedor fora do ar",
    trace: [
      { type: "action", tool: "list_alerts", args: {} },
      { type: "observation", tool: "list_alerts", result: {} },
      { type: "observation", tool: "open_incident", result: {} },
      { type: "observation", tool: "list_alerts", result: {} },
      { type: "answer", text: "parcial" },
    ],
  });
  const exhausted = watching((s) => {
    s.active = "none";
    s.tried = [PRIMARY, RESERVE];
  });

  it("sessão esgotada e estratégia com erro: ModelUnavailableError com as ferramentas na ordem, sem gravar", async () => {
    const ctx = context({ sessions: exhausted, routes: catalog({ react: async () => failed }) });
    await assert.rejects(runProductionGraph({ message: "oi" }, ctx), (error) => {
      assert.ok(error instanceof ModelUnavailableError);
      assert.deepEqual(error.models, [PRIMARY, RESERVE]);
      assert.deepEqual(error.toolsExecuted, ["list_alerts", "open_incident", "list_alerts"]);
      return true;
    });
    assert.equal(stored().n, 0);
  });

  it("com o modelo respondendo, o mesmo erro continua sendo o resultado parcial", async () => {
    const reply = await runProductionGraph({ message: "oi" }, context({ routes: catalog({ react: async () => failed }) }));
    assert.equal(reply.stoppedBy, "error");
    assert.equal(stored().n, 2);
  });

  it("esgotada, mas com a resposta pronta, não vira erro", async () => {
    const reply = await runProductionGraph({ message: "oi" }, context({ sessions: exhausted }));
    assert.equal(reply.stoppedBy, "answer");
  });

  it("o prazo do pedido vence: é 504, não 503", async () => {
    const controller = new AbortController();
    const routes = catalog({
      react: async () => {
        controller.abort(new ExecutionTimeoutError(10));
        return failed;
      },
    });
    await assert.rejects(
      runProductionGraph({ message: "oi" }, context({ sessions: exhausted, routes, signal: controller.signal })),
      ExecutionTimeoutError,
    );
  });
});

describe("runProductionGraph: onProgress (015)", () => {
  const SWITCH = { from: PRIMARY, to: RESERVE, failure: "HTTP 503", attempts: 2 };
  /** Junta os avisos como o servidor faz, e guarda os campos de cada um. */
  const following = () => {
    const steps: string[][] = [];
    const progress: ChatProgress = {};
    const onProgress = (step: ChatProgress) => {
      steps.push(Object.keys(step));
      Object.assign(progress, step);
    };
    return { steps, progress, onProgress };
  };

  it("cada nó conta o que concluiu, na ordem, e o resultado é o devolvido", async () => {
    const { steps, progress, onProgress } = following();
    const reply = await runProductionGraph({ message: "oi" }, context({ onProgress }));
    assert.deepEqual(steps, [["summarize"], ["decision"], ["outcome", "metrics"], ["conversationId"], ["result"]]);
    assert.deepEqual(progress.result, reply);
    assert.equal(progress.conversationId, reply.conversationId);
    assert.deepEqual(progress.metrics, reply.metrics);
    assert.deepEqual(progress.outcome, result());
    assert.equal(progress.decision!.route, "react");
    assert.equal(progress.summarize, null);
  });

  it("a conversa que existe é conhecida antes do resumo; a desconhecida, nunca", async () => {
    const { conversationId } = await runProductionGraph({ message: "oi" }, context());
    const known = following();
    const failing: Summarizer = { refresh: async () => Promise.reject(new Error("parou")) };
    await assert.rejects(runProductionGraph({ message: "e agora?", conversationId }, context({ summarizer: failing, onProgress: known.onProgress })));
    assert.deepEqual(known.progress, { conversationId });

    const unknown = following();
    await assert.rejects(runProductionGraph({ message: "oi", conversationId: "x" }, context({ onProgress: unknown.onProgress })));
    assert.deepEqual(unknown.progress, {});
  });

  it("sem modelo: o resultado da estratégia e as métricas chegam, e o result não", async () => {
    let session!: ModelSession;
    const { progress, onProgress } = following();
    const partial = result({ stoppedBy: "error", error: "sem modelo" });
    const routes = catalog({ react: async () => ((session.active = "none"), partial) });
    const sessions = watching((s) => void (session = s));
    await assert.rejects(runProductionGraph({ message: "oi" }, context({ routes, sessions, onProgress })), ModelUnavailableError);
    assert.deepEqual(progress.outcome, partial);
    assert.equal(progress.metrics!.llmCalls, 3);
    assert.ok(!("result" in progress) && !("conversationId" in progress));
  });

  it("a troca de modelo chega mesmo se a etapa não concluir", async () => {
    let session!: ModelSession;
    const { progress, onProgress } = following();
    const routes = catalog({
      react: async () => {
        session.switched = { node: "react", ...SWITCH };
        throw new Error("defeito");
      },
    });
    const sessions = watching((s) => void (session = s));
    await assert.rejects(runProductionGraph({ message: "oi" }, context({ routes, sessions, onProgress })), /defeito/);
    assert.deepEqual(progress.fallback, { node: "react", ...SWITCH });
    assert.ok(!("outcome" in progress));
  });

  it("a conversa nova só é conhecida depois de gravada", async () => {
    const { progress, onProgress } = following();
    const broken: ConversationStore = {
      create: () => conversations.create(),
      load: (id) => conversations.load(id),
      append: async () => Promise.reject(new Error("base fora")),
      saveSummary: async () => {},
    };
    await assert.rejects(runProductionGraph({ message: "oi" }, context({ conversations: broken, onProgress })), /base fora/);
    assert.ok(!("conversationId" in progress));
    assert.ok("outcome" in progress);
  });
});
