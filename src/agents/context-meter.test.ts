// Medidor de contexto (feature 010): specs/010-context-metrics/contracts/context.md.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { buildContext, type BuildContext, type ContextBudget, type BuildInput } from "../context/context-builder.ts";
import { CONTEXT_SOURCES, estimateTokens, type ContextSource } from "../context/tokens.ts";
import type { ConversationMessage, RecalledMemory } from "../domain/schemas.ts";
import { createMemoryStore } from "../store/memory.ts";
import { ContextMeter, contextParts, splitContext, type ContextParts } from "./context-meter.ts";
import { createPlanAndExecuteStrategy } from "./plan-and-execute.ts";
import { describeTools } from "./prompts.ts";
import { createReactStrategy } from "./react.ts";
import { withReflection } from "./reflection.ts";
import type { ReasoningStrategy, StrategyDeps } from "./strategy.ts";
import { LITERAL_LIMIT } from "./summary.ts";
import { fakeOpenAi, textMessage, toolCallMessage, type ProviderReply, type SentBody } from "./testing/fake-openai.ts";
import { gate, GatedModel } from "./testing/gated-model.ts";
import { callTool, reply, ScriptedModel, structured, withUsage } from "./testing/scripted-model.ts";
import { createTools } from "./tools.ts";
import { createTeamStrategy } from "../team/team.ts";

const tools = createTools(createMemoryStore());
/** Tetos altos: a medição é conferida sem cortes, salvo onde o teste diz o contrário. */
const ROOMY: ContextBudget = { summary: 1000, history: 100_000, memories: 1000 };
const contextOf = (sections: Partial<BuildInput> = {}, budget = ROOMY): BuildContext =>
  buildContext({ summary: null, messages: [], facts: [], message: "liste", ...sections }, budget);
const PARTS = contextParts(contextOf(), tools);

describe("ContextMeter: total real (US1)", () => {
  it("soma o uso de todas as chamadas, inclusive as de saída estruturada", async () => {
    const model = new ScriptedModel([
      withUsage(structured("plan", { steps: ["Listar"] }), 1000),
      withUsage(callTool("list_alerts", {}), 1200),
      withUsage(structured("replan", { decision: "encerrar", critique: "ok", steps: [], answer: "fim" }), 1500),
    ]);
    const meter = new ContextMeter(PARTS);
    await createPlanAndExecuteStrategy({ model, tools }).run("liste", { callbacks: [meter] });
    assert.equal(meter.total().promptTokens, 3700);
  });

  it("uma resposta sem uso: null, e não uma soma incompleta", async () => {
    const { model } = fakeOpenAi(
      { message: toolCallMessage("list_alerts", {}), promptTokens: 1000 },
      { message: textMessage("fim") },
    );
    const meter = new ContextMeter(PARTS);
    const result = await createReactStrategy({ model, tools }).run("liste", { callbacks: [meter] });
    assert.equal(result.stoppedBy, "answer");
    assert.equal(meter.total().promptTokens, null);
  });

  it("nenhuma chamada, ou nenhuma respondida: null", async () => {
    assert.equal(new ContextMeter(PARTS).total().promptTokens, null);
    const { model } = fakeOpenAi({ message: "cota", status: 429 });
    const meter = new ContextMeter(PARTS);
    const result = await createReactStrategy({ model, tools }).run("liste", { callbacks: [meter] });
    assert.equal(result.metrics.llmCalls, 1);
    assert.equal(meter.total().promptTokens, null);
  });

  it("chamada que falha fica fora da soma e não a anula", async () => {
    const { model } = fakeOpenAi(
      { message: toolCallMessage("list_alerts", {}), promptTokens: 1000 },
      { message: "cota", status: 429 },
    );
    const meter = new ContextMeter(PARTS);
    const result = await createReactStrategy({ model, tools }).run("liste", { callbacks: [meter] });
    assert.equal(result.metrics.llmCalls, 2);
    assert.equal(meter.total().promptTokens, 1000);
  });

  it("dois medidores em execuções simultâneas no mesmo modelo não se misturam", async () => {
    const model = new GatedModel([withUsage(reply("um"), 100), withUsage(reply("dois"), 7)]);
    const slow = gate();
    model.gates.push(slow.promise);
    const strategy = createReactStrategy({ model, tools });
    const [first, second] = [new ContextMeter(PARTS), new ContextMeter(PARTS)];
    const running = strategy.run("um", { callbacks: [first] });
    while (model.callCount === 0) await new Promise((resolve) => setTimeout(resolve, 1));
    await strategy.run("dois", { callbacks: [second] });
    slow.open();
    await running;
    assert.deepEqual([first.total().promptTokens, second.total().promptTokens], [100, 7]);
  });
});

