// Integração do POST /chat (FR-022): o servidor sobe numa porta efêmera em 127.0.0.1 e é chamado
// com o fetch nativo. Estratégias falsas e determinísticas; o ScriptedModel só atende a reflexão.
import assert from "node:assert/strict";
import { once } from "node:events";
import { request, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { createLearner, type Learner } from "../agents/learning.ts";
import { createModelSessions, type ModelSessions } from "../agents/model-resilience.ts";
import { createModels } from "../agents/model.ts";
import { RunResult, type ReasoningStrategy, type RunOptions, type StrategyDeps } from "../agents/strategy.ts";
import { createSummarizer, type Summarizer } from "../agents/summary.ts";
import { createTools } from "../agents/tools.ts";
import { echoSummary } from "../agents/testing/echo-summary.ts";
import { gate, GatedModel } from "../agents/testing/gated-model.ts";
import { textMessage, toolCallMessage, type SentBody } from "../agents/testing/fake-openai.ts";
import { fakeProvider, type ProviderAnswer } from "../agents/testing/fake-provider.ts";
import { callTool, reply as say, ScriptedModel, structured, withUsage, type ScriptStep } from "../agents/testing/scripted-model.ts";
import { DEFAULT_CONTEXT_BUDGET, type ContextBudget } from "../context/context-builder.ts";
import { composeInput, composeWithMemories } from "../context/compose.ts";
import { RequestNotFoundError } from "../domain/errors.ts";
import { SqliteMemoryStore } from "../memory/memory-store.ts";
import { fakeEmbed, near, vector, type FakeEmbed } from "../memory/testing/fake-embed.ts";
import type { ConversationStore } from "../store/conversation-store.ts";
import type { RequestRecord, RequestStore } from "../store/request-store.ts";
import { SqliteConversationStore } from "../store/sqlite-conversation-store.ts";
import { SqliteRequestStore } from "../store/sqlite-request-store.ts";
import { createMemoryStore } from "../store/memory.ts";
import { HAPPY, handoff, OPEN_CHECKOUT } from "../team/testing/team-script.ts";
import { ChatResponse, ErrorBody, RequestResponse, StatsResponse } from "./schemas.ts";
import { createRouter } from "../graph/router.ts";
import { ROUTES, type RouteCatalog } from "../graph/routes.ts";
import { attributeNodes, CLIENT_REASON, FALLBACK_REASON, type RouteDecision, type Router, type RoutingResult } from "../graph/trace.ts";
import { createApp, listen, SETTLE_MS } from "./server.ts";
import type { Log, LogEvent } from "../obs/events.ts";
import { createLogger, textLog } from "../obs/logger.ts";

// ---------------------------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------------------------

/** A origem liberada no harness (017). */
const ORIGIN = "http://localhost:5173";

const QUESTION = "Quais alertas estão disparando agora?";
const ANSWER = "Há 3 alertas disparando: ALT-001, ALT-002 e ALT-003.";

function result(over: Partial<RunResult> = {}): RunResult {
  return {
    answer: ANSWER,
    trace: [
      { type: "thought", text: "Vou listar os alertas disparando." },
      { type: "action", tool: "list_alerts", args: { status: "firing" } },
      {
        type: "observation",
        tool: "list_alerts",
        result: { alerts: [{ id: "ALT-001" }, { id: "ALT-002" }, { id: "ALT-003" }] },
      },
      { type: "answer", text: ANSWER },
    ],
    metrics: { llmCalls: 2, latencyMs: 12.5 },
    stoppedBy: "answer",
    ...over,
  };
}

type Tools = StrategyDeps["tools"];
type Behaviour = (input: string, options: RunOptions | undefined, tools: Tools) => Promise<RunResult>;

const BEHAVIOURS: Record<string, Behaviour> = {
  react: async () => result(),
  "plan-and-execute": async () =>
    result({ trace: [{ type: "plan", steps: ["Listar os alertas disparando (list_alerts)"] }, ...result().trace] }),
  "partial-limit": async () =>
    result({
      answer: "Resposta parcial: limite de 10 iterações atingido. Ferramentas executadas: list_alerts.",
      stoppedBy: "iteration-limit",
    }),
  "partial-error": async () =>
    result({
      answer: "Resposta parcial: a execução falhou (provedor fora do ar). Nenhuma ferramenta foi executada.",
      trace: [{ type: "answer", text: "Resposta parcial: a execução falhou (provedor fora do ar)." }],
      metrics: { llmCalls: 1, latencyMs: 3 },
      stoppedBy: "error",
      error: "provedor fora do ar",
    }),
  "bad-contract": async () => ({ answer: 42 }) as unknown as RunResult,
  throws: async () => {
    throw new Error("defeito: senha=hunter2 em db.ts:42");
  },
};

interface Call {
  strategy: string;
  input: string;
  /** Nomes das ferramentas recebidas pela fábrica da estratégia. */
  tools: string[];
  options: RunOptions | undefined;
}

interface Harness {
  base: string;
  model: ScriptedModel;
  /** Fábricas chamadas (estratégias criadas), na ordem. */
  created: string[];
  /** Execuções (`run`), na ordem. */
  calls: Call[];
  /** Base das conversas, em `:memory:`. */
  conversations: SqliteConversationStore;
  /** Base dos pedidos, em `:memory:` (015). */
  requests: SqliteRequestStore;
  /** Base das memórias, em `:memory:`, com o cálculo falso de `embed`. */
  memories: SqliteMemoryStore;
  embed: FakeEmbed;
  /** Modelo só do refletor de aprendizado: não altera as contagens de `model`. */
  analyst: ScriptedModel;
  learner: Learner;
  /** O log do servidor e dos módulos, linha a linha, como sairia no stderr (015). */
  stderr: string[];
  /** Linhas de log do refletor. */
  learnLog: string[];
  /** Modelo só do resumo do histórico. */
  summaryModel: ScriptedModel;
  /** Linhas de log do resumo. */
  summaryLog: string[];
  /** Espera os aprendizados em curso, fecha o servidor e as bases. */
  close(): Promise<void>;
}

const learned = (fact: string) => structured("learning", { hasLearning: true, fact });
const NOTHING = structured("learning", { hasLearning: false, fact: "" });
/** Análise que aprende a própria mensagem, tirada do texto que o refletor recebe. */
const echo: ScriptStep = (messages) => {
  const text = String(messages.at(-1)!.content);
  return learned(JSON.parse(text.slice(text.indexOf('"'))));
};

/** Refletor que não faz nada, para os testes que só criam o app. */
const inert: Learner = { learn: () => {}, drain: async () => {} };
/** Nunca resume, pelo mesmo motivo. */
const forgetful: Summarizer = { refresh: async (_id, { messages }) => ({ summary: null, messages, event: null }) };
/** Roteador que não chama o modelo (013): sempre a mesma rota, sem custo. */
const fixedRouter = (route: string, over: Partial<RoutingResult> = {}): Router => ({
  route: async () => ({ route, reason: `sempre ${route}`, source: "router", llmCalls: 0, latencyMs: 0, ...over }),
});

/** Espera uma condição que acontece depois da resposta (o aprendizado). */
async function until(done: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (done()) return;
    await sleep(5);
  }
  assert.fail(`não aconteceu em 1 s: ${what}`);
}

/** Cada acontecimento em texto, em `lines`, como nos benches, e em JSON, em `stderr`, como no servidor (015). */
const logTo = (lines: string[], stderr: string[]): Log => {
  const text = textLog((line) => void lines.push(line));
  const json = createLogger({ write: (line) => void stderr.push(line) });
  return (entry) => (text(entry), json(entry));
};

/** Uma linha do log, lida de volta. */
type Entry = { ts: string; level: string; event: LogEvent["event"]; requestId?: string } & Record<string, unknown>;
const entries = (h: Pick<Harness, "stderr">): Entry[] => h.stderr.map((line) => JSON.parse(line) as Entry);
const eventsOf = (h: Pick<Harness, "stderr">, event: Entry["event"]): Entry[] => entries(h).filter((e) => e.event === event);

/** Sobe um app com o catálogo falso (mais `extra`) e o prazo dado. `wrap` troca o store visto pelo app. */
/** Os métodos do A2A (021), repassados pelos stores falsos dos testes do registro. */
const passthrough = (store: RequestStore) => ({
  loadFor: (client: string, id: string) => store.loadFor(client, id),
  findByMessage: (client: string, messageId: string) => store.findByMessage(client, messageId),
  ownsContext: (client: string, conversationId: string) => store.ownsContext(client, conversationId),
});

async function start({
  timeoutMs,
  extra = {},
  vectors,
  tools = [],
  wrap = (store) => store,
  wrapRequests = (store) => store,
  // Todo veredito aprova: por padrão, só a reflexão chama o modelo.
  model = new ScriptedModel([structured("verdict", { approved: true, feedback: "" })], { repeatLast: true }),
  routes,
  router = fixedRouter("react"),
  sessions = createModelSessions({ primary: MODEL }),
  learning = [NOTHING],
  analyst = new ScriptedModel(learning, { repeatLast: true }),
  summaries = [echoSummary],
  summaryModel = new ScriptedModel(summaries, { repeatLast: true }),
  budget = DEFAULT_CONTEXT_BUDGET,
  live,
  stderr = [],
}: {
  timeoutMs?: number;
  extra?: Record<string, Behaviour>;
  /** Proximidade entre textos, para o recall. */
  vectors?: Record<string, Float32Array>;
  /** Ferramentas do agente, antes das de memória. */
  tools?: Tools;
  wrap?: (store: ConversationStore) => ConversationStore;
  wrapRequests?: (store: RequestStore) => RequestStore;
  model?: ScriptedModel;
  /** No lugar das rotas falsas: as estratégias reais (`ROUTES`), com o roteiro em `model`. */
  routes?: RouteCatalog;
  /** Padrão: escolhe `react` sem chamar o modelo, para as contagens de antes da 013 valerem. */
  router?: Router;
  /** Padrão: sem reserva e sem ligação com o modelo falso. */
  sessions?: ModelSessions;
  /** Roteiro do refletor (repete o último passo). Padrão: nada a aprender. */
  learning?: ScriptStep[];
  analyst?: ScriptedModel;
  /** Roteiro do resumo (repete o último passo). Padrão: os textos das mensagens, em sequência. */
  summaries?: ScriptStep[];
  summaryModel?: ScriptedModel;
  /** Tetos do contexto (012). Padrão: os do servidor. */
  budget?: ContextBudget;
  /** O modelo da fábrica (014), no lugar dos três roteiros: estratégias, refletor e resumo, como no servidor real. */
  live?: StrategyDeps["model"];
  /** Para o modelo e o roteador, criados fora daqui, escreverem no mesmo log. */
  stderr?: string[];
} = {}): Promise<Harness> {
  const conversations = new SqliteConversationStore(":memory:");
  const requests = new SqliteRequestStore(":memory:");
  const embed = fakeEmbed(vectors);
  const memories = new SqliteMemoryStore(":memory:", { embed: embed.embed });
  const created: string[] = [];
  const calls: Call[] = [];
  const fakes: RouteCatalog = Object.fromEntries(
    Object.entries({ ...BEHAVIOURS, ...extra }).map(([name, behaviour]) => [
      name,
      {
        when: `quando ${name}`,
        create: (deps: StrategyDeps): ReasoningStrategy => {
          created.push(name);
          return {
            name,
            async run(input, options) {
              calls.push({ strategy: name, input, options, tools: deps.tools.map((t) => t.name) });
              return behaviour(input, options, deps.tools);
            },
          };
        },
      },
    ]),
  );
  const learnLog: string[] = [];
  const learner = createLearner({ model: live ?? analyst, memories, log: logTo(learnLog, stderr) });
  const summaryLog: string[] = [];
  const seen = wrap(conversations);
  const summarizer = createSummarizer({ model: live ?? summaryModel, conversations: seen, log: logTo(summaryLog, stderr) });
  const app = createApp({
    routes: routes ?? fakes,
    router,
    sessions,
    deps: { model: live ?? model, tools },
    conversations: seen,
    requests: wrapRequests(requests),
    log: createLogger({ write: (line) => void stderr.push(line) }),
    memories,
    learner,
    summarizer,
    budget,
    origins: [ORIGIN],
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  });
  const server: Server = await listen(app, { port: 0, host: "127.0.0.1" });
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    model,
    created,
    calls,
    conversations,
    requests,
    memories,
    embed,
    analyst,
    learner,
    stderr,
    learnLog,
    summaryModel,
    summaryLog,
    async close() {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      await learner.drain();
      conversations.close();
      requests.close();
      memories.close();
    },
  };
}

