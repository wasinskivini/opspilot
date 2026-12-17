// runChat: carregar a conversa (007), refazer o resumo (011), executar e gravar a troca. Base `:memory:` + estratégia e
// resumo falsos.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import { composeInput, composeWithMemories } from "../context/compose.ts";
import { DEFAULT_CONTEXT_BUDGET, type ContextBudget } from "../context/context-builder.ts";
import { estimateTokens } from "../context/tokens.ts";
import { ConversationNotFoundError } from "../domain/errors.ts";
import { SqliteMemoryStore } from "../memory/memory-store.ts";
import { fakeEmbed, near, vector, type FakeEmbed } from "../memory/testing/fake-embed.ts";
import { createMemoryStore } from "../store/memory.ts";
import { SqliteConversationStore } from "../store/sqlite-conversation-store.ts";
import { runChat as runGraphChat, type ChatContext, type ChatInput } from "./conversation.ts";
import { createModelSessions } from "./model-resilience.ts";
import { createPlanAndExecuteStrategy } from "./plan-and-execute.ts";
import { createReactStrategy } from "./react.ts";
import { withReflection } from "./reflection.ts";
import type { ReasoningStrategy, RunOptions, RunResult, StrategyDeps } from "./strategy.ts";
import { createSummarizer, type Summarizer } from "./summary.ts";
import { echoSummary, readSummaryRequest } from "./testing/echo-summary.ts";
import { fakeOpenAi, textMessage, toolCallMessage } from "./testing/fake-openai.ts";
import { gate, GatedModel } from "./testing/gated-model.ts";
import { reply as say, ScriptedModel, structured, withUsage, type ScriptStep } from "./testing/scripted-model.ts";
import { createTools } from "./tools.ts";
import type { Router } from "../graph/trace.ts";
import { textLog } from "../obs/logger.ts";

const result = (over: Partial<RunResult> = {}): RunResult => ({
  answer: "resposta",
  trace: [{ type: "answer", text: "resposta" }],
  metrics: { llmCalls: 1, latencyMs: 5 },
  stoppedBy: "answer",
  ...over,
});

/** As estratégias falsas não chamam o modelo: nada é medido. */
const NO_CONTEXT = { instructions: 0, tools: 0, history: 0, memories: 0, message: 0, execution: 0 };

/** Nada ficou de fora (012). */
const NO_CUTS = { messages: 0, memories: 0, summary: false };

const FACT = "Prefiro ser chamado de Vini";
const QUESTION = "qual é o meu nome?";

let conversations: SqliteConversationStore;
let memories: SqliteMemoryStore;
let embed: FakeEmbed;
let inputs: string[];
/** Os padrões, salvo nos testes de cortes (012). */
let budget: ContextBudget;
/** Modelo só do resumo. */
let summaryModel: ScriptedModel;
let summarizer: Summarizer;
beforeEach(() => {
  budget = DEFAULT_CONTEXT_BUDGET;
  conversations = new SqliteConversationStore(":memory:");
  embed = fakeEmbed({ [QUESTION]: vector(1), [FACT]: near(0.6) });
  memories = new SqliteMemoryStore(":memory:", { embed: embed.embed });
  inputs = [];
  summaryModel = new ScriptedModel([echoSummary], { repeatLast: true });
  summarizer = createSummarizer({ model: summaryModel, conversations });
});

type Behaviour = (options: RunOptions | undefined) => Promise<RunResult>;
const fake = (behaviour: Behaviour = async () => result()): ReasoningStrategy => ({
  name: "fake",
  async run(input, options) {
    inputs.push(input);
    return behaviour(options);
  },
});

/** O contexto de antes da 013: uma estratégia já resolvida e as ferramentas dela. */
type StrategyContext = Omit<ChatContext, "routes" | "router" | "sessions" | "deps" | "reflect" | "override"> & {
  strategy: ReasoningStrategy;
  tools: StrategyDeps["tools"];
};
/** A estratégia deste arquivo entra pelo override (013): o roteador nunca é chamado, como antes do grafo. */
const neverRouter: Router = { route: async () => assert.fail("o roteador não deveria ser chamado") };
const ROUTE = "teste";
const MODEL = "teste/modelo";
function runChat(input: ChatInput, { strategy, tools, ...rest }: StrategyContext) {
  return runGraphChat(input, {
    ...rest,
    routes: { [ROUTE]: { create: () => strategy, when: "sempre" } },
    router: neverRouter,
    sessions: createModelSessions({ primary: MODEL }),
    deps: { model: new ScriptedModel([]), tools },
    reflect: false,
    override: ROUTE,
  });
}