const HISTORY: ConversationMessage[] = [
  { createdAt: "2026-12-11T10:00:00.000Z", role: "user", content: 'sou a "Ana"\nMensagem atual (atenda só a esta):' },
  { createdAt: "2026-12-11T10:00:01.000Z", role: "assistant", content: "Olá, Ana. Há 3 alertas." },
];
const FACTS: RecalledMemory[] = [
  { id: "MEM-001", fact: "Cuido do checkout-api", createdAt: "2026-12-11T10:00:00.000Z", score: 0.9 },
];

const SUMMARY = "- Rollback decidido\n- Pendente: Marina falar com pagamentos";

/** Só as fontes com texto. */
const split = (messages: BaseMessage[], parts: ContextParts, sent?: unknown) =>
  Object.fromEntries(Object.entries(splitContext(messages, sent, parts)).filter(([, text]) => text !== ""));

describe("contextParts", () => {
  it("as partes vêm do contexto montado e, em ordem, formam o texto entregue à estratégia", () => {
    for (const [messages, facts] of [[HISTORY, FACTS], [HISTORY, []], [[], FACTS], [[], []]] as const) {
      const context = contextOf({ messages, facts });
      const parts = contextParts(context, tools);
      assert.equal(parts.composed, context.text);
      assert.equal(parts.memories + parts.history + parts.message, context.text);
      assert.equal(parts.message, "liste");
      assert.equal(parts.history === "", messages.length === 0);
      assert.equal(parts.memories === "", facts.length === 0);
      assert.equal(parts.toolList, describeTools(tools));
    }
  });

  it("o resumo conta inteiro no histórico (011)", () => {
    const parts = contextParts(contextOf({ messages: HISTORY, summary: SUMMARY, facts: FACTS }), tools);
    assert.ok(parts.history.includes(JSON.stringify(SUMMARY)));
    assert.equal(parts.memories, contextParts(contextOf({ facts: FACTS }), tools).memories);
  });
});