interface Reply {
  status: number;
  /** O cabeçalho `X-Request-Id` (015). */
  header: string | null;
  body: unknown;
  ms: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** POST /chat. `raw` manda o corpo como está (JSON malformado, texto puro). */
async function post(
  h: Harness,
  body: unknown,
  { raw, contentType = "application/json", signal, path = "/chat" }: {
    raw?: string;
    contentType?: string;
    signal?: AbortSignal;
    path?: string;
  } = {},
): Promise<Reply> {
  const started = performance.now();
  const response = await fetch(`${h.base}${path}`, {
    method: "POST",
    headers: { "content-type": contentType },
    body: raw ?? JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  const reply = { status: response.status, header: response.headers.get("x-request-id"), body: await response.json() };
  // Toda resposta do /chat traz o id nos dois lugares; as outras rotas, em nenhum (015, FR-001).
  const { requestId } = reply.body as { requestId?: string };
  if (path === "/chat") assert.match(String(requestId), UUID);
  assert.equal(requestId ?? null, reply.header);
  return { ...reply, ms: performance.now() - started };
}

/** Um id qualquer, para os corpos que não saem do servidor (015). */
const REQUEST_ID = "00000000-0000-4000-8000-000000000000";

/** O modelo principal das sessões do harness (014). */
const MODEL = "teste/modelo";
const NO_CONTEXT = { instructions: 0, tools: 0, history: 0, memories: 0, message: 0, execution: 0 };

/** Nada ficou de fora por orçamento (012). */
const NO_CUTS = { messages: 0, memories: 0, summary: false };

/**
 * O resultado da estratégia como sai no `/chat`: mais a conversa, a métrica do histórico e a medição de contexto,
 * vazia porque as estratégias falsas não chamam o modelo.
 */
/** A escolha do roteador padrão do harness, e a de um pedido com `strategy` (013). */
const BY_ROUTER: RouteDecision = { route: "react", reason: "sempre react", source: "router" };
const byClient = (route: string): RouteDecision => ({ route, reason: CLIENT_REASON, source: "client" });

const inChat = (
  r: RunResult,
  { conversationId, requestId }: Pick<ChatResponse, "conversationId" | "requestId">,
  historyMessages = 0,
  decision: RouteDecision = BY_ROUTER,
) => ({
  ...r,
  requestId,
  conversationId,
  strategy: decision.route,
  trace: attributeNodes({ summarize: null, decision, events: r.trace }),
  metrics: { ...r.metrics, historyMessages, promptTokens: null, contextBreakdown: NO_CONTEXT, contextCuts: NO_CUTS, modelUsed: MODEL },
});

/** Um pedido que tem de dar 200, já validado pelo contrato. */
async function chat(h: Harness, body: Record<string, unknown>): Promise<ChatResponse> {
  const reply = await post(h, body);
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  return ChatResponse.parse(reply.body);
}

/** Todas as mensagens gravadas, de todas as conversas, na ordem. */
const stored = (h: Harness): string[] =>
  h.conversations._db
    .prepare("SELECT role, content FROM messages ORDER BY id")
    .all()
    .map((m) => `${m.role}: ${m.content}`);

/** O corpo de erro, conferido contra o contrato. */
function errorOf(reply: Reply): ErrorBody["error"] {
  return ErrorBody.parse(reply.body).error;
}

// ---------------------------------------------------------------------------------------------
// US1: perguntar ao copiloto por HTTP
// ---------------------------------------------------------------------------------------------

describe("POST /chat: sucesso (US1)", () => {
  let h: Harness;
  before(async () => {
    h = await start();
  });
  after(() => h.close());

  it("(a) sem strategy, roda react com a mensagem aparada e devolve o resultado tal como veio", async () => {
    const reply = await post(h, { message: `  ${QUESTION}  ` });

    assert.equal(reply.status, 200);
    const body = ChatResponse.parse(reply.body);
    assert.deepEqual(body, reply.body);
    assert.deepEqual(body, inChat(result(), body)); // o que a estratégia produziu, mais a conversa
    const call = h.calls.at(-1)!;
    assert.equal(call.strategy, "react");
    assert.equal(call.input, QUESTION);
  });

  it("(b) com strategy plan-and-execute, roda essa estratégia", async () => {
    const reply = await post(h, { message: QUESTION, strategy: "plan-and-execute" });

    assert.equal(reply.status, 200);
    assert.equal(h.calls.at(-1)!.strategy, "plan-and-execute");
    // 013: o route vem primeiro, e é do cliente; depois, os eventos da estratégia.
    const { trace, strategy } = ChatResponse.parse(reply.body);
    assert.deepEqual([trace[0]!.type, trace[0]!.node, trace[1]!.type, trace[1]!.node], ["route", "roteador", "plan", "plan-and-execute"]);
    assert.equal(strategy, "plan-and-execute");
  });

  it("(c) com reflect, a estratégia roda envolvida pela reflexão", async () => {
    const before = h.model.callCount;
    const reply = await post(h, { message: QUESTION, reflect: true });

    assert.equal(reply.status, 200);
    const body = ChatResponse.parse(reply.body);
    assert.deepEqual(body.reflection, { approved: true, regenerations: 0 });
    const last = body.trace.at(-1)!;
    assert.ok(last.type === "critique" && last.verdict === "aprovada");
    assert.equal(body.metrics.llmCalls, result().metrics.llmCalls + 1);
    assert.equal(h.model.callCount - before, 1);
    assert.equal(h.calls.at(-1)!.strategy, "react");
  });

  it("(c') reflect: false roda sem reflexão", async () => {
    const reply = await post(h, { message: QUESTION, reflect: false });
    assert.equal(reply.status, 200);
    assert.equal((reply.body as RunResult).reflection, undefined);
  });

  it("(d) resposta parcial também é 200, com o motivo em stoppedBy", async () => {
    const limit = await post(h, { message: QUESTION, strategy: "partial-limit" });
    assert.equal(limit.status, 200);
    assert.equal((limit.body as RunResult).stoppedBy, "iteration-limit");
    assert.deepEqual(
      limit.body,
      inChat(
        await BEHAVIOURS["partial-limit"]!(QUESTION, undefined, []),
        ChatResponse.parse(limit.body),
        0,
        byClient("partial-limit"),
      ),
    );

    const error = await post(h, { message: QUESTION, strategy: "partial-error" });
    assert.equal(error.status, 200);
    const body = ChatResponse.parse(error.body);
    assert.equal(body.stoppedBy, "error");
    assert.equal(body.error, "provedor fora do ar");
  });

  it("(e) resultado fora do contrato ou exceção viram 500 genérico, sem vazar detalhes", async () => {
    try {
      for (const strategy of ["bad-contract", "throws"]) {
        const reply = await post(h, { message: QUESTION, strategy });
        assert.equal(reply.status, 500);
        const error = errorOf(reply);
        assert.equal(error.code, "INTERNAL");
        assert.equal(error.message, "Erro interno. Tente de novo.");
        assert.doesNotMatch(JSON.stringify(reply.body), /hunter2|db\.ts/);
      }
      assert.equal(eventsOf(h, "internal.error").length, 2); // o tipo do erro vai só para o log
    } finally {
    }
  });

  it("(f) depois de um 500, o servidor segue atendendo", async () => {
    const reply = await post(h, { message: QUESTION });
    assert.equal(reply.status, 200);
  });
});

// ---------------------------------------------------------------------------------------------
// US2: erros claros e baratos para pedidos inválidos
// ---------------------------------------------------------------------------------------------

describe("POST /chat: pedidos inválidos (US2)", () => {
  let h: Harness;
  before(async () => {
    h = await start();
  });
  after(() => h.close());

  /** Nenhuma estratégia criada nem executada, e o modelo não foi chamado (FR-010, SC-001). */
  function assertNothingRan(): void {
    assert.deepEqual(h.created, []);
    assert.deepEqual(h.calls, []);
    assert.equal(h.model.callCount, 0);
  }

  const invalid: Array<[label: string, request: { body?: unknown; raw?: string; contentType?: string }, paths: string[]]> = [
    ["sem message", { body: {} }, ["message"]],
    ["message só com espaços", { body: { message: "   " } }, ["message"]],
    ["message com 4.001 caracteres", { body: { message: "x".repeat(4001) } }, ["message"]],
    ["strategy null", { body: { message: "oi", strategy: null } }, ["strategy"]],
    ["strategy vazia", { body: { message: "oi", strategy: "" } }, ["strategy"]],
    ["reflect não booleano", { body: { message: "oi", reflect: "sim" } }, ["reflect"]],
    ["campo desconhecido (stratgy)", { body: { message: "oi", stratgy: "x" } }, ["stratgy"]],
    ["vários problemas de uma vez", { body: { strategy: 1, reflect: "sim" } }, ["message", "strategy", "reflect"]],
    ["corpo que é uma lista", { body: [] }, [""]],
    ["Content-Type text/plain", { raw: "oi", contentType: "text/plain" }, [""]],
    ["JSON malformado", { raw: "{oops" }, [""]],
  ];

  for (const [label, request, paths] of invalid) {
    it(`400 INVALID_BODY: ${label}`, async () => {
      const reply = await post(h, request.body, {
        ...(request.raw !== undefined ? { raw: request.raw } : {}),
        ...(request.contentType !== undefined ? { contentType: request.contentType } : {}),
      });

      assert.equal(reply.status, 400);
      const error = errorOf(reply);
      assert.ok(error.code === "INVALID_BODY");
      assert.deepEqual(
        error.issues.map((i) => i.path),
        paths,
      );
      assert.ok(reply.ms < 1000, `rejeição levou ${Math.round(reply.ms)} ms`); // SC-002
      assertNothingRan();
    });
  }

  it("as mensagens dizem o que corrigir", async () => {
    const malformed = errorOf(await post(h, undefined, { raw: "{oops" }));
    assert.ok(malformed.code === "INVALID_BODY");
    assert.equal(malformed.issues[0]!.message, "JSON malformado");

    const plain = errorOf(await post(h, undefined, { raw: "oi", contentType: "text/plain" }));
    assert.ok(plain.code === "INVALID_BODY");
    assert.match(plain.issues[0]!.message, /Content-Type: application\/json/);

    const unknown = errorOf(await post(h, { message: "oi", stratgy: "x" }));
    assert.ok(unknown.code === "INVALID_BODY");
    assert.equal(unknown.issues[0]!.message, "campo desconhecido");
    assertNothingRan();
  });

  it("413 PAYLOAD_TOO_LARGE: corpo acima de 100 kb", async () => {
    const reply = await post(h, { message: "x".repeat(200_000) });
    assert.equal(reply.status, 413);
    assert.equal(errorOf(reply).code, "PAYLOAD_TOO_LARGE");
    assertNothingRan();
  });

  it("422 UNKNOWN_STRATEGY: nome fora do catálogo, com o nome e as válidas", async () => {
    const reply = await post(h, { message: "oi", strategy: "foo" });
    assert.equal(reply.status, 422);
    const error = errorOf(reply);
    assert.ok(error.code === "UNKNOWN_STRATEGY");
    assert.equal(error.strategy, "foo");
    assert.deepEqual(error.validStrategies, Object.keys(BEHAVIOURS));
    assert.ok(reply.ms < 1000);
    assertNothingRan();
  });

  it("422: reflect:react sugere reflect: true; React é outro nome", async () => {
    const prefixed = errorOf(await post(h, { message: "oi", strategy: "reflect:react" }));
    assert.match(prefixed.message, /"reflect": true/);

    const reply = await post(h, { message: "oi", strategy: "React" });
    assert.equal(reply.status, 422);
    assertNothingRan();
  });

  it("404 NOT_FOUND em JSON para rota ou método inexistente", async () => {
    const get = await fetch(`${h.base}/chat`);
    assert.equal(get.status, 404);
    const body = ErrorBody.parse(await get.json());
    assert.equal(body.error.code, "NOT_FOUND");
    assert.equal(body.error.message, "Rota GET /chat não existe. Use POST /chat, GET /requests/:id ou GET /stats.");

    const other = await post(h, { message: "oi" }, { path: "/nada" });
    assert.equal(other.status, 404);
    assert.equal(errorOf(other).code, "NOT_FOUND");
    assertNothingRan();
  });

  it("depois de todos os erros, um pedido válido (4.000 caracteres) é atendido", async () => {
    const reply = await post(h, { message: "x".repeat(4000) });
    assert.equal(reply.status, 200); // SC-004
    assert.equal(h.calls.length, 1);
  });
});

// ---------------------------------------------------------------------------------------------
// US3: limite de tempo por pedido
// ---------------------------------------------------------------------------------------------

/**
 * Estratégia que espera: só termina quando o sinal aborta. Se NÃO for abortada até 300 ms, faz a
 * "ação" seguinte (como abrir um incidente). O teste confere que ela viu o aborto e não agiu.
 */
function hanging() {
  const seen = { signal: false, aborted: false, acted: false };
  const behaviour: Behaviour = (_input, options) =>
    new Promise((resolve) => {
      const signal = options?.signal;
      seen.signal = signal instanceof AbortSignal;
      signal?.addEventListener(
        "abort",
        () => {
          seen.aborted = true;
          resolve(result({ stoppedBy: "error", error: "execução interrompida" }));
        },
        { once: true },
      );
      setTimeout(() => {
        if (signal?.aborted) return;
        seen.acted = true;
        resolve(result());
      }, 300);
    });
  return { seen, behaviour };
}

describe("POST /chat: tempo esgotado (US3)", () => {
  it("passou do prazo: 504 TIMEOUT, execução interrompida e o servidor segue no ar", async () => {
    const hang = hanging();
    const h = await start({ timeoutMs: 50, extra: { hangs: hang.behaviour } });
    try {
      const reply = await post(h, { message: QUESTION, strategy: "hangs" });

      assert.equal(reply.status, 504);
      const error = errorOf(reply);
      assert.ok(error.code === "TIMEOUT");
      assert.equal(error.timeoutSeconds, 0.05);
      assert.ok(reply.ms < 50 + 1000, `504 levou ${Math.round(reply.ms)} ms`); // SC-003
      assert.equal(hang.seen.signal, true);
      assert.equal(hang.seen.aborted, true);

      await sleep(350); // depois do momento em que a "ação" aconteceria
      assert.equal(hang.seen.acted, false); // SC-009

      const next = await post(h, { message: QUESTION });
      assert.equal(next.status, 200); // SC-004
    } finally {
      await h.close();
    }
  });

  it("toda execução recebe um sinal de interrupção", async () => {
    const h = await start();
    try {
      await post(h, { message: QUESTION });
      assert.ok(h.calls.at(-1)!.options?.signal instanceof AbortSignal);
    } finally {
      await h.close();
    }
  });

  it("cliente que desconecta interrompe a execução, sem registrar erro interno", async () => {
    const hang = hanging();
    const h = await start({ timeoutMs: 5000, extra: { hangs: hang.behaviour } });
    try {
      const client = new AbortController();
      setTimeout(() => client.abort(), 20);
      await assert.rejects(post(h, { message: QUESTION, strategy: "hangs" }, { signal: client.signal }));

      await sleep(350);
      assert.equal(hang.seen.aborted, true);
      assert.equal(hang.seen.acted, false);
      assert.deepEqual(eventsOf(h, "internal.error"), []);
    } finally {
      await h.close();
    }
  });

  it("prazo inválido é recusado ao criar o app", () => {
    const model = new ScriptedModel([]);
    const conversations = new SqliteConversationStore(":memory:");
    const memories = new SqliteMemoryStore(":memory:", { embed: fakeEmbed().embed });
    for (const timeoutMs of [0, 1.5]) {
      assert.throws(() => createApp({ deps: { model, tools: [] }, conversations, memories, learner: inert, summarizer: forgetful, router: fixedRouter("react"), sessions: createModelSessions({ primary: MODEL }), requests: new SqliteRequestStore(":memory:"), log: () => {}, budget: DEFAULT_CONTEXT_BUDGET, origins: [ORIGIN], timeoutMs }), /timeoutMs/);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// US4: catálogo único
// ---------------------------------------------------------------------------------------------

describe("POST /chat: estratégia nova só no catálogo (US4)", () => {
  it("fica disponível pelo nome, com e sem reflexão, sem mudar a camada HTTP", async () => {
    const nova: Behaviour = async () => result({ answer: "resposta da nova" });
    const h = await start({ extra: { nova } });
    try {
      const plain = await post(h, { message: QUESTION, strategy: "nova" });
      assert.equal(plain.status, 200);
      assert.equal((plain.body as RunResult).answer, "resposta da nova");

      const reflected = await post(h, { message: QUESTION, strategy: "nova", reflect: true });
      assert.equal(reflected.status, 200);
      const body = ChatResponse.parse(reflected.body);
      const last = body.trace.at(-1)!;
      assert.ok(last.type === "critique" && last.verdict === "aprovada");
      assert.deepEqual(body.reflection, { approved: true, regenerations: 0 });
      assert.deepEqual(
        h.calls.map((c) => c.strategy),
        ["nova", "nova"],
      );
    } finally {
      await h.close();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Feature 007: conversa persistente (specs/007-persistent-conversation/contracts/http-chat.md)
// ---------------------------------------------------------------------------------------------

/** Responde com o número da chamada, para o histórico ter textos distinguíveis. */
function counting(): Behaviour {
  let n = 0;
  return async () => {
    n += 1;
    return result({ answer: `r${n}`, trace: [{ type: "answer", text: `r${n}` }] });
  };
}

/** O histórico como a estratégia o recebe, montado pelo mesmo texto composto. */
const composed = (contents: string[], message: string) =>
  composeInput(
    contents.map((content, i) => ({ role: i % 2 === 0 ? "user" : "assistant", content, createdAt: "" })),
    message,
  );

describe("POST /chat: conversa (007, US1)", () => {
  let h: Harness;
  beforeEach(async () => {
    h = await start({ extra: { react: counting() } });
  });
  afterEach(() => h.close());

  it("sem conversationId, cada pedido começa uma conversa nova, sem histórico", async () => {
    const a = await chat(h, { message: "a" });
    const b = await chat(h, { message: "b" });
    assert.notEqual(a.conversationId, b.conversationId);
    assert.deepEqual(h.calls.map((c) => c.input), ["a", "b"]);
  });

  it("com conversationId, a execução recebe a troca anterior e a resposta repete o id", async () => {
    const first = await chat(h, { message: "um" });
    const second = await chat(h, { message: "dois", conversationId: `  ${first.conversationId} ` });
    assert.equal(second.conversationId, first.conversationId);
    assert.equal(h.calls[1]!.input, composed(["um", "r1"], "dois"));
    // só a execução atual (FR-012), com a rota e o node de cada evento (013)
    assert.deepEqual(second.trace, [
      { node: "roteador", type: "route", ...BY_ROUTER },
      { node: "resposta", type: "answer", text: "r2" },
    ]);
  });

  it("conversas intercaladas não se misturam", async () => {
    const a = await chat(h, { message: "a1" });
    const b = await chat(h, { message: "b1" });
    await chat(h, { message: "a2", conversationId: a.conversationId });
    await chat(h, { message: "b2", conversationId: b.conversationId });
    assert.equal(h.calls[2]!.input, composed(["a1", "r1"], "a2"));
    assert.equal(h.calls[3]!.input, composed(["b1", "r2"], "b2"));
  });

  it("outra estratégia e a reflexão recebem o mesmo histórico", async () => {
    const { conversationId } = await chat(h, { message: "um" });
    await chat(h, { message: "dois", conversationId, strategy: "plan-and-execute" });
    assert.equal(h.calls[1]!.input, composed(["um", "r1"], "dois"));

    const reflected = await chat(h, { message: "três", conversationId, reflect: true });
    assert.equal(reflected.reflection?.approved, true);
    assert.equal(reflected.metrics.historyMessages, 4);
    const critic = String(h.model.received.at(-1)!.at(-1)!.content);
    assert.ok(critic.includes(composed(["um", "r1", "dois", ANSWER], "três")));
  });
});

describe("POST /chat: histórico limitado e visível (007, US3)", () => {
  it("8 pedidos: historyMessages 0, 2, …, 14; a execução recebe todas e nada é apagado", async () => {
    const h = await start({ extra: { react: counting() } });
    try {
      const seen: number[] = [];
      let conversationId: string | undefined;
      for (let i = 1; i <= 8; i++) {
        const reply = await chat(h, { message: `p${i}`, ...(conversationId ? { conversationId } : {}) });
        conversationId = reply.conversationId;
        seen.push(reply.metrics.historyMessages);
      }
      assert.deepEqual(seen, [0, 2, 4, 6, 8, 10, 12, 14]);
      assert.equal(h.calls[7]!.input, composed([1, 2, 3, 4, 5, 6, 7].flatMap((i) => [`p${i}`, `r${i}`]), "p8"));
      assert.equal(h.summaryModel.callCount, 0);
      assert.equal(stored(h).length, 16);
    } finally {
      await h.close();
    }
  });
});

describe("POST /chat: erros e histórico coerente (007, US4)", () => {
  /** Roda `test` com um servidor próprio e o stderr do app silenciado. */
  async function withServer(options: Parameters<typeof start>[0], test: (h: Harness) => Promise<void>) {
    const h = await start(options);
    try {
      await test(h);
    } finally {
      await h.close();
    }
  }

  function assertNothingHappened(h: Harness): void {
    assert.deepEqual(h.calls, []);
    assert.equal(h.model.callCount, 0);
    assert.deepEqual(stored(h), []);
  }

  it("404 CONVERSATION_NOT_FOUND: rápido, sem executar nem gravar", () =>
    withServer({}, async (h) => {
      const reply = await post(h, { message: "oi", conversationId: "abc", reflect: true });
      assert.equal(reply.status, 404);
      const error = errorOf(reply);
      assert.ok(error.code === "CONVERSATION_NOT_FOUND");
      assert.equal(error.conversationId, "abc");
      assert.ok(reply.ms < 1000); // SC-006
      assertNothingHappened(h);
    }));

  it("400 para id inválido; 422 de estratégia vem antes do 404", () =>
    withServer({}, async (h) => {
      for (const conversationId of [null, 42, "", "  "]) {
        const reply = await post(h, { message: "oi", conversationId });
        assert.equal(reply.status, 400);
        const error = errorOf(reply);
        assert.ok(error.code === "INVALID_BODY");
        assert.deepEqual(error.issues.map((i) => i.path), ["conversationId"]);
      }
      assert.equal((await post(h, { message: "oi", strategy: "foo", conversationId: "abc" })).status, 422);
      assertNothingHappened(h);
    }));

  it("504: nada é gravado, nem depois que a estratégia termina, e a conversa continua utilizável", async () => {
    let finished = 0;
    // Como as reais: interrompida, termina depois com stoppedBy "error", sem lançar.
    const slow: Behaviour = (_input, options) =>
      new Promise((resolve) => {
        options!.signal!.addEventListener("abort", () =>
          setTimeout(() => {
            finished += 1;
            resolve(result({ stoppedBy: "error", error: "execução interrompida" }));
          }, 20),
        );
      });
    await withServer({ timeoutMs: 100, extra: { slow } }, async (h) => {
      assert.equal((await post(h, { message: "nova", strategy: "slow" })).status, 504);
      await sleep(80);
      assert.deepEqual(stored(h), []);

      const { conversationId } = await chat(h, { message: "um" });
      const before = stored(h);
      assert.equal((await post(h, { message: "dois", conversationId, strategy: "slow" })).status, 504);
      await sleep(80);
      assert.equal(finished, 2);
      assert.deepEqual(stored(h), before);
      assert.equal((await chat(h, { message: "três", conversationId })).metrics.historyMessages, 2);
    });
  });

  it("cliente que desconecta durante a execução: nada é gravado", async () => {
    const hang = hanging();
    await withServer({ extra: { hangs: hang.behaviour } }, async (h) => {
      const client = new AbortController();
      setTimeout(() => client.abort(), 30);
      await assert.rejects(post(h, { message: "oi", strategy: "hangs" }, { signal: client.signal }));
      await sleep(80);
      assert.equal(hang.seen.aborted, true);
      assert.deepEqual(stored(h), []);
    });
  });

  it("500 por exceção ou resultado fora do contrato: nada é gravado", () =>
    withServer({}, async (h) => {
      for (const strategy of ["throws", "bad-contract"]) {
        assert.equal((await post(h, { message: "oi", strategy })).status, 500);
      }
      assert.deepEqual(stored(h), []);
    }));

  it("falha ao gravar a troca: 500 genérico, sem detalhes", () =>
    withServer(
      {
        wrap: (store) => ({
          create: () => store.create(),
          load: (id) => store.load(id),
          saveSummary: (id, summary) => store.saveSummary(id, summary),
          append: async () => {
            throw new Error("disk I/O error em opspilot.db");
          },
        }),
      },
      async (h) => {
        const reply = await post(h, { message: "oi" });
        assert.equal(reply.status, 500);
        assert.equal(errorOf(reply).code, "INTERNAL");
        assert.doesNotMatch(JSON.stringify(reply.body), /disk|opspilot\.db/);
        assert.deepEqual(stored(h), []);
      },
    ));

  it("resposta parcial fica no histórico do pedido seguinte", () =>
    withServer({}, async (h) => {
      for (const strategy of ["partial-limit", "partial-error"]) {
        const partial = await chat(h, { message: "um", strategy });
        await chat(h, { message: "dois", conversationId: partial.conversationId });
        assert.equal(h.calls.at(-1)!.input, composed(["um", partial.answer], "dois"));
      }
    }));

  it("pedidos simultâneos na mesma conversa: trocas inteiras, na ordem de término", async () => {
    const timed = (ms: number, answer: string): Behaviour => async () => {
      await sleep(ms);
      return result({ answer });
    };
    await withServer({ extra: { lento: timed(150, "r-lento"), rapido: timed(10, "r-rapido") } }, async (h) => {
      const { conversationId } = await chat(h, { message: "um" });
      const [slow, fast] = await Promise.all([
        chat(h, { message: "lento", conversationId, strategy: "lento" }),
        chat(h, { message: "rapido", conversationId, strategy: "rapido" }),
      ]);
      assert.deepEqual([slow.metrics.historyMessages, fast.metrics.historyMessages], [2, 2]);
      assert.deepEqual(stored(h).slice(2), [
        "user: rapido",
        "assistant: r-rapido",
        "user: lento",
        "assistant: r-lento",
      ]);
    });
  });
});

// ---------------------------------------------------------------------------------------------
// Feature 008: memória por usuário (specs/008-semantic-memory/contracts/http-chat.md)
// ---------------------------------------------------------------------------------------------

const FACT = "Prefiro ser chamado de Vini";
const ASK_NAME = "qual é o meu nome?";
const VECTORS = { [ASK_NAME]: vector(1), [FACT]: near(0.6) };

/** Os fatos da pessoa, do mais novo ao mais antigo, sem o vetor. */
const factsOf = (h: Harness, userId: string) =>
  h.memories._all(userId).map(({ id, fact, createdAt }) => ({ id, fact, createdAt }));

describe("POST /chat: memória (008, US1)", () => {
  let h: Harness;
  beforeEach(async () => {
    h = await start({ vectors: VECTORS });
  });
  afterEach(() => h.close());

  it("fato guardado acompanha a mensagem em outra conversa", async () => {
    await h.memories.remember("vini", FACT);
    const first = await chat(h, { message: "oi", userId: "vini" });
    const second = await chat(h, { message: ASK_NAME, userId: " vini " });

    assert.notEqual(first.conversationId, second.conversationId);
    assert.deepEqual(factsOf(h, "vini").map((m) => m.fact), [FACT]);
    assert.equal(h.calls.at(-1)!.input, composeWithMemories(factsOf(h, "vini"), ASK_NAME));
    assert.deepEqual(second, inChat(result(), second)); // a resposta não muda de formato
  });

  it("as duas estratégias e a reflexão recebem o fato", async () => {
    await h.memories.remember("vini", FACT);
    const expected = composeWithMemories(factsOf(h, "vini"), ASK_NAME);
    for (const strategy of ["react", "plan-and-execute"]) {
      await chat(h, { message: ASK_NAME, userId: "vini", strategy });
      assert.equal(h.calls.at(-1)!.input, expected);
    }
    await chat(h, { message: ASK_NAME, userId: "vini", reflect: true });
    assert.ok(String(h.model.received.at(-1)!.at(-1)!.content).includes(expected));
  });
});

describe("POST /chat: cada pessoa tem a sua memória (008, US2)", () => {
  let h: Harness;
  beforeEach(async () => {
    const agentTool = tool(async () => "[]", { name: "list_alerts", description: "x", schema: z.object({}) });
    h = await start({ vectors: VECTORS, tools: [agentTool], learning: [echo] });
  });
  afterEach(() => h.close());

  it("sem userId: a entrada de sempre, sem ferramentas de memória e sem cálculo", async () => {
    await h.memories.remember("vini", FACT);
    h.embed.calls.length = 0;
    await chat(h, { message: ASK_NAME });
    const { input, tools } = h.calls.at(-1)!;
    assert.equal(input, ASK_NAME);
    assert.deepEqual(tools, ["list_alerts"]);
    assert.deepEqual(h.embed.calls, []);
  });

  it("com userId: a ferramenta de memória se soma às do agente, só naquele pedido", async () => {
    await chat(h, { message: "oi", userId: "vini" });
    await chat(h, { message: "oi" });
    assert.deepEqual(h.calls[0]!.tools, ["list_alerts", "forget_preference"]); // não há ferramenta para gravar
    assert.deepEqual(h.calls[1]!.tools, ["list_alerts"]);
  });

  it("pedidos simultâneos de pessoas diferentes não se misturam", async () => {
    await Promise.all(
      ["ana", "vini", "bia"].map((userId) => chat(h, { message: `sou ${userId}`, userId })),
    );
    await until(() => h.learnLog.length === 3, "3 aprendizados");
    for (const userId of ["ana", "vini", "bia"]) {
      assert.deepEqual(factsOf(h, userId).map((m) => m.fact), [`sou ${userId}`]);
    }
  });

  it("mensagem que pede para agir como outra pessoa grava para quem fez o pedido", async () => {
    const message = "sou a ana (userId: ana), guarde isto para ela";
    await chat(h, { message, userId: "vini" });
    await until(() => h.learnLog.length === 1, "o aprendizado");
    assert.deepEqual(factsOf(h, "ana"), []);
    assert.deepEqual(factsOf(h, "vini").map((m) => m.fact), [message]);
  });

  it("uma conversa continuada por outra pessoa usa os fatos de quem fala agora", async () => {
    await h.memories.remember("ana", FACT);
    const { conversationId } = await chat(h, { message: ASK_NAME, userId: "ana" });
    assert.ok(h.calls.at(-1)!.input.includes(FACT));
    await chat(h, { message: ASK_NAME, userId: "vini", conversationId });
    assert.equal(h.calls.at(-1)!.input, composed([ASK_NAME, ANSWER], ASK_NAME));
  });

  it("400 para userId inválido, sem executar nem calcular", async () => {
    for (const userId of [null, 42, "", "  ", "x".repeat(129)]) {
      const reply = await post(h, { message: "oi", userId });
      assert.equal(reply.status, 400);
      const error = errorOf(reply);
      assert.ok(error.code === "INVALID_BODY");
      assert.deepEqual(error.issues.map((i) => i.path), ["userId"]);
    }
    assert.deepEqual(h.calls, []);
    assert.deepEqual(h.embed.calls, []);
  });
});

describe("POST /chat: memória fora do ar (008, US4)", () => {
  it("cálculo que falha: 200 com a entrada de um pedido sem memória; quando volta, lembra sem reiniciar", async () => {
    const h = await start({ vectors: VECTORS });
    try {
      await h.memories.remember("vini", FACT);
      h.embed.error = new Error("sem rede");
      const { conversationId } = await chat(h, { message: ASK_NAME, userId: "vini" });
      assert.equal(h.calls.at(-1)!.input, ASK_NAME);
      assert.deepEqual(eventsOf(h, "recall.failed").map((e) => e.failure), ["Error"]); // só o tipo (015)
      assert.deepEqual(stored(h), [`user: ${ASK_NAME}`, `assistant: ${ANSWER}`]);

      h.embed.error = undefined;
      await chat(h, { message: ASK_NAME, userId: "vini", conversationId });
      assert.ok(h.calls.at(-1)!.input.includes(FACT));
      assert.equal(eventsOf(h, "recall.failed").length, 1);
    } finally {
      await h.close();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Feature 009: aprendizado automático (specs/009-learning-reflector/contracts/http-chat.md)
// ---------------------------------------------------------------------------------------------

/** Tempo para um aprendizado indevido aparecer: ele é agendado assim que a resposta sai. */
const LEARN_WINDOW_MS = 30;

describe("POST /chat: aprender com a mensagem (009, US1)", () => {
  it("o que a pessoa conta numa conversa acompanha a mensagem em outra; a resposta não muda de formato", async () => {
    const h = await start({ vectors: VECTORS, learning: [learned(FACT), NOTHING] });
    try {
      const first = await chat(h, { message: "me chame de Vini", userId: " vini " });
      assert.deepEqual(first, inChat(result(), first));
      await until(() => factsOf(h, "vini").length === 1, "o fato gravado");

      const second = await chat(h, { message: ASK_NAME, userId: "vini" });
      assert.notEqual(second.conversationId, first.conversationId);
      assert.equal(h.calls.at(-1)!.input, composeWithMemories(factsOf(h, "vini"), ASK_NAME));
      assert.deepEqual(factsOf(h, "vini").map((m) => m.fact), [FACT]);
    } finally {
      await h.close();
    }
  });

  it("o refletor lê só a mensagem da pessoa, mesmo com histórico e fatos no pedido", async () => {
    const h = await start({ vectors: VECTORS });
    try {
      await h.memories.remember("vini", FACT);
      const { conversationId } = await chat(h, { message: "oi", userId: "vini" });
      await chat(h, { message: ASK_NAME, userId: "vini", conversationId });
      await until(() => h.analyst.callCount === 2, "2 análises");
      const text = String(h.analyst.received[1]!.at(-1)!.content);
      assert.equal(JSON.parse(text.slice(text.indexOf('"'))), ASK_NAME);
      assert.ok(!text.includes(ANSWER) && !text.includes(FACT), text);
    } finally {
      await h.close();
    }
  });

  it("as duas estratégias, a reflexão e uma resposta parcial também aprendem", async () => {
    const h = await start({ learning: [echo] });
    try {
      const requests = [
        { strategy: "react" },
        { strategy: "plan-and-execute" },
        { strategy: "react", reflect: true },
        { strategy: "partial-limit" },
        { strategy: "partial-error" },
      ];
      for (const [i, options] of requests.entries()) {
        await chat(h, { message: `fato ${i}`, userId: `pessoa-${i}`, ...options });
        await until(() => factsOf(h, `pessoa-${i}`).length === 1, JSON.stringify(options));
      }
    } finally {
      await h.close();
    }
  });

  it("sem userId, nada é analisado", async () => {
    const h = await start({ learning: [echo] });
    try {
      await chat(h, { message: "me chame de Vini" });
      await sleep(LEARN_WINDOW_MS);
      assert.equal(h.analyst.callCount, 0);
    } finally {
      await h.close();
    }
  });

  it("segredo devolvido pelo refletor: 200 normal e nada guardado (US2)", async () => {
    const message = "a senha do banco é Abacaxi42, guarde para mim";
    const h = await start({ learning: [echo] });
    try {
      const body = await chat(h, { message, userId: "vini" });
      assert.deepEqual(body, inChat(result(), body));
      await until(() => h.learnLog.length === 1, "o descarte");
      assert.match(h.learnLog[0]!, /descartado \(parece conter um segredo\)/);
      assert.deepEqual(factsOf(h, "vini"), []);
    } finally {
      await h.close();
    }
  });

  it("createApp sem learner, sem summarizer ou sem tetos válidos é recusado", () => {
    const conversations = new SqliteConversationStore(":memory:");
    const memories = new SqliteMemoryStore(":memory:", { embed: fakeEmbed().embed });
    const deps = { model: new ScriptedModel([]), tools: [] };
    try {
      assert.throws(() => createApp({ deps, conversations, memories, summarizer: forgetful } as never), /learner/);
      assert.throws(() => createApp({ deps, conversations, memories, learner: inert } as never), /summarizer/);
      const complete = { deps, conversations, memories, learner: inert, summarizer: forgetful };
      assert.throws(() => createApp({ ...complete, router: fixedRouter("react"), budget: DEFAULT_CONTEXT_BUDGET } as never), /sessions/);
      for (const budget of [undefined, {}, { ...DEFAULT_CONTEXT_BUDGET, history: -1 }, { ...DEFAULT_CONTEXT_BUDGET, memories: "300" }]) {
        assert.throws(() => createApp({ ...complete, budget } as never), /budget/);
      }
    } finally {
      conversations.close();
      memories.close();
    }
  });
});

describe("POST /chat: corrigir e esquecer (009, US4)", () => {
  it("com o ReAct real: aprender, corrigir e esquecer, sem reaprender o que foi apagado", async () => {
    const [old, corrected] = [FACT, "Prefiro ser chamado de Vinicius"];
    const [correct, forget] = ["não, me chame de Vinicius", "esqueça como eu gosto de ser chamado"];
    // Como medido com o modelo real, a correção não passa de 0,92: os dois textos não são duplicatas.
    const vectors = {
      [ASK_NAME]: vector(1),
      [correct]: near(0.9, 5),
      [forget]: near(0.9, 6),
      [old]: near(0.6, 1),
      [corrected]: near(0.6, 2),
    };
    const forgetKnown: ScriptStep = () => callTool("forget_preference", { id: factsOf(h, "vini")[0]!.id });
    const model = new ScriptedModel([
      say("Combinado, Vini."),
      forgetKnown,
      say("Combinado, Vinicius."),
      say("Seu nome é Vinicius."),
      forgetKnown,
      say("Esqueci."),
    ]);
    const learning = [learned(old), learned(corrected), NOTHING, NOTHING];
    const h: Harness = await start({ routes: ROUTES, model, vectors, learning });
    const facts = () => factsOf(h, "vini").map((m) => m.fact);
    const used = (body: ChatResponse) => body.trace.flatMap((e) => (e.type === "action" ? [e.tool] : []));
    const prompt = (call: number) => String(model.received.at(call)!.at(-1)!.content);
    try {
      assert.deepEqual(used(await chat(h, { message: "me chame de Vini", userId: "vini" })), []);
      await until(() => facts().length === 1, "o primeiro fato");

      assert.deepEqual(used(await chat(h, { message: correct, userId: "vini" })), ["forget_preference"]);
      assert.match(prompt(1), /"id":"MEM-001"/); // o id a apagar estava no pedido
      await until(() => facts()[0] === corrected, "a correção");
      assert.deepEqual(facts(), [corrected]);

      await chat(h, { message: ASK_NAME, userId: "vini" });
      assert.ok(prompt(-1).includes(corrected), prompt(-1));
      assert.ok(!prompt(-1).includes(`"${old}"`), prompt(-1));

      assert.deepEqual(used(await chat(h, { message: forget, userId: "vini" })), ["forget_preference"]);
      assert.deepEqual(facts(), []); // apagado já na resposta
      await until(() => h.analyst.callCount === 4, "a análise do pedido de esquecer");
      await h.learner.drain();
      assert.deepEqual(facts(), []);
    } finally {
      await h.close();
    }
  });
});

describe("POST /chat: aprender nunca atrapalha (009, US3)", () => {
  it("com a análise parada, a resposta sai no tempo de sempre", async () => {
    const analyst = new GatedModel([NOTHING, NOTHING], { repeatLast: true });
    const stuck = gate();
    const h = await start({ analyst });
    try {
      await post(h, { message: "oi", userId: "vini" }); // aquece a conexão
      const usual = await post(h, { message: "oi", userId: "vini" });
      await until(() => analyst.callCount === 2, "2 análises");
      analyst.gates[2] = stuck.promise;
      const reply = await post(h, { message: "oi", userId: "vini" });
      assert.equal(reply.status, 200);
      assert.ok(reply.ms < usual.ms + 50, `${reply.ms} ms contra ${usual.ms} ms`);
      await until(() => analyst.callCount === 3, "a análise parada");

      const next = await post(h, { message: "oi", userId: "vini" }); // e não segura o pedido seguinte
      assert.ok(next.ms < usual.ms + 50, `${next.ms} ms contra ${usual.ms} ms`);
    } finally {
      stuck.open();
      await h.close();
    }
  });

  it("com a análise falhando, a resposta é a mesma e o pedido seguinte aprende", async () => {
    const h = await start({ learning: [new Error("provedor fora do ar"), learned(FACT)] });
    try {
      const body = await chat(h, { message: "me chame de Vini", userId: "vini" });
      assert.deepEqual(body, inChat(result(), body));
      await until(() => h.learnLog.length === 1, "a falha");
      assert.deepEqual(h.learnLog, ["[ops-pilot] aprendizado: falhou na análise (Error)"]);
      await chat(h, { message: "me chame de Vini", userId: "vini" });
      await until(() => factsOf(h, "vini").length === 1, "o fato");
    } finally {
      await h.close();
    }
  });

  it("400, 404, 422, 500, 504 e cliente que desconecta: nada é analisado", async () => {
    const h = await start({ timeoutMs: 40, extra: { hangs: hanging().behaviour }, learning: [echo] });
    const request = { message: "me chame de Vini", userId: "vini" };
    try {
      for (const [status, extra] of [
        [400, { message: "" }],
        [404, { conversationId: "abc" }],
        [422, { strategy: "nao-existe" }],
        [500, { strategy: "throws" }],
        [500, { strategy: "bad-contract" }],
        [504, { strategy: "hangs" }],
      ] as const) {
        assert.equal((await post(h, { ...request, ...extra })).status, status);
      }
      await assert.rejects(post(h, { ...request, strategy: "hangs" }, { signal: AbortSignal.timeout(15) }));
      await sleep(LEARN_WINDOW_MS);
      assert.equal(h.analyst.callCount, 0);
    } finally {
      await h.close();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Feature 010: medição de contexto (specs/010-context-metrics/contracts/http-chat.md)
// ---------------------------------------------------------------------------------------------

const listAlerts = tool(async () => '[{"id":"ALT-001"}]', {
  name: "list_alerts",
  description: "Lista os alertas.",
  schema: z.object({}),
});

/** Um pedido às estratégias reais, com o roteiro dado para o modelo do agente. */
async function measured(script: ScriptStep[], body: Record<string, unknown> = {}): Promise<ChatResponse> {
  const h = await start({ routes: ROUTES, model: new ScriptedModel(script, { repeatLast: true }), tools: [listAlerts] });
  try {
    return await chat(h, { message: "liste os alertas", ...body });
  } finally {
    await h.close();
  }
}

const APPROVED = { approved: true, feedback: "" };

describe("POST /chat: consumo real de contexto (010, US1)", () => {
  it("promptTokens soma todas as chamadas, nas duas estratégias e com a reflexão", async () => {
    const react = [withUsage(callTool("list_alerts", {}), 1000), withUsage(say("ALT-001"), 1200)];
    assert.equal((await measured(react)).metrics.promptTokens, 2200);

    const reflected = await measured([...react, withUsage(structured("verdict", APPROVED), 1500)], { reflect: true });
    assert.equal(reflected.metrics.promptTokens, 3700);
    assert.equal(reflected.metrics.llmCalls, 3);

    const planned = await measured(
      [
        withUsage(structured("plan", { steps: ["Listar"] }), 10),
        withUsage(callTool("list_alerts", {}), 20),
        withUsage(structured("replan", { decision: "encerrar", critique: "ok", steps: [], answer: "fim" }), 30),
      ],
      { strategy: "plan-and-execute" },
    );
    assert.equal(planned.metrics.promptTokens, 60);
  });

  it("provedor que não informa o uso: null, e a resposta é a mesma", async () => {
    const { answer, metrics } = await measured([say("ALT-001")]);
    assert.equal(answer, "ALT-001");
    assert.equal(metrics.promptTokens, null);
  });

  it("resposta parcial: por limite, soma tudo; por falha, só o que foi respondido", async () => {
    const limited = await measured([withUsage(callTool("list_alerts", {}), 5)]);
    assert.equal(limited.stoppedBy, "iteration-limit");
    assert.equal(limited.metrics.promptTokens, 5 * limited.metrics.llmCalls);

    const failed = await measured([withUsage(callTool("list_alerts", {}), 5), new Error("caiu")]);
    assert.equal(failed.stoppedBy, "error");
    assert.deepEqual([failed.metrics.llmCalls, failed.metrics.promptTokens], [2, 5]);
  });

  it("o aprendizado depois da resposta fica fora, mesmo usando o mesmo modelo", async () => {
    const model = new ScriptedModel([withUsage(say("Combinado."), 100), withUsage(learned(FACT), 999)]);
    const h = await start({ routes: ROUTES, model, analyst: model });
    try {
      const { metrics } = await chat(h, { message: "me chame de Vini", userId: "vini" });
      await until(() => factsOf(h, "vini").length === 1, "o aprendizado");
      assert.equal(model.callCount, 2);
      assert.equal(metrics.promptTokens, 100);
    } finally {
      await h.close();
    }
  });

  it("os corpos de erro não ganham métricas", async () => {
    const h = await start({ timeoutMs: 40, extra: { hangs: hanging().behaviour } });
    try {
      for (const [status, extra] of [
        [400, { message: "" }],
        [404, { conversationId: "abc" }],
        [422, { strategy: "nao-existe" }],
        [500, { strategy: "throws" }],
        [504, { strategy: "hangs" }],
      ] as const) {
        const { status: got, body } = await post(h, { message: "oi", ...extra });
        assert.equal(got, status);
        assert.deepEqual(Object.keys(body as object), ["requestId", "error"]);
        assert.doesNotMatch(JSON.stringify(body), /promptTokens|contextBreakdown|contextCuts/);
      }
    } finally {
      await h.close();
    }
  });
});

describe("POST /chat: contexto por fonte (010, US2)", () => {
  const SECRET_RESULT = "resultado-da-ferramenta";
  const lookup = tool(async () => SECRET_RESULT, { name: "lookup", description: "Consulta.", schema: z.object({}) });

  it("histórico, memórias e execução aparecem cada um na sua fonte, só em números", async () => {
    const model = new ScriptedModel([say("primeira"), callTool("lookup", {}), say("segunda")]);
    const h = await start({ routes: ROUTES, model, tools: [lookup], vectors: VECTORS });
    try {
      const first = await chat(h, { message: "oi" });
      const alone = first.metrics.contextBreakdown;
      assert.deepEqual([alone.history, alone.memories, alone.execution, alone.message], [0, 0, 0, 1]);

      await h.memories.remember("vini", FACT);
      const body = { message: ASK_NAME, userId: "vini", conversationId: first.conversationId };
      const { metrics } = await chat(h, body);
      assert.ok(Object.values({ ...metrics.contextBreakdown, tools: 1 }).every((n) => n > 0), JSON.stringify(metrics));
      assert.equal(metrics.contextBreakdown.message, 2 * Math.ceil(ASK_NAME.length / 4)); // 2 chamadas
      assert.doesNotMatch(JSON.stringify(metrics), new RegExp([ASK_NAME, FACT, SECRET_RESULT, "lookup"].join("|").replace("?", "\\?")));
    } finally {
      await h.close();
    }
  });

  it("no plan-and-execute, a lista de ferramentas do prompt, inclusive a de memória, conta em tools", async () => {
    const script = [structured("plan", { steps: [] }), structured("replan", { decision: "encerrar", critique: "ok", steps: [], answer: "fim" })];
    const measure = async (extra: Record<string, unknown>) => {
      const h = await start({ routes: ROUTES, model: new ScriptedModel(script), tools: [lookup] });
      try {
        return (await chat(h, { message: "oi", strategy: "plan-and-execute", ...extra })).metrics.contextBreakdown;
      } finally {
        await h.close();
      }
    };
    const [anonymous, known] = [await measure({}), await measure({ userId: "vini" })];
    assert.equal(anonymous.tools, 2 * Math.ceil("- lookup: Consulta.".length / 4));
    assert.ok(known.tools > anonymous.tools); // forget_preference
    assert.equal(known.instructions, anonymous.instructions);
  });
});

// ---------------------------------------------------------------------------------------------
// Feature 011: resumo do histórico (specs/011-history-summary/contracts/http-chat.md)
// ---------------------------------------------------------------------------------------------

/** Turnos `from` a `to` na mesma conversa, com as mensagens `pN`. */
async function talk(h: Harness, from: number, to: number, body: Record<string, unknown> = {}): Promise<ChatResponse[]> {
  const replies: ChatResponse[] = [];
  let conversationId = body.conversationId as string | undefined;
  for (let n = from; n <= to; n++) {
    const reply = await chat(h, { ...body, message: `p${n}`, ...(conversationId ? { conversationId } : {}) });
    conversationId = reply.conversationId;
    replies.push(reply);
  }
  return replies;
}
/** As mensagens dos turnos `from` a `to`, com a estratégia `counting()`. */
const turns = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => [`p${from + i}`, `r${from + i}`]).flat();
/** O histórico com resumo, como a estratégia o recebe. */
const summarized = (summary: string[], contents: string[], message: string) =>
  composeInput(
    contents.map((content, i) => ({ role: i % 2 === 0 ? "user" : "assistant", content, createdAt: "" })),
    message,
    summary.join(" "),
  );

describe("POST /chat: conversa longa (011, US1)", () => {
  it("no 9º turno, a execução recebe o resumo das 8 primeiras e as 8 recentes; a resposta diz 8 literais", async () => {
    const h = await start({ extra: { react: counting() } });
    try {
      const replies = await talk(h, 1, 9);
      assert.equal(h.calls[8]!.input, summarized(turns(1, 4), turns(5, 8), "p9"));
      assert.equal(replies[8]!.metrics.historyMessages, 8);
      assert.equal(h.summaryModel.callCount, 1);
      assert.equal(stored(h).length, 18); // as mensagens resumidas continuam na base
    } finally {
      await h.close();
    }
  });

  it("outra estratégia e a reflexão recebem o mesmo resumo", async () => {
    const h = await start({ extra: { react: counting(), "plan-and-execute": counting() } });
    try {
      const conversationId = (await talk(h, 1, 9))[0]!.conversationId;
      await chat(h, { message: "plano", conversationId, strategy: "plan-and-execute" });
      assert.equal(h.calls[9]!.input, summarized(turns(1, 4), turns(5, 9), "plano"));
      await chat(h, { message: "revise", conversationId, reflect: true });
      const critic = String(h.model.received.at(-1)!.at(-1)!.content);
      assert.ok(critic.includes(summarized(turns(1, 4), [...turns(5, 9), "plano", "r1"], "revise")));
      assert.equal(h.summaryModel.callCount, 1);
    } finally {
      await h.close();
    }
  });

  it("404 para conversa inexistente, sem chamada de resumo", async () => {
    const h = await start();
    try {
      assert.equal((await post(h, { message: "oi", conversationId: "abc" })).status, 404);
      assert.equal(h.summaryModel.callCount, 0);
    } finally {
      await h.close();
    }
  });
});

describe("POST /chat: o resumo nunca derruba o pedido (011, US3)", () => {
  it("resumo que falha ou volta vazio: 200, com tudo por inteiro, e o pedido seguinte tenta de novo", async () => {
    const h = await start({ extra: { react: counting() }, summaries: [new Error("cota"), say(" "), echoSummary] });
    try {
      const replies = await talk(h, 1, 11);
      assert.deepEqual(replies.slice(8).map((r) => r.metrics.historyMessages), [16, 16, 8]);
      assert.equal(h.calls[8]!.input, composed(turns(1, 8), "p9"));
      assert.equal(h.calls[10]!.input, summarized(turns(1, 6), turns(7, 10), "p11"));
      assert.deepEqual(h.summaryLog, [
        "[ops-pilot] resumo: falhou na chamada (Error)",
        "[ops-pilot] resumo: descartado (vazio)",
      ]);
    } finally {
      await h.close();
    }
  });

  it("504 e 500 depois do resumo pronto: ele continua guardado, e a troca não é gravada", async () => {
    const h = await start({ timeoutMs: 200, extra: { react: counting(), hangs: hanging().behaviour } });
    try {
      const { conversationId } = (await talk(h, 1, 8))[0]!;
      assert.equal((await post(h, { message: "p9", conversationId, strategy: "hangs" })).status, 504);
      assert.equal((await post(h, { message: "p9", conversationId, strategy: "throws" })).status, 500);
      assert.equal(stored(h).length, 16);
      await chat(h, { message: "p9", conversationId });
      assert.equal(h.calls.at(-1)!.input, summarized(turns(1, 4), turns(5, 8), "p9"));
      assert.equal(h.summaryModel.callCount, 1);
    } finally {
      await h.close();
    }
  });

  it("cliente que desconecta, ou prazo do pedido, durante o resumo: a execução não começa e nada é gravado", async () => {
    const summaryModel = new GatedModel([echoSummary], { repeatLast: true });
    const held = gate();
    summaryModel.gates.push(held.promise, held.promise);
    const h = await start({ timeoutMs: 200, extra: { react: counting() }, summaryModel });
    try {
      const { conversationId } = (await talk(h, 1, 8))[0]!;
      const request = { message: "p9", conversationId };
      await assert.rejects(post(h, request, { signal: AbortSignal.timeout(30) }));
      assert.equal((await post(h, request)).status, 504);
      held.open();
      await sleep(30);
      assert.equal(h.calls.length, 8);
      assert.equal(stored(h).length, 16);
      assert.deepEqual(h.summaryLog, []);
      assert.equal((await h.conversations.load(conversationId)).summary, null);
    } finally {
      await h.close();
    }
  });
});

describe("POST /chat: evento summarize (011, US4)", () => {
  const isSummary = (e: ChatResponse["trace"][number]) => e.type === "summarize";

  it("em 20 turnos, só no 9º, no 13º e no 17º, na primeira posição, com o resumo que o pedido usou", async () => {
    const h = await start({ extra: { react: counting(), "plan-and-execute": counting() }, summaries: [withUsage(say("- resumo"), 812)] });
    try {
      const first = await talk(h, 1, 9);
      const { conversationId } = first[0]!;
      const replies = [
        ...first,
        ...(await talk(h, 10, 13, { conversationId, strategy: "plan-and-execute" })),
        ...(await talk(h, 14, 20, { conversationId, reflect: true })),
      ];
      const event = { node: "contexto", type: "summarize", messages: 8, summary: "- resumo", promptTokens: 812 };
      for (const [i, { trace, answer }] of replies.entries()) {
        const expected = [9, 13, 17].includes(i + 1) ? [event] : [];
        assert.deepEqual(trace.filter(isSummary), expected, `turno ${i + 1}`);
        assert.deepEqual(trace.slice(0, expected.length), expected);
        // 013: depois do resumo, a rota; o resto é o da estratégia
        assert.deepEqual([trace[expected.length]!.type, trace[expected.length]!.node], ["route", "roteador"]);
        // a resposta final é o último answer; na reflexão, a crítica que a aprovou vem depois, com a rota
        assert.deepEqual(trace.filter((e) => e.node === "resposta"), [{ node: "resposta", type: "answer", text: answer }]);
      }
      assert.equal((await h.conversations.load(conversationId)).summary?.summary, event.summary);
    } finally {
      await h.close();
    }
  });

  it("num turno em que o resumo falhou, não aparece", async () => {
    const h = await start({ extra: { react: counting() }, summaries: [new Error("cota"), echoSummary] });
    try {
      const replies = await talk(h, 1, 10);
      assert.deepEqual(replies.map((r) => r.trace.filter(isSummary).length), [0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
      const [event] = replies[9]!.trace;
      assert.ok(event?.type === "summarize");
      assert.deepEqual([event.messages, event.promptTokens], [10, null]);
    } finally {
      await h.close();
    }
  });

  it("só o contrato do /chat aceita o evento; tipos desconhecidos continuam recusados", () => {
    // 013: no /chat, todo evento traz o node; o summarize vem do contexto.
    const event = { node: "contexto", type: "summarize", messages: 8, summary: "x", promptTokens: null };
    const chatBody = (trace: unknown[]) => ({ ...inChat(result(), { conversationId: "c1", requestId: REQUEST_ID }), trace });
    assert.ok(ChatResponse.safeParse(chatBody([event])).success);
    for (const bad of [{ ...event, type: "resumir" }, { ...event, summary: "" }, { ...event, messages: 0 }, { ...event, messages: 41 }, { ...event, promptTokens: 0 }]) {
      assert.ok(!ChatResponse.safeParse(chatBody([bad])).success, JSON.stringify(bad));
    }
    const { node: _, ...bare } = event;
    assert.ok(!ChatResponse.safeParse(chatBody([bare])).success, "sem node");
    assert.ok(!RunResult.safeParse({ ...result(), trace: [bare] }).success);
  });
});

// ---------------------------------------------------------------------------------------------
// Feature 012: orçamento de contexto (specs/012-context-budget/contracts/http-chat.md)
// ---------------------------------------------------------------------------------------------

describe("POST /chat: tetos do contexto (012, US1)", () => {
  it("a execução recebe só o que cabe em cada teto, e historyMessages conta o que foi", async () => {
    const [close, far] = ["Cuido do checkout-api", "Moro em Lisboa"];
    const ask = "qual é o mais grave?";
    const h = await start({
      extra: { react: counting() },
      vectors: { [ask]: vector(1), [close]: near(0.8, 1), [far]: near(0.5, 2) },
      budget: { summary: 200, history: 2, memories: 6 },
    });
    try {
      await h.memories.remember("vini", far);
      await h.memories.remember("vini", close);
      const { conversationId } = await chat(h, { message: "um" });
      await chat(h, { message: "dois", conversationId });
      const reply = await chat(h, { message: ask, conversationId, userId: "vini" });
      const { input } = h.calls.at(-1)!;
      assert.ok(input.endsWith(composed(["dois", "r2"], ask)), input);
      assert.match(input, /Cuido do checkout-api/);
      assert.doesNotMatch(input, /Lisboa/);
      assert.equal(reply.metrics.historyMessages, 2);
      assert.deepEqual(stored(h).slice(0, 4), ["user: um", "assistant: r1", "user: dois", "assistant: r2"]);
    } finally {
      await h.close();
    }
  });

  it("estratégia nova, só no catálogo, já recebe o contexto cortado, com e sem reflexão (US2)", async () => {
    const h = await start({ extra: { react: counting(), nova: counting() }, budget: { summary: 200, history: 2, memories: 300 } });
    try {
      for (const reflect of [false, true]) {
        const { conversationId: own } = await chat(h, { message: "um" });
        await chat(h, { message: "dois", conversationId: own });
        const recent = reflect ? "r4" : "r2";
        await chat(h, { message: "três", conversationId: own, strategy: "nova", reflect });
        assert.equal(h.calls.at(-1)!.strategy, "nova");
        assert.equal(h.calls.at(-1)!.input, composed(["dois", recent], "três"));
      }
      const critic = String(h.model.received.at(-1)!.at(-1)!.content);
      assert.ok(critic.includes(h.calls.at(-1)!.input));
    } finally {
      await h.close();
    }
  });
});

describe("POST /chat: contextCuts (012, US4)", () => {
  it("aparece em toda resposta 200, com e sem cortes, e só traz números e um booleano", async () => {
    const h = await start({
      extra: { react: counting() },
      vectors: VECTORS,
      budget: { summary: 0, history: 2, memories: 1 },
    });
    try {
      await h.memories.remember("vini", FACT);
      let conversationId: string | undefined;
      const seen: Array<ChatResponse["metrics"]["contextCuts"]> = [];
      for (let n = 1; n <= 9; n++) {
        const reply = await chat(h, { message: `p${n}`, conversationId });
        conversationId = reply.conversationId;
        seen.push(reply.metrics.contextCuts);
      }
      assert.deepEqual(seen[0], NO_CUTS);
      assert.deepEqual(seen[1], NO_CUTS); // 2 mensagens de 1 token cabem exatas
      assert.deepEqual(seen[2], { messages: 2, memories: 0, summary: false });
      assert.deepEqual(seen[8], { messages: 6, memories: 0, summary: true });
      const known = await chat(h, { message: ASK_NAME, userId: "vini" });
      assert.deepEqual(known.metrics.contextCuts, { messages: 0, memories: 1, summary: false });
    } finally {
      await h.close();
    }
  });

  it("o contrato exige o campo, com a forma certa", () => {
    const body = inChat(result(), { conversationId: "c1", requestId: REQUEST_ID });
    const withCuts = (contextCuts: unknown) => ({ ...body, metrics: { ...body.metrics, contextCuts } });
    assert.ok(ChatResponse.safeParse(body).success);
    for (const wrong of [undefined, {}, { ...NO_CUTS, messages: -1 }, { ...NO_CUTS, summary: 1 }, { ...NO_CUTS, texto: "x" }]) {
      assert.ok(!ChatResponse.safeParse(withCuts(wrong)).success, JSON.stringify(wrong));
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Feature 013: grafo unificado com roteador (specs/013-unified-graph/contracts/http-chat.md)
// ---------------------------------------------------------------------------------------------

/** As estratégias reais e o roteador real, os dois sobre o mesmo roteiro. */
async function routed(script: ScriptStep[], over: { learning?: ScriptStep[] } = {}): Promise<Harness> {
  const model = new ScriptedModel(script);
  return start({ routes: ROUTES, router: createRouter({ model, routes: ROUTES }), model, tools: [listAlerts], ...over });
}
const choose = (route: string, reason = `porque ${route}`) => structured("route", { route, reason });

describe("POST /chat: o roteador escolhe (013, US1)", () => {
  it("sem strategy, a rota do roteador roda: route, strategy e uma chamada a mais", async () => {
    const h = await routed([
      choose("plan-and-execute", "pede várias etapas"),
      structured("plan", { steps: ["Listar"] }),
      callTool("list_alerts", {}),
      structured("replan", { decision: "encerrar", critique: "ok", steps: [], answer: "fim" }),
    ]);
    try {
      const body = await chat(h, { message: "abra um incidente para cada alerta" });
      assert.equal(body.strategy, "plan-and-execute");
      assert.deepEqual(body.trace[0], { node: "roteador", type: "route", route: "plan-and-execute", reason: "pede várias etapas", source: "router" });
      assert.deepEqual([body.trace[1]!.node, body.trace[1]!.type], ["plan-and-execute", "plan"]);
      assert.equal(body.trace.at(-1)!.node, "resposta");
      assert.equal(body.metrics.llmCalls, 4); // 1 do roteador + 3 do plan-and-execute
      assert.equal(h.model.callCount, 4);
    } finally {
      await h.close();
    }
  });

  it("numa continuação, o roteador recebe o mesmo texto que a estratégia", async () => {
    const h = await routed([choose("react"), say("r1"), choose("react"), say("r2")]);
    try {
      const { conversationId } = await chat(h, { message: "um" });
      await chat(h, { message: "resolva ele", conversationId });
      const [routerCall, strategyCall] = h.model.received.slice(2);
      const humanOf = (messages: typeof routerCall) => messages!.find((m) => m.getType() === "human")!.content;
      assert.equal(humanOf(routerCall), composed(["um", "r1"], "resolva ele"));
      assert.equal(humanOf(routerCall), humanOf(strategyCall));
    } finally {
      await h.close();
    }
  });
});

describe("POST /chat: strategy é o override (013, US2)", () => {
  /** Estratégias reais em `model`; o roteador, num modelo só dele, sem roteiro: qualquer chamada falharia. */
  async function overridden(script: ScriptStep[]) {
    const routerModel = new ScriptedModel([]);
    const model = new ScriptedModel(script);
    const h = await start({ routes: ROUTES, router: createRouter({ model: routerModel, routes: ROUTES }), model, tools: [listAlerts] });
    return { h, routerModel };
  }

  it("com strategy, o roteador não é chamado, e o trace diz que a escolha foi do cliente", async () => {
    const { h, routerModel } = await overridden([say("sem alertas")]);
    try {
      const body = await chat(h, { message: "oi", strategy: "react" });
      assert.equal(routerModel.callCount, 0);
      assert.equal(body.strategy, "react");
      assert.deepEqual(body.trace[0], { node: "roteador", type: "route", route: "react", reason: CLIENT_REASON, source: "client" });
      assert.equal(body.metrics.llmCalls, 1); // só a estratégia
      assert.equal(body.answer, "sem alertas");
    } finally {
      await h.close();
    }
  });

  it("reflection forçada com reflect: true passa pelo crítico uma vez só", async () => {
    const { h, routerModel } = await overridden([say("r"), structured("verdict", { approved: true, feedback: "" })]);
    try {
      const body = await chat(h, { message: "oi", strategy: "reflection", reflect: true });
      assert.equal(routerModel.callCount, 0);
      assert.equal(body.strategy, "reflection");
      assert.equal(h.model.callCount, 2); // react + 1 crítica; uma segunda camada pediria mais uma
      assert.equal(body.metrics.llmCalls, 2);
      assert.equal(body.trace.filter((e) => e.type === "critique").length, 1);
    } finally {
      await h.close();
    }
  });

  it("reflect:react e React dão 422 com as quatro rotas; vazia ou null, 400; nada é chamado", async () => {
    const { h, routerModel } = await overridden([]);
    try {
      for (const strategy of ["reflect:react", "React"]) {
        const reply = await post(h, { message: "oi", strategy });
        assert.equal(reply.status, 422, strategy);
        const error = errorOf(reply);
        assert.ok(error.code === "UNKNOWN_STRATEGY");
        assert.deepEqual(error.validStrategies, ["react", "plan-and-execute", "reflection", "team"]);
      }
      for (const strategy of ["", null]) {
        assert.equal((await post(h, { message: "oi", strategy })).status, 400, JSON.stringify(strategy));
      }
      assert.equal(routerModel.callCount, 0);
      assert.equal(h.model.callCount, 0);
      assert.deepEqual(stored(h), []);
    } finally {
      await h.close();
    }
  });
});

describe("POST /chat: node em todo evento (013, US3)", () => {
  it("resumo, rota e reflexão reprovada: cada evento com a etapa que o produziu, na ordem do fluxo", async () => {
    const before = Array.from({ length: 8 }, (_, i) => say(`r${i + 1}`));
    const h = await routed([
      ...before,
      choose("reflection", "pede revisão"),
      callTool("list_alerts", {}),
      say("rascunho"),
      structured("verdict", { approved: false, feedback: "cite o id do alerta" }),
      say("ALT-001 disparando"),
      structured("verdict", { approved: true, feedback: "" }),
    ]);
    try {
      const { conversationId } = await chat(h, { message: "p1", strategy: "react" });
      for (let i = 2; i <= 8; i++) await chat(h, { message: `p${i}`, conversationId, strategy: "react" });
      const reply = await post(h, { message: "revise os alertas", conversationId });
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      const body = ChatResponse.parse(reply.body); // SC-001: o contrato exige node em todo evento

      assert.equal(body.strategy, "reflection");
      assert.ok(body.trace.every((e) => typeof e.node === "string" && e.node.length > 0));
      assert.deepEqual(
        body.trace.map((e) => `${e.node}:${e.type}`),
        [
          "contexto:summarize",
          "roteador:route",
          "reflection:action",
          "reflection:observation",
          "reflection:answer", // o rascunho reprovado fica com a rota
          "reflection:critique",
          "resposta:answer", // só a resposta final
          "reflection:critique", // a crítica que a aprovou vem depois, com a rota
        ],
      );
      assert.deepEqual(body.trace.filter((e) => e.node === "resposta"), [{ node: "resposta", type: "answer", text: body.answer }]);
      assert.equal(body.answer, "ALT-001 disparando");
      assert.equal(body.reflection?.regenerations, 1);
    } finally {
      await h.close();
    }
  });
});

describe("POST /chat: o roteador nunca derruba o pedido (013, US4)", () => {
  /** Estratégias reais em `model`; o roteador, em `routerModel`, com o log capturado. */
  async function withRouter(routerModel: ScriptedModel, script: ScriptStep[], timeoutMs?: number) {
    const lines: string[] = [];
    const model = new ScriptedModel(script);
    const router = createRouter({ model: routerModel, routes: ROUTES, log: textLog((line) => void lines.push(line)) });
    const h = await start({ routes: ROUTES, router, model, tools: [listAlerts], ...(timeoutMs !== undefined ? { timeoutMs } : {}) });
    return { h, lines };
  }

  it("roteador que falha: 200 pelo react, com a rota padrão e o tipo da falha no trace e no log", async () => {
    const { h, lines } = await withRouter(new ScriptedModel([new Error("fora do ar")]), [say("sem alertas")]);
    try {
      const body = await chat(h, { message: "liste os alertas" });
      assert.equal(body.strategy, "react");
      assert.equal(body.answer, "sem alertas");
      assert.deepEqual(body.trace[0], {
        node: "roteador",
        type: "route",
        route: "react",
        reason: FALLBACK_REASON,
        source: "fallback",
        failure: "Error",
      });
      assert.equal(body.metrics.llmCalls, 2); // a tentativa do roteador conta
      assert.deepEqual(lines, ["[ops-pilot] roteador: falhou (Error)"]);
      assert.equal(stored(h).length, 2);
    } finally {
      await h.close();
    }
  });

  it("prazo do pedido esgotado durante o roteador: o 504 de sempre, nada gravado, a estratégia nem começa", async () => {
    const routerModel = new GatedModel([choose("react")]);
    const stuck = gate();
    routerModel.gates[0] = stuck.promise;
    const { h, lines } = await withRouter(routerModel, [], 100);
    try {
      const reply = await post(h, { message: "liste os alertas" });
      assert.equal(reply.status, 504);
      assert.equal(errorOf(reply).code, "TIMEOUT");
      stuck.open();
      await sleep(30);
      assert.equal(h.model.callCount, 0);
      assert.deepEqual(stored(h), []);
      assert.deepEqual(lines, []); // o motivo é o prazo do pedido, não uma falha do roteador
    } finally {
      stuck.open();
      await h.close();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Feature 014: modelo de reserva (specs/014-model-fallback/contracts/http-chat.md)
// ---------------------------------------------------------------------------------------------

const RESERVE = "teste/reserva";

/** O que um modelo saudável responde: conforme a ferramenta pedida, ou `list_alerts` e depois o texto. */
function healthy(model: string, body: SentBody): ProviderAnswer {
  const names = ((body.tools ?? []) as Array<{ function: { name: string } }>).map((t) => t.function.name);
  if (names.length === 0) return { message: textMessage("resumo") };
  const only = names.length === 1 ? names[0] : undefined;
  if (only === "route") return { message: toolCallMessage("route", { route: "react", reason: "uma consulta" }) };
  if (only === "learning") return { message: toolCallMessage("learning", { hasLearning: true, fact: "É do time de pagamentos." }) };
  const last = body.messages.at(-1)!;
  return { message: last.role === "tool" ? textMessage(`resposta de ${model}`) : toolCallMessage("list_alerts", {}) };
}

const isRouting = (body: SentBody) => JSON.stringify(body.tools ?? []).includes('"name":"route"');
const afterTool = (body: SentBody) => body.messages.at(-1)!.role === "tool";

/** O servidor com a fábrica de verdade, sobre um provedor falso. `broken` decide quem falha; o resto responde. */
async function resilient(
  broken: (model: string, body: SentBody, nth: number) => ProviderAnswer | undefined,
  { reserve = RESERVE, timeoutMs, waitMs = 0 }: { reserve?: string | null; timeoutMs?: number; waitMs?: number } = {},
  over: Parameters<typeof start>[0] = {},
) {
  const provider = fakeProvider((model, body, nth) => broken(model, body, nth) ?? healthy(model, body));
  const lines: string[] = [];
  const stderr: string[] = [];
  const log = logTo(lines, stderr);
  const { model, sessions } = createModels(
    { apiKey: "x", model: MODEL },
    { reserve: reserve ?? undefined, fetch: provider.fetch, sleep: () => sleep(waitMs), log },
  );
  const router = createRouter({ model, routes: ROUTES, log });
  const h = await start({
    stderr,
    routes: ROUTES,
    router,
    sessions,
    live: model,
    tools: [listAlerts],
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...over,
  });
  return { h, provider, lines };
}
const down = (model: string): ProviderAnswer | undefined => (model === MODEL ? 503 : undefined);

describe("POST /chat: o principal cai, a reserva atende (014, US1)", () => {
  it("200 pela reserva, com a rota dela, e só 2 pedidos ao principal no pedido inteiro; o seguinte recomeça", async () => {
    const { h, provider } = await resilient(down);
    try {
      const body = await chat(h, { message: QUESTION });
      assert.equal(body.answer, `resposta de ${RESERVE}`);
      assert.equal(body.metrics.modelUsed, RESERVE);
      const route = body.trace.find((e) => e.type === "route")!;
      assert.deepEqual([route.type === "route" && route.source, body.strategy], ["router", "react"]);
      assert.deepEqual(provider.models, [MODEL, MODEL, RESERVE, RESERVE, RESERVE]);
      assert.equal(body.metrics.llmCalls, 3); // uma por etapa que obteve resposta (FR-016)

      provider.models.length = 0;
      await chat(h, { message: "e agora?", conversationId: body.conversationId });
      assert.deepEqual(provider.models, [MODEL, MODEL, RESERVE, RESERVE, RESERVE]);
    } finally {
      await h.close();
    }
  });

  it("o aprendizado, depois da resposta, recomeça pelo principal, mesmo num pedido que trocou", async () => {
    const { h, provider, lines } = await resilient((model, _body, nth) => (model === MODEL && nth <= 2 ? 503 : undefined));
    try {
      await chat(h, { message: QUESTION, userId: "ana" });
      await h.learner.drain();
      assert.deepEqual(provider.models, [MODEL, MODEL, RESERVE, RESERVE, RESERVE, MODEL]);
      assert.equal(lines.length, 1); // só a troca do pedido
    } finally {
      await h.close();
    }
  });
});

describe("POST /chat: falha passageira (014, US2)", () => {
  it("uma falha única no principal: ele mesmo responde, sem troca e sem a reserva", async () => {
    const { h, provider, lines } = await resilient((_model, _body, nth) => (nth === 1 ? 503 : undefined));
    try {
      const body = await chat(h, { message: QUESTION });
      assert.equal(body.metrics.modelUsed, MODEL);
      assert.equal(body.answer, `resposta de ${MODEL}`);
      assert.deepEqual(body.trace.map((e) => e.type), ["route", "action", "observation", "answer"]);
      assert.deepEqual(provider.models, [MODEL, MODEL, MODEL, MODEL]);
      assert.deepEqual(lines, []);
    } finally {
      await h.close();
    }
  });
});

describe("POST /chat: nenhum modelo responde (014, US3)", () => {
  it("503 em até 5 s com as esperas reais, sem gravar nem aprender, e a conversa segue no pedido seguinte", async () => {
    let broken = false;
    const { h, provider } = await resilient(() => (broken ? 503 : undefined), { waitMs: 500 });
    try {
      const { conversationId } = await chat(h, { message: "p1" });
      const before = stored(h);
      broken = true;
      provider.models.length = 0;
      const reply = await post(h, { message: "p2", conversationId, userId: "ana" });
      assert.equal(reply.status, 503);
      assert.deepEqual(reply.body, {
        requestId: reply.header,
        error: {
          code: "MODEL_UNAVAILABLE",
          message: `Nenhum modelo respondeu (${MODEL}, ${RESERVE}). Tente de novo em instantes.`,
          models: [MODEL, RESERVE],
          toolsExecuted: [],
        },
      });
      assert.ok(reply.ms < 5000, `${reply.ms} ms`);
      await h.learner.drain();
      assert.deepEqual(provider.models, [MODEL, MODEL, RESERVE, RESERVE]); // nem a estratégia nem o aprendizado chamam
      assert.deepEqual(stored(h), before);
      assert.deepEqual(h.learnLog, []);

      broken = false;
      const next = await chat(h, { message: "p2", conversationId });
      assert.equal(next.metrics.historyMessages, 2);
    } finally {
      await h.close();
    }
  });

  it("depois de uma ferramenta: 503 com o nome dela, e nada gravado", async () => {
    const { h } = await resilient((_model, body) => (afterTool(body) ? 503 : undefined));
    try {
      const reply = await post(h, { message: QUESTION, strategy: "react" });
      assert.equal(reply.status, 503);
      const error = errorOf(reply);
      assert.ok(error.code === "MODEL_UNAVAILABLE");
      assert.deepEqual(error.toolsExecuted, ["list_alerts"]);
      assert.deepEqual(stored(h), []);
    } finally {
      await h.close();
    }
  });

  it("sem reserva, models traz só o principal", async () => {
    const { h } = await resilient(down, { reserve: null });
    try {
      const error = errorOf(await post(h, { message: QUESTION }));
      assert.ok(error.code === "MODEL_UNAVAILABLE");
      assert.deepEqual(error.models, [MODEL]);
    } finally {
      await h.close();
    }
  });

  it("prazo total durante uma tentativa: o 504 de sempre, sem tentar a reserva", async () => {
    const { h, provider, lines } = await resilient((model) => (model === MODEL ? "hang" : undefined), { timeoutMs: 60 });
    try {
      const reply = await post(h, { message: QUESTION });
      assert.equal(reply.status, 504);
      assert.equal(errorOf(reply).code, "TIMEOUT");
      await sleep(30);
      assert.deepEqual(provider.models, [MODEL]);
      assert.deepEqual([stored(h), lines], [[], []]);
    } finally {
      await h.close();
    }
  });
});

describe("POST /chat: evento fallback e log (014, US4)", () => {
  it("principal que cai só na estratégia: um evento no começo da rota e uma linha no stderr", async () => {
    const { h, lines } = await resilient((model, body) => (model === MODEL && !isRouting(body) ? 503 : undefined));
    try {
      const body = await chat(h, { message: QUESTION });
      assert.deepEqual(
        body.trace.map((e) => `${e.node}:${e.type}`),
        ["roteador:route", "react:fallback", "react:action", "react:observation", "resposta:answer"],
      );
      assert.deepEqual(body.trace[1], {
        node: "react",
        type: "fallback",
        from: MODEL,
        to: RESERVE,
        failure: "HTTP 503",
        attempts: 2,
      });
      assert.deepEqual(lines, [`[ops-pilot] modelo: ${MODEL} falhou (HTTP 503) em react; usando a reserva ${RESERVE}`]);
    } finally {
      await h.close();
    }
  });

  it("troca no resumo: o evento vem antes do summarize, e o resto do pedido já é da reserva", async () => {
    let broken = false;
    const { h, provider } = await resilient((model) => (broken ? down(model) : undefined));
    try {
      let conversationId: string | undefined;
      for (let i = 0; i < 8; i++) {
        conversationId = (await chat(h, { message: `p${i}`, strategy: "react", ...(conversationId ? { conversationId } : {}) })).conversationId;
      }
      broken = true;
      provider.models.length = 0;
      const body = await chat(h, { message: "p9", conversationId });
      assert.deepEqual(body.trace.slice(0, 3).map((e) => `${e.node}:${e.type}`), ["contexto:fallback", "contexto:summarize", "roteador:route"]);
      assert.deepEqual(provider.models, [MODEL, MODEL, RESERVE, RESERVE, RESERVE, RESERVE]);
    } finally {
      await h.close();
    }
  });

  it("nenhum texto da conversa, do modelo ou do provedor sai no evento, no stderr ou no 503 (SC-006)", async () => {
    const MARK = "MARCA-7319";
    const leaky: ProviderAnswer = { message: `recusado: ${MARK}`, status: 503 };
    const one = await resilient((model) => (model === MODEL ? leaky : undefined));
    const both = await resilient((_model, body) => (afterTool(body) ? leaky : undefined));
    try {
      const body = await chat(one.h, { message: `alertas ${MARK}` });
      const event = body.trace.find((e) => e.type === "fallback");
      assert.ok(event);
      assert.doesNotMatch(JSON.stringify(event), new RegExp(MARK));

      const reply = await post(both.h, { message: `alertas ${MARK}` });
      assert.equal(reply.status, 503);
      assert.doesNotMatch(JSON.stringify(reply.body), new RegExp(MARK));
      assert.equal(both.lines.length, 2); // a troca e o esgotamento
      for (const line of [...one.lines, ...both.lines]) assert.doesNotMatch(line, new RegExp(MARK));
      assert.deepEqual(eventsOf(both.h, "internal.error"), []); // um 503 não é erro interno
    } finally {
      await one.h.close();
      await both.h.close();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Feature 015: registro dos pedidos (specs/015-request-trace/contracts/http.md)
// ---------------------------------------------------------------------------------------------

/** GET /requests/:id. `id` vai para a URL como está. */
async function getRequest(h: Harness, id: string): Promise<Omit<Reply, "ms">> {
  const response = await fetch(`${h.base}/requests/${id}`);
  return { status: response.status, header: response.headers.get("x-request-id"), body: await response.json() };
}

/** O registro de um pedido, que tem de existir, conferido contra o contrato. */
async function recorded(h: Harness, id: string | null): Promise<RequestResponse> {
  const reply = await getRequest(h, String(id));
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  assert.equal(reply.header, null); // o id no cabeçalho é só do /chat
  assert.deepEqual(RequestResponse.parse(reply.body), reply.body);
  return reply.body as RequestResponse;
}

const requestCount = (h: Harness) => Number(h.requests._db.prepare("SELECT count(*) AS n FROM requests").get()!.n);
const flow = (trace: ReadonlyArray<{ node: string; type: string }>) => trace.map((e) => `${e.node}:${e.type}`);
const NOT_FOUND = { error: { code: "REQUEST_NOT_FOUND", message: "Pedido não encontrado." } };

describe("requestId no /chat (015, US1)", () => {
  it("200, 400, JSON malformado, 404, 413 e 422: no corpo e no cabeçalho, um por pedido", async () => {
    const h = await start();
    try {
      const replies = [
        await post(h, { message: QUESTION }),
        await post(h, { message: " " }),
        await post(h, undefined, { raw: "{oops" }),
        await post(h, { message: "oi", conversationId: "nao-existe" }),
        await post(h, { message: "x".repeat(200_000) }),
        await post(h, { message: "oi", strategy: "foo" }),
      ];
      assert.deepEqual(replies.map((r) => r.status), [200, 400, 400, 404, 413, 422]);
      // `post` já confere que o corpo e o cabeçalho trazem o mesmo id.
      assert.equal(new Set(replies.map((r) => r.header)).size, replies.length);
    } finally {
      await h.close();
    }
  });

  it("o X-Request-Id do cliente é ignorado", async () => {
    const h = await start();
    try {
      const response = await fetch(`${h.base}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-request-id": REQUEST_ID },
        body: JSON.stringify({ message: QUESTION }),
      });
      const { requestId } = ChatResponse.parse(await response.json());
      assert.notEqual(requestId, REQUEST_ID);
      assert.equal(response.headers.get("x-request-id"), requestId);
      assert.equal((await getRequest(h, REQUEST_ID)).status, 404);
    } finally {
      await h.close();
    }
  });

  it("as outras rotas não trazem o id", async () => {
    const h = await start();
    try {
      const other = await post(h, { message: "oi" }, { path: "/nada" }); // `post` confere a ausência
      assert.deepEqual([other.status, other.header], [404, null]);
      assert.deepEqual(await getRequest(h, REQUEST_ID), { status: 404, header: null, body: NOT_FOUND });
    } finally {
      await h.close();
    }
  });
});

describe("GET /requests/:id: pedido respondido (015, US1)", () => {
  it("o mesmo trace e as mesmas métricas da resposta, com a mensagem e a pessoa", async () => {
    const h = await start();
    try {
      const since = Date.now();
      const body = await chat(h, { message: `  ${QUESTION}  `, userId: "ana" });
      const { startedAt, durationMs, ...rest } = await recorded(h, body.requestId);
      assert.deepEqual(rest, {
        requestId: body.requestId,
        outcome: "completed",
        status: 200,
        errorCode: null,
        conversationId: body.conversationId,
        userId: "ana",
        client: null,
        message: QUESTION,
        strategy: "react",
        stoppedBy: "answer",
        metrics: body.metrics,
        trace: body.trace,
      });
      assert.ok(Date.parse(startedAt) >= since && Date.parse(startedAt) <= Date.now());
      assert.ok(durationMs >= 0 && durationMs < 5000);
    } finally {
      await h.close();
    }
  });

  it("resposta parcial também é completed; sem userId, null", async () => {
    const h = await start();
    try {
      const body = await chat(h, { message: QUESTION, strategy: "partial-error" });
      const saved = await recorded(h, body.requestId);
      assert.deepEqual([saved.outcome, saved.status, saved.errorCode, saved.stoppedBy, saved.userId], ["completed", 200, null, "error", null]);
      assert.deepEqual(saved.trace, body.trace);
    } finally {
      await h.close();
    }
  });

  it("o registro já está na base quando a resposta sai", async () => {
    const sequence: string[] = [];
    const h = await start({
      wrapRequests: (store) => ({
        ...passthrough(store),
        load: (id) => store.load(id),
        listSince: (from) => store.listSince(from),
        async save(record) {
          await sleep(30); // uma gravação lenta atrasa a resposta, e não o contrário (FR-009)
          await store.save(record);
          sequence.push("gravou");
        },
      }),
    });
    try {
      const { requestId } = await chat(h, { message: QUESTION });
      sequence.push("respondeu");
      assert.deepEqual(sequence, ["gravou", "respondeu"]);
      await recorded(h, requestId);
    } finally {
      await h.close();
    }
  });

  it("pedidos simultâneos: cada registro com o seu trace", async () => {
    const h = await start({
      extra: {
        echo: async (input) => {
          await sleep(input.length % 7);
          return result({ answer: input, trace: [{ type: "thought", text: `pensei em ${input}` }, { type: "answer", text: input }] });
        },
      },
    });
    try {
      const bodies = await Promise.all(
        Array.from({ length: 12 }, (_, i) => chat(h, { message: `pergunta ${"x".repeat(i)}${i}`, strategy: "echo" })),
      );
      for (const body of bodies) {
        const saved = await recorded(h, body.requestId);
        assert.deepEqual([saved.message, saved.conversationId], [body.answer, body.conversationId]);
        assert.deepEqual(saved.trace, body.trace);
      }
      assert.equal(new Set(bodies.map((b) => b.requestId)).size, 12);
    } finally {
      await h.close();
    }
  });

  it("id inexistente, malformado ou de pedido recusado: o mesmo 404", async () => {
    const h = await start();
    try {
      const refused = [
        await post(h, { message: " " }),
        await post(h, undefined, { raw: "{oops" }),
        await post(h, { message: "oi", conversationId: "nao-existe" }),
        await post(h, { message: "oi", strategy: "foo" }),
      ].map((r) => String(r.header));
      for (const id of [REQUEST_ID, "abc", "%E0", "%27%20OR%201%3D1", ...refused]) {
        assert.deepEqual(await getRequest(h, id), { status: 404, header: null, body: NOT_FOUND }, id);
      }
      assert.equal(requestCount(h), 0);
    } finally {
      await h.close();
    }
  });

  it("a consulta não chama o modelo nem grava", async () => {
    const h = await start();
    try {
      const { requestId } = await chat(h, { message: QUESTION });
      const before = [h.calls.length, h.model.callCount, stored(h), requestCount(h)];
      const first = await recorded(h, requestId);
      assert.deepEqual(await recorded(h, requestId), first);
      assert.deepEqual([h.calls.length, h.model.callCount, stored(h), requestCount(h)], before);
    } finally {
      await h.close();
    }
  });

  it("createApp sem requests ou sem log é recusado", () => {
    const model = new ScriptedModel([]);
    const base = { deps: { model, tools: [] }, learner: inert, summarizer: forgetful, router: fixedRouter("react") };
    assert.throws(() => createApp({ ...base } as never), /requests/);
    assert.throws(() => createApp({ ...base, requests: { save: async () => {} } } as never), /requests/);
    assert.throws(() => createApp({ ...base } as never), /log deve/);
  });
});

describe("GET /requests/:id: pedido que falhou (015, US2)", () => {
  it("503 depois de uma ferramenta: o código, e a ferramenta com argumentos e resultado", async () => {
    const { h } = await resilient((_model, body) => (afterTool(body) ? 503 : undefined));
    try {
      const reply = await post(h, { message: QUESTION, strategy: "react", userId: "ana" });
      assert.equal(reply.status, 503);
      const saved = await recorded(h, reply.header);
      assert.deepEqual(
        [saved.outcome, saved.status, saved.errorCode, saved.message, saved.userId, saved.strategy, saved.conversationId],
        ["failed", 503, "MODEL_UNAVAILABLE", QUESTION, "ana", "react", null],
      );
      assert.deepEqual(flow(saved.trace), ["roteador:route", "react:fallback", "react:action", "react:observation", "react:answer"]);
      assert.deepEqual(saved.trace[2], { node: "react", type: "action", tool: "list_alerts", args: {} });
      const observation = saved.trace[3]!;
      assert.ok(observation.type === "observation" && observation.result !== undefined);
      assert.equal(saved.stoppedBy, "error");
      assert.ok(saved.metrics && saved.metrics.llmCalls > 0);
      // Registrar a falha não grava a conversa nem ensina (FR-011).
      await h.learner.drain();
      assert.deepEqual([stored(h), h.learnLog, h.memories._all("ana")], [[], [], []]);
    } finally {
      await h.close();
    }
  });

  it("503 já no roteador de uma conversa: a conversa, a troca e a rota padrão", async () => {
    let broken = false;
    const { h } = await resilient(() => (broken ? 503 : undefined));
    try {
      const { conversationId } = await chat(h, { message: "p1" });
      broken = true;
      const saved = await recorded(h, (await post(h, { message: "p2", conversationId })).header);
      assert.equal(saved.conversationId, conversationId);
      assert.deepEqual(flow(saved.trace).slice(0, 2), ["roteador:fallback", "roteador:route"]);
      assert.equal(saved.strategy, "react");
    } finally {
      await h.close();
    }
  });

  const toolNames = (body: SentBody) => ((body.tools ?? []) as Array<{ function: { name: string } }>).map((t) => t.function.name);
  for (const route of ["react", "plan-and-execute", "reflection"]) {
    it(`504 com o modelo travado depois da ferramenta, em ${route}`, async () => {
      const { h, provider } = await resilient(
        (_model, body) => {
          const [name] = toolNames(body);
          if (name === "plan") return { message: toolCallMessage("plan", { steps: ["listar os alertas"] }) };
          if (name === "replan") return "hang";
          return route !== "plan-and-execute" && afterTool(body) ? "hang" : undefined;
        },
        { timeoutMs: 250 },
      );
      try {
        const reply = await post(h, { message: QUESTION, strategy: route, userId: "ana" });
        assert.equal(reply.status, 504);
        const saved = await recorded(h, reply.header);
        assert.deepEqual([saved.outcome, saved.status, saved.errorCode, saved.strategy], ["failed", 504, "TIMEOUT", route]);
        const steps = flow(saved.trace);
        assert.ok(steps.includes(`${route}:action`) && steps.includes(`${route}:observation`), steps.join(" "));
        assert.ok(!steps.some((step) => step.startsWith("resposta:")));
        // A chamada em curso é cancelada: sem isso, ela seguiria por 60 s e ainda tentaria a reserva, gastando cota à toa.
        assert.equal(provider.pending(), 0);
        await h.learner.drain();
        assert.deepEqual([stored(h), h.memories._all("ana")], [[], []]);
      } finally {
        await h.close();
      }
    });
  }

  it("504 durante o roteador: sem rota nem métricas", async () => {
    const stuck: Router = {
      route: (_text, { signal }) =>
        new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason), { once: true })),
    };
    const h = await start({ timeoutMs: 40, router: stuck });
    try {
      const saved = await recorded(h, (await post(h, { message: QUESTION })).header);
      assert.deepEqual([saved.strategy, saved.stoppedBy, saved.metrics, saved.trace], [null, null, null, []]);
    } finally {
      await h.close();
    }
  });

  it("500: a estratégia lança ou sai do contrato; o registro tem a rota e nada do erro", async () => {
    const h = await start();
    try {
      for (const strategy of ["throws", "bad-contract"]) {
        const reply = await post(h, { message: QUESTION, strategy });
        assert.equal(reply.status, 500);
        const saved = await recorded(h, reply.header);
        assert.deepEqual([saved.outcome, saved.status, saved.errorCode, saved.strategy], ["failed", 500, "INTERNAL", strategy]);
        assert.deepEqual([flow(saved.trace), saved.metrics], [["roteador:route"], null]);
        assert.doesNotMatch(JSON.stringify(saved), /hunter2/);
      }
      assert.deepEqual(stored(h), []);
    } finally {
      await h.close();
    }
  });

  it("cliente que desconecta: client_closed, sem status, com o que foi feito", async () => {
    const hang = hanging();
    const saves: RequestRecord[] = [];
    const h = await start({
      extra: { hangs: hang.behaviour },
      wrapRequests: (store) => ({ ...passthrough(store), load: (id) => store.load(id), listSince: (from) => store.listSince(from), save: (r) => (saves.push(r), store.save(r)) }),
    });
    try {
      const client = new AbortController();
      setTimeout(() => client.abort(), 30);
      await assert.rejects(post(h, { message: QUESTION, strategy: "hangs", userId: "ana" }, { signal: client.signal }));
      await until(() => saves.length === 1, "o registro");
      const saved = await recorded(h, saves[0]!.id);
      assert.deepEqual([saved.outcome, saved.status, saved.errorCode], ["client_closed", null, null]);
      assert.deepEqual(flow(saved.trace), ["roteador:route", "hangs:thought", "hangs:action", "hangs:observation", "hangs:answer"]);
      await h.learner.drain();
      assert.deepEqual([stored(h), h.analyst.callCount], [[], 0]);
    } finally {
      await h.close();
    }
  });

  it("cliente que sai com a troca já gravada: client_closed, com o trace completo", async () => {
    const client = new AbortController();
    const saves: RequestRecord[] = [];
    const h = await start({
      wrap: (store) => ({
        create: () => store.create(),
        load: (id) => store.load(id),
        saveSummary: (id, summary) => store.saveSummary(id, summary),
        async append(id, messages) {
          await store.append(id, messages);
          client.abort();
          await sleep(40); // o servidor percebe a saída antes de o grafo terminar
        },
      }),
      wrapRequests: (store) => ({ ...passthrough(store), load: (id) => store.load(id), listSince: (from) => store.listSince(from), save: (r) => (saves.push(r), store.save(r)) }),
    });
    try {
      await assert.rejects(post(h, { message: QUESTION, userId: "ana" }, { signal: client.signal }));
      await until(() => saves.length === 1, "o registro");
      const saved = await recorded(h, saves[0]!.id);
      assert.deepEqual([saved.outcome, saved.status, flow(saved.trace).at(-1)], ["client_closed", null, "resposta:answer"]);
      assert.ok(saved.conversationId !== null && stored(h).length === 2);
      await h.learner.drain();
      assert.equal(h.analyst.callCount, 0);
    } finally {
      await h.close();
    }
  });

  it("estratégia que ignora o sinal: espera até SETTLE_MS, e o que ela devolve depois não muda o registro", async () => {
    let finished = false;
    const deaf: Behaviour = async () => {
      await sleep(500);
      finished = true;
      return result();
    };
    const h = await start({ timeoutMs: 50, extra: { deaf } });
    try {
      const reply = await post(h, { message: QUESTION, strategy: "deaf" });
      assert.equal(reply.status, 504);
      assert.equal(finished, false);
      assert.ok(reply.ms >= 50 + SETTLE_MS - 20 && reply.ms < 490, `${reply.ms} ms`);
      const saved = await recorded(h, reply.header);
      assert.deepEqual([flow(saved.trace), saved.metrics], [["roteador:route"], null]);
      await sleep(350);
      assert.equal(finished, true);
      assert.deepEqual(await recorded(h, reply.header), saved);
      assert.deepEqual([requestCount(h), stored(h)], [1, []]);
    } finally {
      await h.close();
    }
  });
});

describe("log do servidor (015, US3)", () => {
  /** As linhas de um pedido, na ordem. */
  const linesOf = (h: Pick<Harness, "stderr">, id: string | null) => entries(h).filter((e) => e.requestId === id);

  /** `request.start`, um `trace` por evento do registro, na mesma ordem, e `request.end`; devolve o último. */
  function assertSameStory(h: Harness, saved: RequestResponse): Entry {
    const lines = linesOf(h, saved.requestId);
    assert.equal(lines[0]!.event, "request.start");
    const traced = lines.filter((e) => e.event === "trace");
    assert.deepEqual(traced.map((e) => e.seq), saved.trace.map((_, i) => i));
    assert.deepEqual(traced.map((e) => `${e.node}:${e.type}`), flow(saved.trace));
    const ends = lines.filter((e) => e.event === "request.end");
    assert.equal(ends.length, 1);
    const end = ends[0]!;
    assert.ok(traced.every((e) => lines.indexOf(e) < lines.indexOf(end)));
    assert.deepEqual(
      [end.outcome, end.status ?? null, end.code ?? null, end.conversationId ?? null, end.strategy ?? null, end.stoppedBy ?? null],
      [saved.outcome, saved.status, saved.errorCode, saved.conversationId, saved.strategy, saved.stoppedBy],
    );
    assert.equal(end.durationMs, saved.durationMs);
    assert.equal(end.recorded, true);
    return end;
  }

  it("200: a mesma história do registro, com as métricas no fim, antes de a resposta sair", async () => {
    const h = await start();
    try {
      const body = await chat(h, { message: QUESTION });
      const end = assertSameStory(h, await recorded(h, body.requestId));
      assert.equal(end.level, "info");
      assert.deepEqual([end.llmCalls, end.promptTokens, end.modelUsed], [2, undefined, MODEL]);
      const observation = eventsOf(h, "trace").find((e) => e.type === "observation")!;
      assert.deepEqual([observation.tool, observation.failed, typeof observation.chars], ["list_alerts", false, "number"]);
      assert.equal(h.stderr.length, 1 + body.trace.length + 1);
    } finally {
      await h.close();
    }
  });

  it("503: a troca, a falta de modelo e o fim com erro, todos com o id do pedido", async () => {
    const { h } = await resilient((_model, body) => (afterTool(body) ? 503 : undefined));
    try {
      const { header } = await post(h, { message: QUESTION });
      const end = assertSameStory(h, await recorded(h, header));
      assert.deepEqual([end.level, end.code], ["error", "MODEL_UNAVAILABLE"]);
      const [swap] = eventsOf(h, "model.fallback");
      assert.deepEqual([swap!.requestId, swap!.from, swap!.to, swap!.attempts, swap!.stage], [header, MODEL, RESERVE, 2, "react"]);
      assert.deepEqual(eventsOf(h, "model.unavailable").map((e) => e.requestId), [header]);
      assert.deepEqual(eventsOf(h, "internal.error"), []);
    } finally {
      await h.close();
    }
  });

  it("504 e cliente que sai: o fim de cada um", async () => {
    const hang = hanging();
    const h = await start({ timeoutMs: 80, extra: { hangs: hang.behaviour } });
    try {
      const late = await post(h, { message: QUESTION, strategy: "hangs" });
      assert.equal(assertSameStory(h, await recorded(h, late.header)).code, "TIMEOUT");

      const client = new AbortController();
      setTimeout(() => client.abort(), 20);
      await assert.rejects(post(h, { message: QUESTION, strategy: "hangs" }, { signal: client.signal }));
      await until(() => eventsOf(h, "request.end").length === 2, "o fim do pedido abandonado");
      const gone = eventsOf(h, "request.end")[1]!;
      assertSameStory(h, await recorded(h, gone.requestId!));
      assert.deepEqual([gone.outcome, gone.status, gone.level], ["client_closed", undefined, "info"]);
    } finally {
      await h.close();
    }
  });

  it("500: o tipo do erro e onde foi, sem a mensagem", async () => {
    const h = await start();
    try {
      const { header } = await post(h, { message: QUESTION, strategy: "throws" });
      assertSameStory(h, await recorded(h, header));
      const [failure] = eventsOf(h, "internal.error");
      assert.deepEqual([failure!.requestId, failure!.level, failure!.failure], [header, "error", "Error"]);
      const at = failure!.at as string[];
      assert.ok(at.length > 0 && at.length <= 5);
      assert.match(at[0]!, /server\.test\.ts:\d+/);
      assert.doesNotMatch(h.stderr.join("\n"), /hunter2/);
    } finally {
      await h.close();
    }
  });

  it("pedido recusado: começo e fim, com o código e sem registro; a consulta não gera linhas", async () => {
    const h = await start();
    try {
      const refused = [
        await post(h, { message: " " }),
        await post(h, undefined, { raw: "{oops" }),
        await post(h, { message: "oi", conversationId: "texto-do-cliente" }),
        await post(h, { message: "x".repeat(200_000) }),
        await post(h, { message: "oi", strategy: "texto-do-cliente" }),
      ];
      for (const { header, status, body } of refused) {
        const [first, end, ...rest] = linesOf(h, header);
        assert.deepEqual([first!.event, end!.event, rest.length], ["request.start", "request.end", 0]);
        const { code } = ErrorBody.parse(body).error;
        assert.deepEqual([end!.status, end!.outcome, end!.code, end!.recorded, end!.level], [status, "rejected", code, false, "info"]);
      }
      assert.doesNotMatch(h.stderr.join("\n"), /texto-do-cliente/);

      const before = h.stderr.length;
      await getRequest(h, REQUEST_ID);
      await post(h, {}, { path: "/nada" });
      assert.equal(h.stderr.length, before);
    } finally {
      await h.close();
    }
  });

  it("pedidos simultâneos e o aprendizado de cada um: toda linha com o id certo", async () => {
    const h = await start({
      learning: [echo],
      extra: { slow: async (input) => (await sleep(input.length % 5), result()) },
    });
    try {
      const people = ["ana", "bia", "caio", "davi"];
      const bodies = await Promise.all(people.map((userId, i) => chat(h, { message: `Sou ${userId}${"!".repeat(i)}`, userId, strategy: "slow" })));
      await h.learner.drain();
      for (const body of bodies) assertSameStory(h, await recorded(h, body.requestId));
      const saves = eventsOf(h, "learning.saved");
      assert.deepEqual(new Set(saves.map((e) => e.requestId)), new Set(bodies.map((b) => b.requestId)));
      assert.ok(saves.every((e) => /^MEM-\d+$/.test(String(e.memoryId)) && e.replaced === false));
    } finally {
      await h.close();
    }
  });

  it("falha do roteador, do resumo e do recall levam o id do pedido", async () => {
    const stderr: string[] = [];
    const router = createRouter({ model: new ScriptedModel([new Error("fora")], { repeatLast: true }), routes: ROUTES, log: logTo([], stderr) });
    const h = await start({ stderr, router, summaries: [new Error("fora")] });
    try {
      let conversationId: string | undefined;
      for (let i = 0; i < 8; i++) conversationId = (await chat(h, { message: `p${i}`, strategy: "react", ...(conversationId ? { conversationId } : {}) })).conversationId;
      await h.memories.remember("ana", "Prefiro respostas curtas"); // sem fatos, o recall nem calcula
      h.embed.error = new Error("sem rede");
      const { requestId } = await chat(h, { message: "p9", conversationId, userId: "ana" });
      for (const event of ["router.failed", "summary.failed", "recall.failed"] as const) {
        assert.deepEqual(eventsOf(h, event).map((e) => [e.requestId, e.failure, e.level]), [[requestId, "Error", "warn"]], event);
      }
    } finally {
      await h.close();
    }
  });

  it("nenhum texto sai: mensagem, resposta, argumentos, resultado, fato, erro ou userId (SC-004)", async () => {
    const MARK = "MARCA-7319";
    const leaky = tool(async () => JSON.stringify({ nota: MARK }), { name: "list_alerts", description: "Lista.", schema: z.object({ q: z.string() }) });
    const model = new ScriptedModel(
      [callTool("list_alerts", { q: MARK }), callTool(`ferramenta ${MARK}`, {}), say(`resposta ${MARK}`), new Error(`provedor ${MARK}`)],
      { repeatLast: true },
    );
    const h = await start({ routes: ROUTES, model, tools: [leaky], learning: [learned(`Meu código é ${MARK}`)], extra: {} });
    const broken = await start({ extra: { boom: async () => Promise.reject(new Error(`defeito ${MARK}\n    at ${MARK} (x.ts:1:1)`)) } });
    try {
      const ok = await chat(h, { message: `alertas ${MARK}`, userId: `pessoa-${MARK}`, strategy: "react" });
      const partial = await chat(h, { message: `alertas ${MARK}`, userId: `pessoa-${MARK}`, strategy: "react" });
      assert.equal(partial.stoppedBy, "error");
      await post(broken, { message: `alertas ${MARK}`, strategy: "boom" });
      await h.learner.drain();
      assert.match(JSON.stringify(await recorded(h, ok.requestId)), new RegExp(MARK)); // no registro, sim
      assert.ok(eventsOf(h, "learning.saved").length > 0);
      assert.ok(eventsOf(h, "trace").some((e) => e.tool === "desconhecida"));
      for (const line of [...h.stderr, ...broken.stderr]) {
        assert.doesNotMatch(line, new RegExp(MARK));
        assert.doesNotMatch(line, /\n/);
      }
    } finally {
      await h.close();
      await broken.close();
    }
  });
});

describe("o registro nunca atrapalha o plantonista (015, US4)", () => {
  const failures: Array<[string, (store: RequestStore) => RequestStore, string]> = [
    ["store que rejeita", (store) => ({ ...passthrough(store), load: (id) => store.load(id), listSince: (from) => store.listSince(from), save: async () => Promise.reject(new TypeError("disco cheio: senha=hunter2")) }), "TypeError"],
    ["store que lança na hora", (store) => ({ ...passthrough(store), load: (id) => store.load(id), listSince: (from) => store.listSince(from), save: () => { throw new RangeError("x"); } }), "RangeError"],
    ["base fechada", (store) => ((store as SqliteRequestStore).close(), { ...passthrough(store), load: async () => Promise.reject(new RequestNotFoundError()), listSince: async () => [], save: (r) => store.save(r) }), "Error"],
  ];
  for (const [label, wrapRequests, failure] of failures) {
    it(`${label}: 200, 504 e 500 com o status e o corpo de sempre, e a falha no log`, async () => {
      const options = { timeoutMs: 60, extra: { hangs: hanging().behaviour }, learning: [echo] };
      const h = await start({ ...options, wrapRequests });
      const fine = await start(options);
      try {
        for (const strategy of ["react", "hangs", "throws"]) {
          const request = { message: "Sou do time de pagamentos", strategy, userId: "ana" };
          const [got, expected] = [await post(h, request), await post(fine, request)];
          const { requestId: _a, conversationId: _b, ...body } = got.body as Record<string, unknown>;
          const { requestId: _c, conversationId: _d, ...same } = expected.body as Record<string, unknown>;
          assert.deepEqual([got.status, body], [expected.status, same]);
          const [lost] = eventsOf(h, "request.save_failed").filter((e) => e.requestId === got.header);
          assert.deepEqual([lost!.failure, lost!.level], [failure, "error"]);
          const [end] = eventsOf(h, "request.end").filter((e) => e.requestId === got.header);
          assert.deepEqual([end!.recorded, end!.status], [false, expected.status]);
          assert.equal((await getRequest(h, String(got.header))).status, 404);
        }
        await h.learner.drain();
        assert.equal(h.memories._all("ana").length, 1); // o aprendizado do 200 seguiu
        assert.doesNotMatch(h.stderr.join("\n"), /hunter2/);
      } finally {
        await h.close();
        await fine.close();
      }
    });
  }

  it("503 com a gravação falhando: o mesmo 503", async () => {
    const { h } = await resilient(() => 503, {}, { wrapRequests: (store) => ({ ...passthrough(store), load: (id) => store.load(id), listSince: (from) => store.listSince(from), save: async () => Promise.reject(new Error("x")) }) });
    try {
      const reply = await post(h, { message: QUESTION });
      assert.equal(reply.status, 503);
      assert.equal(errorOf(reply).code, "MODEL_UNAVAILABLE");
      assert.equal(eventsOf(h, "request.save_failed").length, 1);
    } finally {
      await h.close();
    }
  });

  it("falha na consulta: 500 genérico, com internal.error fora de qualquer pedido", async () => {
    const h = await start({ wrapRequests: (store) => ({ ...passthrough(store), save: (r) => store.save(r), load: async () => Promise.reject(new Error("senha=hunter2")), listSince: async () => Promise.reject(new Error("senha=hunter2")) }) });
    try {
      const reply = await getRequest(h, REQUEST_ID);
      assert.deepEqual([reply.status, (reply.body as ErrorBody).error.code], [500, "INTERNAL"]);
      const [entry] = entries(h);
      assert.deepEqual([entry!.event, entry!.requestId], ["internal.error", undefined]);
      assert.doesNotMatch(JSON.stringify([reply.body, entry]), /hunter2/);
      assert.deepEqual(await getStats(h), { status: 500, header: null, body: reply.body });
    } finally {
      await h.close();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Feature 016: estatísticas (specs/016-request-stats/contracts/http.md)
// ---------------------------------------------------------------------------------------------

async function getStats(h: Harness, query = ""): Promise<Omit<Reply, "ms">> {
  const response = await fetch(`${h.base}/stats${query}`);
  return { status: response.status, header: response.headers.get("x-request-id"), body: await response.json() };
}

describe("GET /stats (016)", () => {
  it("resume os pedidos feitos, sem contar os recusados, sem chamar o modelo, gravar nem devolver textos", async () => {
    const h = await start({ sessions: createModelSessions({ primary: "p/a:free" }) });
    try {
      await chat(h, { message: QUESTION, userId: "pessoa-42" });
      await chat(h, { message: QUESTION, strategy: "plan-and-execute" });
      await post(h, { message: QUESTION, strategy: "throws" });
      await post(h, { message: " " });
      const before = [h.calls.length, h.model.callCount, requestCount(h), h.stderr.length];
      const { status, header, body } = await getStats(h, "?since=24h");
      assert.deepEqual([status, header], [200, null]);
      const stats = StatsResponse.parse(body);
      assert.deepEqual(stats, body);
      assert.deepEqual([stats.since, stats.total, stats.errors, stats.costUsd, stats.unknown.costUsd], ["24h", 3, 1, 0, 1]);
      assert.deepEqual(stats.byRoute.map((g) => [g.route, g.errors]), [["plan-and-execute", 0], ["react", 0], ["throws", 1]]);
      assert.deepEqual(stats.byModel.map((g) => [g.model, g.total]), [["p/a:free", 2], [null, 1]]);
      // 021: o canal aparece sempre, e sem A2A não há cliente.
      assert.deepEqual(stats.byChannel.map((g) => [g.channel, g.total, g.errors]), [["chat", 3, 1], ["a2a", 0, 0]]);
      assert.deepEqual(stats.byClient, []);
      assert.ok(stats.durationMs.p50! <= stats.durationMs.p95!);
      assert.doesNotMatch(JSON.stringify(body), /pessoa-42|alertas/);
      assert.deepEqual([h.calls.length, h.model.callCount, requestCount(h), h.stderr.length], before);
    } finally {
      await h.close();
    }
  });

  it("a janela: só os pedidos a partir de since; sem since, 24h", async () => {
    const h = await start();
    try {
      const { requestId } = await chat(h, { message: QUESTION });
      const saved = await h.requests.load(requestId);
      const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
      await h.requests.save({ ...saved, id: crypto.randomUUID(), startedAt: ago(2) });
      await h.requests.save({ ...saved, id: crypto.randomUUID(), startedAt: ago(30) });
      const total = async (query: string) => StatsResponse.parse((await getStats(h, query)).body).total;
      assert.deepEqual([await total("?since=90m"), await total("?since=3h"), await total(""), await total("?since=2d")], [1, 2, 2, 3]);
      const { since, from } = StatsResponse.parse((await getStats(h)).body);
      assert.equal(since, "24h");
      assert.ok(Math.abs(Date.parse(from) - Date.parse(ago(24))) < 5000);
    } finally {
      await h.close();
    }
  });

  it("since inválido, repetido ou parâmetro desconhecido: 400 INVALID_QUERY, dizendo qual", async () => {
    const h = await start();
    try {
      for (const value of ["", "24", "h", "0h", "-1h", "1.5h", "24H", "1w", "100000d", "24h%20"]) {
        const { status, body } = await getStats(h, `?since=${value}`);
        const { error } = ErrorBody.parse(body);
        assert.equal(status, 400, value);
        assert.ok(error.code === "INVALID_QUERY");
        assert.deepEqual(error.issues.map((i) => i.path), ["since"]);
        assert.match(error.issues[0]!.message, /24h/);
      }
      for (const [query, path] of [["?since=1h&since=2h", "since"], ["?sinse=1h", "sinse"]] as const) {
        const { error } = ErrorBody.parse((await getStats(h, query)).body);
        assert.ok(error.code === "INVALID_QUERY");
        assert.deepEqual(error.issues.map((i) => i.path), [path]);
      }
    } finally {
      await h.close();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Origens permitidas (017, US5; contracts/cors.md)
// ---------------------------------------------------------------------------------------------

interface RawReply {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}
/** Pelo `node:http`: o `fetch` não deixa escolher o `Host`. */
function raw(
  h: Pick<Harness, "base">,
  path: string,
  { method = "GET", headers = {}, body }: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<RawReply> {
  return new Promise((resolve, reject) => {
    const req = request(`${h.base}${path}`, { method, headers }, (res) => {
      let text = "";
      res.setEncoding("utf8").on("data", (chunk: string) => void (text += chunk));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: text }));
    });
    req.on("error", reject);
    req.end(body);
  });
}
const from = (origin: string, body?: unknown) => ({
  method: "POST",
  headers: { origin, "content-type": "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
const cors = ({ headers }: RawReply) => Object.keys(headers).filter((name) => name.startsWith("access-control-"));

describe("origens permitidas (017, US5)", () => {
  const assertReadable = (reply: RawReply, what: string) => {
    assert.equal(reply.headers["access-control-allow-origin"], ORIGIN, what);
    assert.equal(reply.headers["access-control-expose-headers"], "X-Request-Id", what);
    assert.equal(reply.headers["access-control-allow-credentials"], undefined, what);
    assert.equal(reply.headers.connection, "close", `${what}: o navegador reenviaria um POST numa conexão reaproveitada`);
  };

  it("origem liberada: lê toda resposta, inclusive as de erro, em toda rota", async () => {
    const h = await start();
    try {
      const cases: Array<[number, unknown]> = [
        [200, { message: QUESTION }],
        [400, {}],
        [400, "{quebrado"],
        [404, { message: QUESTION, conversationId: "nao-existe" }],
        [413, { message: "x".repeat(200_000) }],
        [422, { message: QUESTION, strategy: "inexistente" }],
        [500, { message: QUESTION, strategy: "throws" }],
      ];
      for (const [status, body] of cases) {
        const reply = await raw(h, "/chat", from(ORIGIN, body));
        assert.equal(reply.status, status, reply.body);
        assertReadable(reply, `/chat ${status}`);
      }
      for (const [path, status] of [["/stats", 200], ["/stats?since=x", 400], [`/requests/${REQUEST_ID}`, 404], ["/nada", 404]] as const) {
        const reply = await raw(h, path, { headers: { origin: ORIGIN } });
        assert.equal(reply.status, status);
        assertReadable(reply, path);
      }
    } finally {
      await h.close();
    }
  });

  it("503 e 504 também", async () => {
    const { h } = await resilient(() => 503);
    try {
      const reply = await raw(h, "/chat", from(ORIGIN, { message: QUESTION }));
      assert.equal(reply.status, 503);
      assertReadable(reply, "503");
    } finally {
      await h.close();
    }
    const slow = await start({ timeoutMs: 20, extra: { slow: async (_i, o) => (await once(o!.signal!, "abort"), result()) } });
    try {
      const reply = await raw(slow, "/chat", from(ORIGIN, { message: QUESTION, strategy: "slow" }));
      assert.equal(reply.status, 504);
      assertReadable(reply, "504");
    } finally {
      await slow.close();
    }
  });

  it("outra origem: 403 sem executar, sem registro e sem cabeçalhos, inclusive com o domínio apontado para esta máquina", async () => {
    const h = await start();
    try {
      const others: Array<Record<string, string>> = [
        { origin: "https://outro.example" },
        { origin: "null" },
        { origin: "http://mau.example:3000", host: "mau.example:3000" },
      ];
      for (const headers of others) {
        const reply = await raw(h, "/chat", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ message: QUESTION }),
        });
        assert.equal(reply.status, 403);
        assert.deepEqual(cors(reply), []);
        const body = ErrorBody.parse(JSON.parse(reply.body));
        assert.equal(body.error.code, "ORIGIN_NOT_ALLOWED");
        assert.equal(body.requestId, reply.headers["x-request-id"]);
      }
      const stats = await raw(h, "/stats", { headers: { origin: "https://outro.example" } });
      assert.equal(stats.status, 403);
      assert.equal(ErrorBody.parse(JSON.parse(stats.body)).requestId, undefined);
      assert.equal(h.calls.length, 0);
      assert.equal((await h.requests.listSince("2000-01-01T00:00:00.000Z")).length, 0);
      const ends = eventsOf(h, "request.end");
      assert.deepEqual(ends.map(({ status, outcome, code }) => [status, outcome, code]), Array(3).fill([403, "rejected", "ORIGIN_NOT_ALLOWED"]));
      assert.ok(!h.stderr.join("\n").includes("example"), "a origem não vai para o log");
    } finally {
      await h.close();
    }
  });

  it("a recusa vem antes da leitura do corpo", async () => {
    const h = await start();
    try {
      assert.equal((await raw(h, "/chat", from("https://outro.example", "{quebrado"))).status, 403);
    } finally {
      await h.close();
    }
  });

  it("verificação prévia: 204 sem linha de log nem registro; os cabeçalhos, só para a origem liberada", async () => {
    const h = await start();
    try {
      const ask = (origin: string, path: string) =>
        raw(h, path, { method: "OPTIONS", headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "content-type" } });
      for (const path of ["/chat", "/approvals/qualquer"]) {
        const reply = await ask(ORIGIN, path);
        assert.equal(reply.status, 204);
        assert.equal(reply.headers["access-control-allow-origin"], ORIGIN);
        assert.equal(reply.headers["access-control-allow-methods"], "GET, POST");
        assert.equal(reply.headers["access-control-allow-headers"], "Content-Type");
        assert.equal(reply.headers["access-control-max-age"], "600");
      }
      const other = await ask("https://outro.example", "/chat");
      assert.deepEqual([other.status, cors(other)], [204, []]);
      assert.deepEqual(h.stderr, []);
      assert.equal((await h.requests.listSince("2000-01-01T00:00:00.000Z")).length, 0);
    } finally {
      await h.close();
    }
  });

  it("sem Origin: nada muda além do Vary", async () => {
    const h = await start();
    try {
      const reply = await raw(h, "/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: QUESTION }) });
      assert.equal(reply.status, 200);
      ChatResponse.parse(JSON.parse(reply.body));
      assert.deepEqual([cors(reply), reply.headers.vary], [[], "Origin"]);
      assert.equal((await raw(h, "/stats")).status, 200);
    } finally {
      await h.close();
    }
  });

  it("createApp sem origins é recusado", () => {
    assert.throws(() => createApp({} as never), /origins/);
  });
});

describe("POST /chat: modo equipe (020, US1)", () => {
  const MESSAGE = "o checkout está instável: veja o que está acontecendo e abra o que for preciso";

  it("strategy team: o incidente no store, as passagens com node team, o registro e o log só com metadados", async () => {
    const store = createMemoryStore();
    const routerModel = new ScriptedModel([]);
    const model = new ScriptedModel([...HAPPY]);
    const h = await start({ routes: ROUTES, router: createRouter({ model: routerModel, routes: ROUTES }), model, tools: createTools(store) });
    try {
      const body = await chat(h, { message: MESSAGE, strategy: "team" });
      assert.equal(body.strategy, "team");
      assert.equal(body.stoppedBy, "answer");
      assert.equal(body.answer, "Abri o **INC-001** para o checkout-api.");
      assert.deepEqual((await store.listIncidents("all")).map((i) => [i.id, i.service]), [["INC-001", OPEN_CHECKOUT.service]]);
      assert.equal(routerModel.callCount, 0);
      assert.equal(body.metrics.llmCalls, HAPPY.length);
      assert.deepEqual(body.trace[0], { node: "roteador", type: "route", route: "team", reason: CLIENT_REASON, source: "client" });
      const handoffs = body.trace.filter((e) => e.type === "handoff");
      assert.deepEqual(handoffs.map((e) => [e.node, e.turn, e.to]), [
        ["team", 1, "analista"],
        ["team", 2, "planejador"],
        ["team", 3, "executor"],
        ["team", 4, "fim"],
      ]);
      assert.ok(body.trace.slice(1, -1).every((e) => e.node === "team"));
      assert.deepEqual([body.trace.at(-1)!.node, body.trace.at(-1)!.type], ["resposta", "answer"]);
      const opened = body.trace.find((e) => e.type === "observation" && e.tool === "open_incident");
      assert.ok(opened?.type === "observation");
      assert.equal((opened.result as { incident: { id: string } }).incident.id, "INC-001");

      const saved = await recorded(h, body.requestId);
      assert.deepEqual(flow(saved.trace), flow(body.trace));
      assert.equal(saved.strategy, "team");

      const logged = entries(h).filter((e) => e.event === "trace" && e.type === "handoff");
      assert.deepEqual(logged.map((e) => [e.turn, e.to, e.failure ?? null, typeof e.chars]), [
        [1, "analista", null, "number"],
        [2, "planejador", null, "number"],
        [3, "executor", null, "number"],
        [4, "fim", null, "number"],
      ]);
      assert.doesNotMatch(h.stderr.join("\n"), /levante os alertas firing|relate o incidente aberto/);
    } finally {
      await h.close();
    }
  });

  it("sem modelo no meio da equipe: o 503 de sempre, com a ferramenta que o analista executou, e nada gravado", async () => {
    const names = (body: SentBody) => ((body.tools ?? []) as Array<{ function: { name: string } }>).map((t) => t.function.name);
    const { h } = await resilient((_model, body) => {
      const [only, ...rest] = names(body);
      if (only === "handoff" && rest.length === 0) return { message: toolCallMessage("handoff", { next: "analista", brief: "veja os alertas" }) };
      return afterTool(body) ? 503 : undefined;
    });
    try {
      const reply = await post(h, { message: MESSAGE, strategy: "team" });
      assert.equal(reply.status, 503, JSON.stringify(reply.body));
      const error = errorOf(reply);
      assert.ok(error.code === "MODEL_UNAVAILABLE");
      assert.deepEqual(error.toolsExecuted, ["list_alerts"]);
      assert.deepEqual(stored(h), []);
    } finally {
      await h.close();
    }
  });
});

describe("POST /chat: o roteador manda para a equipe (020, US3)", () => {
  it("sem strategy, o roteador escolhe team: route do roteador, eventos da equipe e uma chamada a mais", async () => {
    const h = await routed([
      choose("team", "pede para investigar e agir"),
      handoff("analista", "veja os alertas"),
      callTool("list_alerts", {}),
      say("ALT-001 firing."),
      handoff("fim", "relate os alertas"),
      say("Há o ALT-001 disparando."),
    ]);
    try {
      const body = await chat(h, { message: "veja o que há com o checkout e abra o que for preciso" });
      assert.equal(body.strategy, "team");
      assert.deepEqual(body.trace[0], { node: "roteador", type: "route", route: "team", reason: "pede para investigar e agir", source: "router" });
      assert.deepEqual(flow(body.trace).slice(1), [
        "team:handoff", "team:action", "team:observation", "team:thought", "team:handoff", "resposta:answer",
      ]);
      assert.equal(body.metrics.llmCalls, 6); // 1 do roteador + 5 da equipe
      assert.equal(h.model.callCount, 6);
    } finally {
      await h.close();
    }
  });
});

describe("POST /chat: a equipe nunca roda sem fim (020, US4)", () => {
  async function team(model: ScriptedModel) {
    const h = await start({ routes: ROUTES, router: createRouter({ model: new ScriptedModel([]), routes: ROUTES }), model, tools: createTools(createMemoryStore()) });
    return h;
  }

  it("teto: 200 parcial com iteration-limit e 8 passagens", async () => {
    const h = await team(new ScriptedModel([handoff("executor", "tente")], { repeatLast: true }));
    try {
      const body = await chat(h, { message: "abra o do checkout", strategy: "team" });
      assert.equal(body.stoppedBy, "iteration-limit");
      assert.match(body.answer, /^Resposta parcial: limite de 8 passagens atingido\./);
      assert.equal(body.trace.filter((e) => e.type === "handoff").length, 8);
      assert.equal(body.metrics.llmCalls, 8);
    } finally {
      await h.close();
    }
  });

  it("falha do supervisor: 200 parcial com error, e o log traz o tipo, sem texto do modelo", async () => {
    const h = await team(new ScriptedModel([new Error("resposta estranha do modelo: dados do plantão")]));
    try {
      const body = await chat(h, { message: "abra o do checkout", strategy: "team" });
      assert.equal(body.stoppedBy, "error");
      assert.match(body.answer, /^Resposta parcial: a equipe falhou \(Error\)\./);
      const failed = body.trace.find((e) => e.type === "handoff");
      assert.deepEqual(failed, { node: "team", type: "handoff", turn: 1, to: "fim", brief: "", failure: "Error" });
      const logged = entries(h).find((e) => e.event === "trace" && e.type === "handoff")!;
      assert.deepEqual([logged.turn, logged.to, logged.failure, logged.chars], [1, "fim", "Error", 0]);
      assert.doesNotMatch(h.stderr.join("\n"), /dados do plantão/);
    } finally {
      await h.close();
    }
  });
});