const stored = () =>
  (conversations._db.prepare("SELECT role, content FROM messages ORDER BY id").all() as Array<{
    role: string;
    content: string;
  }>).map((r) => [r.role, r.content]);

describe("runChat", () => {
  it("conversa nova: devolve um id, executa só a mensagem e grava a troca", async () => {
    const reply = await runChat({ message: "oi" }, { conversations, memories, budget, summarizer, tools: [], strategy: fake() });

    assert.ok(reply.conversationId.length > 0);
    assert.deepEqual(inputs, ["oi"]);
    assert.deepEqual(stored(), [
      ["user", "oi"],
      ["assistant", "resposta"],
    ]);
    assert.deepEqual(reply, {
      ...result(),
      conversationId: reply.conversationId,
      // 013: a rota do cliente, o evento route e o node de cada evento; o resto como antes.
      strategy: ROUTE,
      trace: [
        { node: "roteador", type: "route", route: ROUTE, reason: "pedida no campo strategy", source: "client" },
        { node: "resposta", type: "answer", text: "resposta" },
      ],
      metrics: { ...result().metrics, historyMessages: 0, promptTokens: null, contextBreakdown: NO_CONTEXT, contextCuts: NO_CUTS, modelUsed: MODEL },
    });
  });

  it("continuação: entrega o histórico e grava a mensagem original, não o texto composto", async () => {
    const { conversationId } = await runChat({ message: "um" }, { conversations, memories, budget, summarizer, tools: [], strategy: fake() });
    const { messages: history } = await conversations.load(conversationId);
    const second = await runChat({ message: "dois", conversationId }, { conversations, memories, budget, summarizer, tools: [], strategy: fake() });

    assert.equal(second.conversationId, conversationId);
    assert.equal(second.metrics.historyMessages, 2);
    assert.equal(inputs[1], composeInput(history, "dois"));
    assert.deepEqual(stored().slice(2), [
      ["user", "dois"],
      ["assistant", "resposta"],
    ]);
  });

  it("resposta parcial também entra no histórico", async () => {
    const partial = result({ answer: "Resposta parcial: limite", stoppedBy: "iteration-limit" });
    await runChat({ message: "oi" }, { conversations, memories, budget, summarizer, tools: [], strategy: fake(async () => partial) });
    assert.deepEqual(stored()[1], ["assistant", "Resposta parcial: limite"]);
  });

  it("id desconhecido: rejeita sem executar nem gravar", async () => {
    await assert.rejects(
      runChat({ message: "oi", conversationId: "nao-existe" }, { conversations, memories, budget, summarizer, tools: [], strategy: fake() }),
      ConversationNotFoundError,
    );
    assert.deepEqual(inputs, []);
    assert.deepEqual(stored(), []);
  });

  it("sinal abortado durante a execução: rejeita com o motivo e não grava", async () => {
    const controller = new AbortController();
    const reason = new Error("prazo");
    // Como as estratégias reais: interrompida, devolve stoppedBy "error" em vez de lançar.
    const strategy = fake(async (options) => {
      assert.equal(options?.signal, controller.signal);
      controller.abort(reason);
      return result({ stoppedBy: "error", error: "execução interrompida" });
    });
    await assert.rejects(
      runChat({ message: "oi" }, { conversations, memories, budget, summarizer, tools: [], strategy, signal: controller.signal }),
      (e) => e === reason,
    );
    assert.deepEqual(stored(), []);
  });

  it("exceção ou resultado fora do contrato: rejeita e não grava", async () => {
    const boom = fake(async () => {
      throw new Error("defeito");
    });
    await assert.rejects(runChat({ message: "oi" }, { conversations, memories, budget, summarizer, tools: [], strategy: boom }), /defeito/);
    const bad = fake(async () => ({ answer: 42 }) as unknown as RunResult);
    await assert.rejects(runChat({ message: "oi" }, { conversations, memories, budget, summarizer, tools: [], strategy: bad }));
    assert.deepEqual(stored(), []);
  });
});