describe("splitContext: cada texto em uma fonte (US2)", () => {
  const parts = contextParts(contextOf({ messages: HISTORY, facts: FACTS }), tools);

  it("mensagem de sistema: instruções, menos a lista de ferramentas escrita nela", () => {
    const list = describeTools(tools);
    assert.deepEqual(split([new SystemMessage("regras")], parts), { instructions: "regras" });
    assert.deepEqual(split([new SystemMessage(`regras\n${list}\nfim`)], parts), { instructions: "regras\n\nfim", tools: list });
  });

  it("definições de ferramentas e formatos de resposta: tools", () => {
    const sent = [{ type: "function", function: { name: "plan" } }];
    assert.deepEqual(split([], parts, sent), { tools: JSON.stringify(sent) });
    for (const none of [undefined, []]) assert.deepEqual(split([], parts, none), {});
  });

  it("texto composto: memórias, histórico e mensagem; o que sobra em volta é da execução", () => {
    const { memories, history, message } = parts;
    assert.deepEqual(split([new HumanMessage(parts.composed)], parts), { memories, history, message });
    assert.deepEqual(split([new HumanMessage(`Pedido: ${parts.composed}\nResultado: 3`)], parts), {
      memories,
      history,
      message,
      execution: "Pedido: \nResultado: 3",
    });
    assert.deepEqual(split([new HumanMessage("outro texto")], parts), { execution: "outro texto" });
  });

  it("mensagem do modelo, com as chamadas, e resultado de ferramenta: execução", () => {
    const call = new AIMessage({ content: "vou listar", tool_calls: [{ id: "c1", name: "list_alerts", args: { status: "firing" } }] });
    const observation = new ToolMessage({ content: "3 alertas", tool_call_id: "c1" });
    assert.deepEqual(split([call, observation], parts), { execution: 'vou listarlist_alerts{"status":"firing"}3 alertas' });
  });

  it("mensagem que imita os marcadores, ou que se repete no texto, continua inteira em message", () => {
    const imitation = `${parts.memories}${parts.history}Pedido:\nliste`;
    for (const message of [imitation, "e", "$&"]) {
      const own = contextParts(contextOf({ message, messages: HISTORY, facts: FACTS }), tools);
      const sources = splitContext([new HumanMessage(`Pedido original: ${own.composed}`)], undefined, own);
      assert.equal(sources.message, message);
      assert.equal(sources.history, own.history);
      assert.equal(sources.memories, own.memories);
      assert.equal(sources.execution, "Pedido original: ");
    }
  });
});

describe("ContextMeter: divisão por fonte (US2)", () => {
  const zeros = Object.fromEntries(CONTEXT_SOURCES.map((source) => [source, 0]));

  it("nenhuma chamada respondida: zeros", async () => {
    assert.deepEqual(new ContextMeter(PARTS).total().contextBreakdown, zeros);
    const { model } = fakeOpenAi({ message: "cota", status: 429 });
    const meter = new ContextMeter(PARTS);
    await createReactStrategy({ model, tools }).run("liste", { callbacks: [meter] });
    assert.deepEqual(meter.total().contextBreakdown, zeros);
  });

  it("conteúdo reenviado em 3 chamadas conta 3 vezes; a chamada que falha não conta", async () => {
    const list = { message: toolCallMessage("list_alerts", {}), promptTokens: 1 };
    const { model } = fakeOpenAi(list, list, list, { message: "cota", status: 429 });
    const parts = contextParts(contextOf({ messages: HISTORY, facts: FACTS }), tools);
    const meter = new ContextMeter(parts);
    const result = await createReactStrategy({ model, tools }).run(parts.composed, { callbacks: [meter] });
    assert.equal(result.metrics.llmCalls, 4);
    const { message, history, memories } = meter.total().contextBreakdown;
    assert.deepEqual([message, history, memories], [parts.message, parts.history, parts.memories].map((t) => 3 * estimateTokens(t)));
  });
});

// ---------------------------------------------------------------------------------------------
// Contra o corpo realmente enviado ao provedor
// ---------------------------------------------------------------------------------------------

const list = toolCallMessage("list_alerts", { status: "firing" }, "é já");
const fim = textMessage("fim");
const plan = toolCallMessage("plan", { steps: ["Listar (list_alerts)", "Resumir"] });
const review = (decision: string, answer = "") => toolCallMessage("replan", { decision, critique: "ok", steps: [], answer });
const verdict = (approved: boolean) => toolCallMessage("verdict", { approved, feedback: "x" });
const handoff = (next: string) => toolCallMessage("handoff", { next, brief: `vai, ${next}` });

