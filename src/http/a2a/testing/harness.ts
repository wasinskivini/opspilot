// O servidor com o A2A habilitado, para os testes (021): porta efêmera, stores em memória, estratégias falsas ou as reais com
// um modelo roteirizado, e um cliente A2A mínimo, escrito só com o que contracts/a2a.md diz.
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createLearner } from "../../../agents/learning.ts";
import { createModelSessions } from "../../../agents/model-resilience.ts";
import type { ReasoningStrategy, RunResult, StrategyDeps } from "../../../agents/strategy.ts";
import { createSummarizer } from "../../../agents/summary.ts";
import { createTools } from "../../../agents/tools.ts";
import { echoSummary } from "../../../agents/testing/echo-summary.ts";
import { ScriptedModel } from "../../../agents/testing/scripted-model.ts";
import type { A2aClient } from "../../../config/env.ts";
import { DEFAULT_CONTEXT_BUDGET } from "../../../context/context-builder.ts";
import { ModelUnavailableError } from "../../../domain/errors.ts";
import { ROUTES, type RouteCatalog } from "../../../graph/routes.ts";
import type { Router } from "../../../graph/trace.ts";
import { SqliteMemoryStore } from "../../../memory/memory-store.ts";
import { fakeEmbed } from "../../../memory/testing/fake-embed.ts";
import { createLogger } from "../../../obs/logger.ts";
import { createMemoryStore } from "../../../store/memory.ts";
import type { OpsStore } from "../../../store/ops-store.ts";
import { SqliteConversationStore } from "../../../store/sqlite-conversation-store.ts";
import { SqliteRequestStore } from "../../../store/sqlite-request-store.ts";
import { createApp, listen } from "../../server.ts";

export const ORIGIN = "http://localhost:5173";
export const KEY_READ = "leitura-0123456789abcdef0123456789abcdef";
export const KEY_WRITE = "escrita-0123456789abcdef0123456789abcdef";
export const CLIENTS: A2aClient[] = [
  { name: "deploy", permission: "read", key: KEY_READ },
  { name: "orquestrador", permission: "write", key: KEY_WRITE },
];
export const MODEL = "teste/modelo";

/** O que cada execução falsa recebeu. */
export interface Call {
  route: string;
  input: string;
  tools: string[];
}

/** Uma porta que a estratégia falsa espera, para segurar uma tarefa em andamento. */
export interface Gate {
  /** Libera a estratégia. */
  open(): void;
  /** Resolve quando a estratégia chega à porta. */
  readonly waiting: Promise<void>;
  readonly promise: Promise<void>;
  enter(): void;
}

export function gateOf(): Gate {
  let open!: () => void;
  let enter!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  const waiting = new Promise<void>((resolve) => (enter = resolve));
  return { open, promise, waiting, enter };
}

const answered = (answer: string): RunResult => ({
  answer,
  trace: [{ type: "answer", text: answer }],
  metrics: { llmCalls: 1, latencyMs: 1 },
  stoppedBy: "answer",
});

/**
 * Estratégias falsas, uma por nome de `ROUTES`, que respondem pelo texto da mensagem: `#503` lança a falta de modelo, `#lento`
 * espera o prazo, `#porta` espera `gate`. Senão, devolvem `resposta: <mensagem>`.
 */
function fakeRoutes(calls: Call[], gate: () => Gate | undefined): RouteCatalog {
  return Object.fromEntries(
    Object.keys(ROUTES).map((name) => [
      name,
      {
        when: `quando ${name}`,
        create: (deps: StrategyDeps): ReasoningStrategy => ({
          name,
          async run(input, options) {
            calls.push({ route: name, input, tools: deps.tools.map((t) => t.name) });
            if (input.includes("#503")) throw new ModelUnavailableError([MODEL], ["list_alerts"]);
            if (input.includes("#lento")) {
              await new Promise((_resolve, reject) => options?.signal?.addEventListener("abort", () => reject(options.signal?.reason)));
            }
            const current = gate();
            if (input.includes("#porta") && current) {
              current.enter();
              await current.promise;
            }
            return answered(`resposta: ${input.slice(-40)}`);
          },
        }),
      },
    ]),
  );
}