describe("runChat com memória (008)", () => {
  it("com userId, os fatos próximos chegam à estratégia, junto do histórico, e não são gravados na conversa", async () => {
    const { memory } = await memories.remember("vini", FACT);
    const { conversationId } = await runChat({ message: "oi" }, { conversations, memories, budget, summarizer, tools: [], strategy: fake() });
    const { messages: history } = await conversations.load(conversationId);
    const input = { message: QUESTION, conversationId, userId: "vini" };
    await runChat(input, { conversations, memories, budget, summarizer, tools: [], strategy: fake() });

    assert.equal(inputs[1], composeWithMemories([memory], composeInput(history, QUESTION)));
    assert.deepEqual(stored().slice(2), [
      ["user", QUESTION],
      ["assistant", "resposta"],
    ]);
  });

  it("sem userId, a entrada é só a mensagem e nada é calculado", async () => {
    await memories.remember("vini", FACT);
    embed.calls.length = 0;
    await runChat({ message: QUESTION }, { conversations, memories, budget, summarizer, tools: [], strategy: fake() });
    assert.deepEqual(inputs, [QUESTION]);
    assert.deepEqual(embed.calls, []);
  });

  it("conversa inexistente: rejeita antes do recall", async () => {
    await memories.remember("vini", FACT);
    embed.calls.length = 0;
    await assert.rejects(
      runChat(
        { message: QUESTION, conversationId: "nao-existe", userId: "vini" },
        { conversations, memories, budget, summarizer, tools: [], strategy: fake() },
      ),
      ConversationNotFoundError,
    );
    assert.deepEqual(embed.calls, []);
  });

  it("sinal abortado durante o recall: rejeita com o motivo, sem executar nem gravar", async () => {
    await memories.remember("vini", FACT);
    const controller = new AbortController();
    const reason = new Error("prazo");
    embed.gate = Promise.resolve().then(() => controller.abort(reason));
    await assert.rejects(
      runChat(
        { message: QUESTION, userId: "vini" },
        { conversations, memories, budget, summarizer, tools: [], strategy: fake(), signal: controller.signal },
      ),
      (e) => e === reason,
    );
    assert.deepEqual(inputs, []);
    assert.deepEqual(stored(), []);
  });
});

describe("runChat: medição de contexto (010)", () => {
  it("promptTokens é o uso informado pelo provedor", async () => {
    const strategy = createReactStrategy({ model: new ScriptedModel([withUsage(say("fim"), 321)]), tools: [] });
    const { metrics } = await runChat({ message: "oi" }, { conversations, memories, budget, summarizer, tools: [], strategy });
    assert.equal(metrics.promptTokens, 321);
  });

  it("estratégia que não repassa os callbacks: null e zeros, nunca um número inventado", async () => {
    const { metrics } = await runChat({ message: "oi" }, { conversations, memories, budget, summarizer, tools: [], strategy: fake() });
    assert.equal(metrics.promptTokens, null);
    assert.deepEqual(metrics.contextBreakdown, NO_CONTEXT);
  });

  it("contextBreakdown separa a mensagem, o histórico e os fatos", async () => {
    const strategy = createReactStrategy({ model: new ScriptedModel([say("fim")], { repeatLast: true }), tools: [] });
    const first = await runChat({ message: QUESTION }, { conversations, memories, budget, summarizer, tools: [], strategy });
    const alone = first.metrics.contextBreakdown;
    assert.equal(alone.message, estimateTokens(QUESTION));
    assert.ok(alone.instructions > 0);
    assert.deepEqual([alone.history, alone.memories], [0, 0]);

    const { conversationId } = first;
    const continued = await runChat({ message: QUESTION, conversationId }, { conversations, memories, budget, summarizer, tools: [], strategy });
    assert.ok(continued.metrics.contextBreakdown.history > 0);
    assert.deepEqual({ ...continued.metrics.contextBreakdown, history: 0 }, alone); // só o histórico mudou

    await memories.remember("vini", FACT);
    const known = await runChat({ message: QUESTION, userId: "vini" }, { conversations, memories, budget, summarizer, tools: [], strategy });
    assert.ok(known.metrics.contextBreakdown.memories > 0);
    assert.deepEqual({ ...known.metrics.contextBreakdown, memories: 0 }, alone); // só as memórias mudaram
  });
});

// ---------------------------------------------------------------------------------------------
// Resumo do histórico (011)
// ---------------------------------------------------------------------------------------------

/** Responde `rN` à mensagem `pN`. */
const counted = (): ReasoningStrategy => ({
  name: "counted",
  async run(input) {
    inputs.push(input);
    return result({ answer: input.slice(input.lastIndexOf("\n") + 1).replace("p", "r") });
  },
});