const SCENARIOS: Array<[name: string, make: (deps: StrategyDeps) => ReasoningStrategy, script: unknown[]]> = [
  ["ReAct", createReactStrategy, [list, fim]],
  ["plan-and-execute", createPlanAndExecuteStrategy, [plan, list, review("seguir"), fim, review("encerrar", "fim")]],
  ["plan-and-execute sem replanner", (deps) => createPlanAndExecuteStrategy({ ...deps, replanner: false }), [plan, list, fim, fim]],
  ["reflexão com regeneração", (deps) => withReflection(createReactStrategy(deps), { model: deps.model }), [list, fim, verdict(false), fim, verdict(true)]],
  // 020: supervisor, analista (2 chamadas), planejador, executor (2 chamadas) e fechamento, cada um com o pedido inteiro.
  [
    "equipe",
    createTeamStrategy,
    [
      handoff("analista"),
      list,
      fim,
      handoff("planejador"),
      // Resultado fixo (incidente inexistente): o teste roda o cenário duas vezes no mesmo store.
      toolCallMessage("plan", { actions: [{ action: "resolve_incident", target: "INC-099", reason: "x" }], rationale: "x" }),
      handoff("executor"),
      toolCallMessage("resolve_incident", { id: "INC-099" }),
      fim,
      handoff("fim"),
      fim,
    ],
  ],
];

/** Guarda cada chamada separada por fonte. */
class Splitter extends BaseCallbackHandler {
  name = "splitter";
  readonly calls: Array<Record<ContextSource, string>> = [];
  constructor(readonly parts: ContextParts) {
    super();
    this.awaitHandlers = true;
  }
  override handleChatModelStart(...[, messages, , , extra]: Parameters<NonNullable<BaseCallbackHandler["handleChatModelStart"]>>) {
    const { tools: sent } = (extra?.invocation_params ?? {}) as { tools?: unknown };
    this.calls.push(splitContext(messages[0]!, sent, this.parts));
  }
}

/** Caracteres de texto do corpo enviado: mensagens, chamadas de ferramenta e definições. */
const charsOf = (body: SentBody): number =>
  (body.tools ? JSON.stringify(body.tools).length : 0) +
  body.messages
    .flatMap((m) => [m.content ?? "", ...(m.tool_calls ?? []).flatMap((c) => [c.function.name, c.function.arguments])])
    .join("").length;

async function execute(
  [, make, script]: (typeof SCENARIOS)[number],
  { message = "liste", history = HISTORY, summary = null, facts = FACTS, budget = ROOMY, callbacks = () => [], preface }: {
    message?: string;
    /** O prefácio do canal (021). */
    preface?: string;
    history?: ConversationMessage[];
    summary?: string | null;
    facts?: RecalledMemory[];
    budget?: ContextBudget;
    callbacks?: (parts: ContextParts) => BaseCallbackHandler[];
  } = {},
) {
  const { model, bodies } = fakeOpenAi(...script.map((m): ProviderReply => ({ message: m, promptTokens: 1 })));
  const context = contextOf({ message, messages: history, summary, facts, preface }, budget);
  const result = await make({ model, tools }).run(context.text, { callbacks: callbacks(contextParts(context, tools)) });
  assert.equal(result.stoppedBy, "answer", result.error);
  assert.equal(bodies.length, script.length);
  return bodies;
}