export const fixedRouter = (route: string): Router => ({
  route: async () => ({ route, reason: `sempre ${route}`, source: "router", llmCalls: 0, latencyMs: 0 }),
});

export interface A2aHarness {
  base: string;
  store: OpsStore;
  requests: SqliteRequestStore;
  conversations: SqliteConversationStore;
  model: ScriptedModel;
  calls: Call[];
  stderr: string[];
  /** A próxima tarefa com `#porta` espera esta porta. */
  setGate(gate: Gate | undefined): void;
  close(): Promise<void>;
}

export interface A2aHarnessOptions {
  /** As estratégias reais, com o roteiro em `model`. Padrão: as falsas. */
  real?: boolean;
  route?: string;
  model?: ScriptedModel;
  clients?: A2aClient[];
  tasksPerHour?: number;
  now?: () => number;
  timeoutMs?: number;
}

export async function startA2a({
  real = false,
  route = "react",
  model = new ScriptedModel([], { repeatLast: false }),
  clients = CLIENTS,
  tasksPerHour = 30,
  now,
  timeoutMs,
}: A2aHarnessOptions = {}): Promise<A2aHarness> {
  const store = createMemoryStore();
  const conversations = new SqliteConversationStore(":memory:");
  const requests = new SqliteRequestStore(":memory:");
  const memories = new SqliteMemoryStore(":memory:", { embed: fakeEmbed({}).embed });
  const calls: Call[] = [];
  const stderr: string[] = [];
  const log = createLogger({ write: (line) => void stderr.push(line) });
  let gate: Gate | undefined;
  const learner = createLearner({ model, memories, log });
  const summarizer = createSummarizer({ model: new ScriptedModel([echoSummary], { repeatLast: true }), conversations, log });
  const app = createApp({
    routes: real ? ROUTES : fakeRoutes(calls, () => gate),
    router: fixedRouter(route),
    sessions: createModelSessions({ primary: MODEL }),
    deps: { model, tools: createTools(store) },
    conversations,
    requests,
    memories,
    learner,
    summarizer,
    budget: DEFAULT_CONTEXT_BUDGET,
    origins: [ORIGIN],
    log,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    a2a: { config: { clients, tasksPerHour, url: "http://127.0.0.1:3000/a2a" }, version: "1.0.0", ...(now ? { now } : {}) },
  });
  const server: Server = await listen(app, { port: 0, host: "127.0.0.1" });
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    store,
    requests,
    conversations,
    model,
    calls,
    stderr,
    setGate: (next) => void (gate = next),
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

export interface RpcReply {
  status: number;
  headers: Headers;
  body: any;
}

export interface RpcOptions {
  key?: string | null;
  version?: string | null;
  id?: string | number | null;
  headers?: Record<string, string>;
  raw?: string;
  signal?: AbortSignal;
}

/** Um pedido JSON-RPC ao /a2a, como um cliente A2A o faria. */
export async function rpc(h: A2aHarness, method: string, params?: unknown, options: RpcOptions = {}): Promise<RpcReply> {
  const { key = KEY_READ, version = "1.0", id = 1, headers = {}, raw, signal } = options;
  const response = await fetch(`${h.base}/a2a`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(key === null ? {} : { authorization: `Bearer ${key}` }),
      ...(version === null ? {} : { "a2a-version": version }),
      ...headers,
    },
    body: raw ?? JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) }),
    ...(signal ? { signal } : {}),
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text === "" ? null : JSON.parse(text) };
}

let counter = 0;
/** Os parâmetros de um SendMessage com um texto. */
export const send = (text: string, over: Record<string, unknown> = {}) => ({
  message: { messageId: `m-${++counter}`, role: "ROLE_USER", parts: [{ text }], ...over },
});

/** As linhas do log em JSON. */
export const logLines = (h: A2aHarness): Array<Record<string, unknown>> => h.stderr.map((line) => JSON.parse(line));