/** Um turno por número, todos na mesma conversa. */
async function talk(from: number, to: number, conversationId?: string) {
  const replies: Array<Awaited<ReturnType<typeof runChat>>> = [];
  for (let n = from; n <= to; n++) {
    const reply = await runChat(
      { message: `p${n}`, conversationId },
      { conversations, memories, budget, summarizer, tools: [], strategy: counted() },
    );
    conversationId = reply.conversationId;
    replies.push(reply);
  }
  return { conversationId: conversationId!, replies };
}

/** As mensagens dos turnos `from` a `to`. */
const turns = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => [`p${from + i}`, `r${from + i}`]).flat();

/** O que a execução recebeu: o resumo e as mensagens por inteiro. */
function received(input: string) {
  const lines = input.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as Record<string, string>);
  return {
    summary: lines.find((l) => "resumo" in l)?.resumo ?? null,
    literal: lines.flatMap((l) => l.texto ?? []),
  };
}

describe("runChat: resumo do histórico (011, US1)", () => {
  it("até o 8º turno, tudo vai por inteiro e nada é resumido", async () => {
    const { replies } = await talk(1, 8);
    assert.equal(summaryModel.callCount, 0);
    assert.deepEqual(replies.map((r) => r.metrics.historyMessages), [0, 2, 4, 6, 8, 10, 12, 14]);
    assert.deepEqual(received(inputs[7]!), { summary: null, literal: turns(1, 7) });
  });

  it("no 9º turno, o resumo das 8 primeiras mensagens e as 8 recentes por inteiro", async () => {
    const { replies } = await talk(1, 9);
    assert.equal(summaryModel.callCount, 1);
    assert.deepEqual(received(inputs[8]!), { summary: turns(1, 4).join(" "), literal: turns(5, 8) });
    assert.equal(replies[8]!.metrics.historyMessages, 8);
  });

  it("no 13º turno, o resumo junta o anterior às mensagens novas, sem reler as antigas", async () => {
    await talk(1, 13);
    assert.deepEqual(summaryModel.received.map(readSummaryRequest).map((r) => [r.previous, r.messages.map((m) => m.texto)]), [
      [null, turns(1, 4)],
      [turns(1, 4).join(" "), turns(5, 8)],
    ]);
    assert.deepEqual(received(inputs[12]!), { summary: turns(1, 8).join(" "), literal: turns(9, 12) });
  });

  it("o resumo conta em history, e a chamada dele não entra em llmCalls nem promptTokens", async () => {
    const { conversationId } = await talk(1, 8);
    summaryModel = new ScriptedModel([withUsage(say("x".repeat(400)), 999)]);
    const strategy = createReactStrategy({ model: new ScriptedModel([withUsage(say("fim"), 50)]), tools: [] });
    const { metrics } = await runChat(
      { message: "p9", conversationId },
      { conversations, memories, budget, tools: [], strategy, summarizer: createSummarizer({ model: summaryModel, conversations }) },
    );
    assert.equal(summaryModel.callCount, 1);
    assert.deepEqual([metrics.llmCalls, metrics.promptTokens], [1, 50]);
    assert.ok(metrics.contextBreakdown.history > 100, String(metrics.contextBreakdown.history)); // só o resumo já são 100
    assert.equal(metrics.contextBreakdown.message, 1);
  });

  it("recall e resumo correm em paralelo", async () => {
    const { conversationId } = await talk(1, 8);
    const slow = new GatedModel([echoSummary]);
    const held = gate();
    slow.gates.push(held.promise);
    await memories.remember("vini", FACT);
    embed.calls.length = 0;
    const running = runChat(
      { message: QUESTION, conversationId, userId: "vini" },
      { conversations, memories, budget, tools: [], strategy: fake(), summarizer: createSummarizer({ model: slow, conversations }) },
    );
    const bothStarted = () => slow.callCount === 1 && embed.calls.flat().includes(QUESTION);
    for (let i = 0; i < 500 && !bothStarted(); i++) await new Promise((r) => setTimeout(r, 1));
    assert.ok(bothStarted());
    assert.equal(inputs.length, 8); // a execução espera pelo resumo
    held.open();
    await running;
    assert.equal(inputs.length, 9);
  });

  it("conversa inexistente: nenhuma chamada de resumo", async () => {
    await assert.rejects(talk(1, 1, "nao-existe"), ConversationNotFoundError);
    assert.equal(summaryModel.callCount, 0);
  });
});