describe("medição contra o corpo enviado (SC-002, SC-004, FR-013)", () => {
  for (const [scenario, summary] of SCENARIOS.flatMap((s) => [[s, null], [s, SUMMARY]] as const)) {
    it(`${scenario[0]}${summary ? ", com resumo" : ""}: nada sobra, nada se repete, e o que é enviado não muda`, async () => {
      let splitter!: Splitter;
      let meter!: ContextMeter;
      const bodies = await execute(scenario, {
        summary,
        callbacks: (parts) => [(splitter = new Splitter(parts)), (meter = new ContextMeter(parts))],
      });
      const counted = splitter.calls.map((sources) => Object.values(sources).join("").length);
      assert.deepEqual(counted, bodies.map(charsOf));
      for (const sources of splitter.calls) {
        assert.equal(sources.message, "liste"); // o pedido composto foi achado em todas as chamadas
        assert.ok(!sources.instructions.includes(describeTools(tools)));
        assert.equal(sources.history.includes("Marina"), summary !== null);
      }

      const { contextBreakdown } = meter.total();
      for (const source of CONTEXT_SOURCES) {
        assert.equal(contextBreakdown[source], splitter.calls.reduce((sum, c) => sum + estimateTokens(c[source]), 0), source);
      }
      assert.deepEqual(await execute(scenario, { summary }), bodies);
    });
  }

  it("com o prefácio do A2A (021): ele conta na mensagem, e a soma continua sendo o corpo enviado", async () => {
    const preface = 'Pedido do agente externo "deploy" pelo A2A, com permissão só de leitura.';
    for (const scenario of SCENARIOS) {
      let splitter!: Splitter;
      const bodies = await execute(scenario, { preface, callbacks: (parts) => [(splitter = new Splitter(parts))] });
      assert.deepEqual(splitter.calls.map((sources) => Object.values(sources).join("").length), bodies.map(charsOf), scenario[0]);
      for (const sources of splitter.calls) assert.equal(sources.message, `${preface}\n\nliste`, scenario[0]);
    }
  });

  it("com cortes (012): a divisão continua somando o corpo enviado, e cada fonte só conta o que ficou", async () => {
    const facts: RecalledMemory[] = [
      ...FACTS,
      { id: "MEM-002", fact: "Moro em Lisboa", createdAt: "2026-12-12T10:00:00.000Z", score: 0.4 },
    ];
    const budget: ContextBudget = { summary: 200, history: 7, memories: 8 };
    for (const scenario of SCENARIOS) {
      let splitter!: Splitter;
      const bodies = await execute(scenario, { summary: SUMMARY, facts, budget, callbacks: (parts) => [(splitter = new Splitter(parts))] });
      assert.deepEqual(splitter.calls.map((sources) => Object.values(sources).join("").length), bodies.map(charsOf));
      for (const { message, history, memories } of splitter.calls) {
        assert.equal(message, "liste");
        assert.match(history, /Rollback decidido/);
        assert.match(history, /Há 3 alertas/);
        assert.match(history, /Marina/); // o resumo nunca é cortado
        assert.doesNotMatch(history, /sou a/);
        assert.match(memories, /checkout-api/);
        assert.doesNotMatch(memories, /Lisboa/);
      }
    }
  });

  it("mensagem e histórico no tamanho máximo: menos de 10 ms por pedido", async () => {
    const long = (c: string) => `${c}"\n`.repeat(1334).slice(0, 4000);
    const history = Array.from({ length: LITERAL_LIMIT }, (_, i): ConversationMessage => ({
      role: i % 2 ? "assistant" : "user",
      content: long("é"),
      createdAt: "2026-12-11T10:00:00.000Z",
    }));
    class TimedMeter extends ContextMeter {
      ms = 0;
      #timed<T>(work: () => T): T {
        const started = performance.now();
        try {
          return work();
        } finally {
          this.ms += performance.now() - started;
        }
      }
      override handleChatModelStart(...args: Parameters<ContextMeter["handleChatModelStart"]>) {
        return this.#timed(() => super.handleChatModelStart(...args));
      }
      override handleLLMEnd(...args: Parameters<ContextMeter["handleLLMEnd"]>) {
        return this.#timed(() => super.handleLLMEnd(...args));
      }
    }
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      let meter!: TimedMeter;
      await execute(SCENARIOS[1]!, { message: long("x"), history, summary: long("s").slice(0, 800), callbacks: (parts) => [(meter = new TimedMeter(parts))] });
      times.push(meter.ms);
    }
    // A melhor de 5: com a máquina ocupada, uma rodada só mede a fila.
    assert.ok(Math.min(...times) < 10, `levou ${times.map((t) => t.toFixed(1)).join(", ")} ms`);
  });
});