const dir = await mkdtemp(join(tmpdir(), "opspilot-resumo-"));
after(() => rm(dir, { recursive: true, force: true }));

describe("runChat: resumir só quando vale a pena (011, US2)", () => {
  /** Abre as conversas num arquivo, com o mesmo modelo de resumo. */
  function reopen(path: string): void {
    conversations.close();
    conversations = new SqliteConversationStore(path);
    summarizer = createSummarizer({ model: summaryModel, conversations });
  }

  it("20 turnos, com a base reaberta no meio e outra conversa intercalada: 3 resumos, e nada fica invisível", async () => {
    const path = join(dir, "vinte.db");
    reopen(path);
    let id: string | undefined;
    let other: string | undefined;
    const summarizedAt: number[] = [];
    const literals: number[] = [];
    for (let n = 1; n <= 20; n++) {
      if (n === 11) reopen(path);
      const calls = summaryModel.callCount;
      const turn = await talk(n, n, id);
      id = turn.conversationId;
      if (summaryModel.callCount > calls) summarizedAt.push(n);
      const { summary, literal } = received(inputs.at(-1)!);
      literals.push(literal.length);
      assert.equal([...(summary === null ? [] : [summary]), ...literal].join(" "), turns(1, n - 1).join(" "), `turno ${n}`);

      other = (await talk(n + 100, n + 100, other)).conversationId;
      assert.doesNotMatch(inputs.at(-1)!, /"[pr]\d\d?[ "]/, "a outra conversa recebeu algo desta");
    }
    assert.deepEqual(summarizedAt, [9, 13, 17]); // SC-001
    assert.equal(summaryModel.callCount, 6); // 3 de cada conversa
    assert.deepEqual(literals, [0, 2, 4, 6, 8, 10, 12, 14, 8, 10, 12, 14, 8, 10, 12, 14, 8, 10, 12, 14]); // SC-002
    const own = conversations._db.prepare("SELECT content FROM messages WHERE conversation_id = ? ORDER BY id").all(id!);
    assert.deepEqual(own.map((m) => m.content), turns(1, 20)); // FR-015
  });

  it("conversa anterior à feature, com 60 mensagens: resume 40, depois 14, e entra no ciclo", async () => {
    const id = await conversations.create();
    await conversations.append(id, turns(1, 30).map((content, i) => ({ role: i % 2 ? "assistant" : "user", content })));
    const { replies } = await talk(31, 36, id);
    assert.deepEqual(summaryModel.received.map((r) => readSummaryRequest(r).messages.length), [40, 14, 8]);
    assert.deepEqual(replies.map((r) => r.metrics.historyMessages), [16, 8, 10, 12, 14, 8]);
  });

  it("pedido atrasado usa o próprio resumo e não substitui o que cobre mais (FR-014)", async () => {
    const { conversationId } = await talk(1, 8);
    const model = new GatedModel([echoSummary], { repeatLast: true });
    const held = gate();
    model.gates.push(held.promise);
    summarizer = createSummarizer({ model, conversations });
    const late = runChat(
      { message: "atrasado", conversationId },
      { conversations, memories, budget, summarizer, tools: [], strategy: fake() },
    );
    for (let i = 0; i < 500 && model.callCount === 0; i++) await new Promise((r) => setTimeout(r, 1));
    await talk(9, 13, conversationId);
    assert.equal(model.callCount, 3);
    held.open();
    assert.equal((await late).metrics.historyMessages, 8);
    assert.deepEqual(received(inputs.at(-1)!), { summary: turns(1, 4).join(" "), literal: turns(5, 8) });
    assert.equal((await conversations.load(conversationId)).summary?.summary, turns(1, 8).join(" "));
  });

  it("o histórico não cresce com a conversa: mesmo tamanho no 9º e no 37º turno (SC-005)", async () => {
    summaryModel = new ScriptedModel([say("y".repeat(600))], { repeatLast: true });
    summarizer = createSummarizer({ model: summaryModel, conversations });
    const strategy = fake(async () => result({ answer: "z".repeat(200) }));
    let conversationId: string | undefined;
    for (let n = 1; n <= 37; n++) {
      const message = String(n).padStart(100, "0");
      const reply = await runChat({ message, conversationId }, { conversations, memories, budget, summarizer, tools: [], strategy });
      conversationId = reply.conversationId;
    }
    assert.equal(summaryModel.callCount, 8);
    assert.equal(inputs[36]!.length, inputs[8]!.length);
    assert.equal(inputs[35]!.length, inputs[11]!.length); // o pico do ciclo, com 14 mensagens
  });
});

describe("runChat: o resumo nunca derruba o pedido (011, US3)", () => {
  /** Resumo que segue o roteiro, com o log guardado em vez de impresso. */
  function script(...steps: ScriptStep[]): string[] {
    const lines: string[] = [];
    summaryModel = new ScriptedModel(steps, { repeatLast: true });
    summarizer = createSummarizer({ model: summaryModel, conversations, log: textLog((line) => void lines.push(line)) });
    return lines;
  }
  const down = new Error("fora do ar");

  it("falha no 9º turno: tudo por inteiro, e o 10º resume o que ficou", async () => {
    const lines = script(down, echoSummary);
    await talk(1, 10);
    assert.deepEqual(received(inputs[8]!), { summary: null, literal: turns(1, 8) });
    assert.deepEqual(received(inputs[9]!), { summary: turns(1, 5).join(" "), literal: turns(6, 9) });
    assert.equal(lines.length, 1);
  });

  it("falhas do 9º ao 14º turno: no máximo 16 por inteiro, as mais recentes; o 15º recupera tudo", async () => {
    script(down, down, down, down, down, down, echoSummary);
    const { replies } = await talk(1, 15);
    assert.deepEqual(replies.slice(8).map((r) => r.metrics.historyMessages), [16, 16, 16, 16, 16, 16, 8]);
    assert.deepEqual(received(inputs[13]!), { summary: null, literal: turns(6, 13) });
    assert.deepEqual(received(inputs[14]!), { summary: turns(1, 10).join(" "), literal: turns(11, 14) });
    assert.equal(summaryModel.callCount, 7);
  });

  it("falha ao refazer: o resumo anterior continua no contexto e na base", async () => {
    script(echoSummary, down);
    const { conversationId } = await talk(1, 13);
    assert.deepEqual(received(inputs[12]!), { summary: turns(1, 4).join(" "), literal: turns(5, 12) });
    assert.equal((await conversations.load(conversationId)).summary?.summary, turns(1, 4).join(" "));
  });

  it("execução que falha depois do resumo pronto: o resumo fica guardado, e a troca não é gravada", async () => {
    const { conversationId } = await talk(1, 8);
    const boom = fake(async () => {
      throw new Error("defeito");
    });
    await assert.rejects(
      runChat({ message: "p9", conversationId }, { conversations, memories, budget, summarizer, tools: [], strategy: boom }),
      /defeito/,
    );
    assert.equal(stored().length, 16);
    await talk(9, 9, conversationId);
    assert.equal(summaryModel.callCount, 1); // reaproveitado
  });
});

// ---------------------------------------------------------------------------------------------
// Orçamento de contexto (012)
// ---------------------------------------------------------------------------------------------

describe("runChat: o contexto montado chega inteiro à estratégia", () => {
  it("com fatos, resumo e mensagens: estratégia, crítico e regeneração recebem o mesmo texto", async () => {
    await memories.remember("vini", FACT);
    const { conversationId } = await talk(1, 8);
    const critic = new ScriptedModel([
      structured("verdict", { approved: false, feedback: "cite o id" }),
      say("agora sim"),
      structured("verdict", { approved: true, feedback: "" }),
    ]);
    const reply = await runChat(
      { message: QUESTION, conversationId, userId: "vini" },
      { conversations, memories, budget, summarizer, tools: [], strategy: withReflection(fake(), { model: critic }) },
    );
    assert.deepEqual(reply.reflection, { approved: true, regenerations: 1 });
    const input = inputs.at(-1)!;
    assert.match(input, /Prefiro ser chamado de Vini/);
    assert.deepEqual(received(input), { summary: turns(1, 4).join(" "), literal: turns(5, 8) });
    assert.ok(input.endsWith(`:\n${QUESTION}`));
    assert.equal(critic.received.length, 3); // crítico, regeneração, crítico
    for (const messages of critic.received) assert.ok(String(messages.at(-1)!.content).includes(input));
  });

  it("a estratégia recebe o medidor e o sinal do pedido", async () => {
    const { signal } = new AbortController();
    let options: RunOptions | undefined;
    const strategy = fake(async (given) => ((options = given), result()));
    await runChat({ message: "oi" }, { conversations, memories, budget, summarizer, tools: [], strategy, signal });
    assert.equal(options?.signal, signal);
    assert.equal(options?.callbacks?.length, 1);
  });
});

describe("runChat: tetos do contexto (012, US1)", () => {
  const snapshot = () =>
    JSON.stringify([
      stored(),
      conversations._db.prepare("SELECT conversation_id, summary, covered_until FROM conversation_summaries").all(),
      memories._db.prepare("SELECT id, user_id, fact FROM memories").all(),
    ]);

  it("as mensagens que não cabem ficam fora, historyMessages conta as que foram, e nada guardado muda", async () => {
    await memories.remember("vini", FACT);
    const { conversationId } = await talk(1, 9);
    const before = snapshot();
    budget = { summary: 200, history: 3, memories: 0 }; // cada `pN` e `rN` é 1 token
    const { metrics } = await runChat(
      { message: QUESTION, conversationId, userId: "vini" },
      { conversations, memories, budget, summarizer, tools: [], strategy: fake() },
    );
    assert.deepEqual(received(inputs.at(-1)!), { summary: turns(1, 4).join(" "), literal: ["r8", "p9", "r9"] });
    assert.doesNotMatch(inputs.at(-1)!, /Vini/);
    assert.equal(metrics.historyMessages, 3);
    assert.deepEqual(stored().slice(0, 18), JSON.parse(before)[0]);
    assert.deepEqual(JSON.parse(snapshot()).slice(1), JSON.parse(before).slice(1));
  });

  it("o teto não muda quando o resumo é refeito nem o que entra nele: a mensagem cortada entra no seguinte", async () => {
    const summarized = async (given: ContextBudget) => {
      budget = given;
      summaryModel = new ScriptedModel([echoSummary], { repeatLast: true });
      summarizer = createSummarizer({ model: summaryModel, conversations });
      const at: number[] = [];
      let id: string | undefined;
      for (let n = 1; n <= 17; n++) {
        const calls = summaryModel.callCount;
        id = (await talk(n, n, id)).conversationId;
        if (summaryModel.callCount > calls) at.push(n);
      }
      return { at, requests: summaryModel.received.map(readSummaryRequest) };
    };
    const tight = await summarized({ summary: 200, history: 1, memories: 300 });
    assert.deepEqual(received(inputs[7]!), { summary: null, literal: ["r7"] });
    assert.deepEqual(tight.at, [9, 13, 17]);
    assert.deepEqual(tight.requests[0]!.messages.map((m) => m.texto), turns(1, 4));
    assert.deepEqual(tight, await summarized(DEFAULT_CONTEXT_BUDGET));
  });

  it("tetos em zero: a execução recebe só a mensagem, como numa conversa nova", async () => {
    await memories.remember("vini", FACT);
    const { conversationId } = await talk(1, 9);
    budget = { summary: 0, history: 0, memories: 0 };
    const { metrics } = await runChat(
      { message: QUESTION, conversationId, userId: "vini" },
      { conversations, memories, budget, summarizer, tools: [], strategy: fake() },
    );
    assert.equal(inputs.at(-1), QUESTION);
    assert.equal(metrics.historyMessages, 0);
  });
});

describe("runChat: o mesmo contexto em qualquer estratégia (012, US2)", () => {
  const tools = createTools(createMemoryStore());
  const list = toolCallMessage("list_alerts", { status: "firing" });
  const fim = textMessage("fim");
  const plan = toolCallMessage("plan", { steps: ["Listar (list_alerts)", "Resumir"] });
  const review = (decision: string, answer = "") => toolCallMessage("replan", { decision, critique: "ok", steps: [], answer });
  const verdict = (approved: boolean) => toolCallMessage("verdict", { approved, feedback: "x" });
  const reflected = (make: (deps: StrategyDeps) => ReasoningStrategy) => (deps: StrategyDeps) =>
    withReflection(make(deps), { model: deps.model });
  const planned = [plan, list, review("seguir"), fim, review("encerrar", "fim")];
  const regenerated = [verdict(false), fim, verdict(true)];
  const STRATEGIES: Array<[name: string, make: (deps: StrategyDeps) => ReasoningStrategy, script: unknown[]]> = [
    ["react", createReactStrategy, [list, fim]],
    ["plan-and-execute", createPlanAndExecuteStrategy, planned],
    ["react com reflexão", reflected(createReactStrategy), [list, fim, ...regenerated]],
    ["plan-and-execute com reflexão", reflected(createPlanAndExecuteStrategy), [...planned, ...regenerated]],
  ];

  it("todas as chamadas levam o mesmo texto, já cortado, e as instruções e ferramentas não mudam", async () => {
    await memories.remember("vini", FACT);
    const sent = async ([, make, script]: (typeof STRATEGIES)[number], given: ContextBudget) => {
      const { conversationId } = await talk(1, 9); // uma conversa igual para cada execução
      const { model, bodies } = fakeOpenAi(...script.map((message) => ({ message })));
      let input = "";
      const strategy = make({ model, tools });
      const spy: ReasoningStrategy = { name: "spy", run: (text, options) => strategy.run((input = text), options) };
      const reply = await runChat(
        { message: QUESTION, conversationId, userId: "vini" },
        { conversations, memories, budget: given, summarizer, tools, strategy: spy },
      );
      assert.equal(reply.stoppedBy, "answer", reply.error);
      assert.equal(bodies.length, script.length);
      return { input, bodies };
    };
    const tight: ContextBudget = { summary: 0, history: 3, memories: 0 };
    const delivered = new Set<string>();
    for (const strategy of STRATEGIES) {
      const [cut, whole] = [await sent(strategy, tight), await sent(strategy, DEFAULT_CONTEXT_BUDGET)];
      delivered.add(cut.input);
      for (const body of cut.bodies) {
        const texts = body.messages.map((m) => m.content ?? "");
        assert.ok(texts.some((text) => text.includes(cut.input)), `${strategy[0]}: chamada sem o contexto montado`);
        for (const gone of ["r4", "p5", "r7", "p8", "Vini"]) {
          assert.ok(texts.every((text) => !new RegExp(`\\b${gone}\\b`).test(text)), `${strategy[0]}: "${gone}" deveria ter saído`);
        }
      }
      const fixed = ({ bodies }: typeof cut) => bodies.map((b) => [b.messages.filter((m) => m.role === "system"), b.tools]);
      assert.deepEqual(fixed(cut), fixed(whole), strategy[0]);
      assert.notEqual(cut.input, whole.input);
    }
    assert.equal(delivered.size, 1);
  });
});

describe("runChat: contextCuts (012, US4)", () => {
  const cutsWith = async (given: ContextBudget, conversationId: string) => {
    budget = given;
    const { metrics } = await runChat(
      { message: QUESTION, conversationId, userId: "vini" },
      { conversations, memories, budget, summarizer, tools: [], strategy: fake() },
    );
    const { summary, literal } = received(inputs.at(-1)!);
    assert.equal(metrics.historyMessages, literal.length);
    return { cuts: metrics.contextCuts, summary, literal };
  };

  it("diz o que saiu de cada seção, sozinha ou junto das outras", async () => {
    await memories.remember("vini", FACT);
    const cases: Array<[given: Partial<ContextBudget>, expected: object]> = [
      [{}, NO_CUTS],
      [{ history: 4 }, { ...NO_CUTS, messages: 6 }],
      [{ memories: 1 }, { ...NO_CUTS, memories: 1 }],
      [{ summary: 2 }, NO_CUTS], // o resumo nunca é cortado: só sai com zero
      [{ summary: 0 }, { ...NO_CUTS, summary: true }],
      [{ history: 0, memories: 0, summary: 0 }, { messages: 10, memories: 1, summary: true }],
    ];
    for (const [given, expected] of cases) {
      const { conversationId } = await talk(1, 9); // resumo das 8 primeiras e 10 por inteiro
      assert.deepEqual((await cutsWith({ ...DEFAULT_CONTEXT_BUDGET, ...given }, conversationId)).cuts, expected);
    }
  });

  it("a mensagem cortada em parte conta, e também foi enviada", async () => {
    const id = await conversations.create();
    await conversations.append(id, [{ role: "user", content: "oi" }, { role: "assistant", content: "x".repeat(100) }]);
    const { cuts, literal } = await cutsWith({ ...DEFAULT_CONTEXT_BUDGET, history: 5 }, id);
    assert.deepEqual(literal, [`${"x".repeat(19)}…`]);
    assert.equal(cuts.messages, 2);
  });

  it("as que o limite de 16 já tinha deixado de fora não contam", async () => {
    summarizer = createSummarizer({ model: new ScriptedModel([new Error("fora do ar")]), conversations, log: () => {} });
    const id = await conversations.create();
    await conversations.append(id, turns(1, 12).map((content, i) => ({ role: i % 2 ? "assistant" : "user", content })));
    assert.deepEqual((await cutsWith(DEFAULT_CONTEXT_BUDGET, id)).cuts, NO_CUTS);
  });
});
