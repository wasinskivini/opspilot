// Camada HTTP (Controller): POST /chat sobre o grafo de produção (003, 007 a 014, contracts/http-chat.md) e GET /requests/:id
// (015, contracts/http.md) e GET /stats (016, contracts/http.md). Sem regra de negócio: valida o pedido, confere a estratégia pedida, executa, registra e traduz erros.
// Não abre store nem cria ferramentas: recebe `deps`, `conversations`, `requests`, `memories`, `learner`, `summarizer`, `router`,
// `routes`, `sessions`, `budget`, `origins` e `log` prontos (constituição II).
import express, { type ErrorRequestHandler, type Express, type Response } from "express";
import type { Server } from "node:http";
import { z } from "zod";
import { runChat, type ChatProgress } from "../agents/conversation.ts";
import { CHAT_TIMEOUT_MS, runWithDeadline } from "../agents/deadline.ts";
import { failureType } from "../agents/failure.ts";
import type { Learner } from "../agents/learning.ts";
import { createMemoryTools } from "../agents/memory-tools.ts";
import type { ModelSessions } from "../agents/model-resilience.ts";
import type { StrategyDeps } from "../agents/strategy.ts";
import type { Summarizer } from "../agents/summary.ts";
import { ContextBudget } from "../context/context-builder.ts";
import { requireRoute, ROUTES, type RouteCatalog } from "../graph/routes.ts";
import type { Router } from "../graph/trace.ts";
import type { MemoryStore } from "../memory/memory-store.ts";
import type { ConversationStore } from "../store/conversation-store.ts";
import { codePositions, traceMetadata, type Log } from "../obs/events.ts";
import { withRequestId } from "../obs/request-context.ts";
import { requestStats, windowStart } from "../stats/request-stats.ts";
import type { RequestRecord, RequestStore } from "../store/request-store.ts";
import type { A2aConfig } from "../config/env.ts";
import { a2aRoutes } from "./a2a/routes.ts";
import { corsHeaders, refuseOtherOrigins } from "./cors.ts";
import { newExchange, SETTLE_MS, settled, type Exchange, type Run } from "./exchange.ts";
import { ClientClosedError, InvalidBodyError, InvalidQueryError, RouteNotFoundError, toHttpError, toIssues } from "./errors.ts";
import { completedRecord, failedRecord, toRequestResponse, type ReceivedRequest } from "./request-record.ts";
import { BODY_LIMIT_KB, ChatRequest, ChatResponse, StatsQuery, StatsResponse } from "./schemas.ts";

export { SETTLE_MS };

const ChatAppOptions = z.object({
  routes: z
    .custom<RouteCatalog>(
      (c) =>
        typeof c === "object" &&
        c !== null &&
        Object.keys(c).length > 0 &&
        Object.values(c).every(
          (r) => typeof r === "object" && r !== null && typeof r.create === "function" && typeof r.when === "string",
        ),
      { error: "routes deve mapear nome → { create, when }" },
    )
    .default(ROUTES),
  router: z.custom<Router>((r) => typeof r === "object" && r !== null && "route" in r, {
    error: "router deve ter route",
  }),
  /** As da fábrica que criou `deps.model`: com outras, o grafo não veria a troca nem a falta de modelo (014). */
  sessions: z.custom<ModelSessions>((s) => typeof s === "object" && s !== null && "run" in s, {
    error: "sessions deve ter run",
  }),
  deps: z.custom<StrategyDeps>(
    (d) => typeof d === "object" && d !== null && "model" in d && "tools" in d && Array.isArray(d.tools),
    { error: "deps deve ter model e tools" },
  ),
  conversations: z.custom<ConversationStore>(
    (c) =>
      typeof c === "object" && c !== null && "create" in c && "append" in c && "load" in c && "saveSummary" in c,
    { error: "conversations deve ter create, append, load e saveSummary" },
  ),
  /** Obrigatório: sem ele, nenhum pedido poderia ser reaberto, e ninguém notaria (015). */
  requests: z.custom<RequestStore>((r) => typeof r === "object" && r !== null && "save" in r && "load" in r && "listSince" in r, {
    error: "requests deve ter save, load e listSince",
  }),
  memories: z.custom<MemoryStore>(
    (m) => typeof m === "object" && m !== null && "remember" in m && "recall" in m && "forget" in m,
    { error: "memories deve ter remember, recall e forget" },
  ),
  learner: z.custom<Learner>(
    (l) => typeof l === "object" && l !== null && "learn" in l && "drain" in l,
    { error: "learner deve ter learn e drain" },
  ),
  summarizer: z.custom<Summarizer>((s) => typeof s === "object" && s !== null && "refresh" in s, {
    error: "summarizer deve ter refresh",
  }),
  /** O mesmo dos módulos. Obrigatório: o servidor não tem outra forma de contar o que aconteceu (015). */
  log: z.custom<Log>((l) => typeof l === "function", { error: "log deve ser uma função" }),
  /** Obrigatório: sem ele, o servidor rodaria com tetos que ninguém escolheu. */
  budget: ContextBudget,
  /** De onde um navegador pode chamar a API (017). Obrigatório, pelo mesmo motivo. */
  origins: z.array(z.string().min(1), { error: "origins deve ser a lista de origens permitidas" }),
  timeoutMs: z.number().int().min(1).default(CHAT_TIMEOUT_MS),
  /** O A2A (021). Ausente, ou sem clientes: as rotas dele não existem, e o app é o de antes. */
  a2a: z
    .object({
      config: z.custom<A2aConfig>((c) => typeof c === "object" && c !== null && "clients" in c, {
        error: "a2a.config deve vir de loadA2aEnv",
      }),
      /** A versão do ops-pilot, publicada no cartão. */
      version: z.string().min(1),
      /** O relógio da admissão; só os testes o trocam. */
      now: z.custom<() => number>((f) => typeof f === "function").optional(),
    })
    .optional(),
});
export type ChatAppOptions = z.input<typeof ChatAppOptions>;

/** `undefined` nas rotas que não são o /chat. */
const exchangeOf = (res: Response): Exchange | undefined => (res.locals as { exchange?: Exchange }).exchange;

/** @throws ZodError se as opções forem inválidas (ex.: timeoutMs 0). */
export function createApp(options: ChatAppOptions): Express {
  const { routes, router, sessions, deps, conversations, requests, memories, learner, summarizer, budget, origins, log, timeoutMs, a2a } =
    ChatAppOptions.parse(options);

  const app = express();
  app.disable("x-powered-by");
  /** Grava o registro e conta no log como o pedido terminou, logo antes da resposta. Nunca lança: o registro não pode custá-la. */
  async function conclude(exchange: Exchange, build: () => RequestRecord | null, refused: { status: number; code: string | null }) {
    let record: RequestRecord | null = null;
    let recorded = false;
    try {
      record = build();
      if (record !== null) {
        await requests.save(record);
        recorded = true;
      }
    } catch (error) {
      log({ event: "request.save_failed", failure: failureType(error) });
    }
    if (record === null) {
      const outcome = refused.status >= 500 ? "failed" : "rejected";
      return log({ event: "request.end", ...refused, outcome, durationMs: exchange.elapsed(), recorded });
    }
    const { status, outcome, errorCode, durationMs, conversationId, route, stoppedBy, metrics, events, client } = record;
    // A mesma lista que foi gravada: o log e o registro contam a mesma história (SC-005).
    events.forEach((event, seq) => log(traceMetadata(event, seq)));
    log({
      event: "request.end",
      status,
      outcome,
      code: errorCode,
      durationMs,
      conversationId,
      strategy: route,
      stoppedBy,
      llmCalls: metrics?.llmCalls,
      promptTokens: metrics?.promptTokens,
      modelUsed: metrics?.modelUsed,
      recorded,
      client: client ?? undefined,
    });
  }

  /**
   * Executa um pedido no grafo, com prazo e desconexão, e o registra antes de devolver a resposta. Comum ao /chat e ao A2A (021).
   * @throws o que o grafo lançar, ou ClientClosedError; quem chama registra a falha com `recordFailure`
   */
  async function execute(res: Response, exchange: Exchange, run: Run): Promise<ChatResponse> {
    const { message, conversationId, userId, reflect, override, tools, origin, preface } = run;
    // Prazo e desconexão abortam o mesmo sinal: a execução para (FR-011, research.md R5, R7).
    // O `close` do `res` dispara também depois de uma resposta normal; só conta sem `writableEnded`.
    const client = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) client.abort(new ClientClosedError());
    });
    const { id, startedAt } = exchange;
    const received: ReceivedRequest = { id, startedAt, message, userId, origin };
    const progress: ChatProgress = {};
    const result = await runWithDeadline(
      (signal) => {
        const done = runChat(
          { message, conversationId, userId, preface },
          {
            conversations,
            memories,
            summarizer,
            budget,
            routes,
            router,
            sessions,
            deps: { ...deps, tools },
            reflect,
            override,
            signal,
            log,
            onProgress: (step) => void Object.assign(progress, step),
          },
        );
        exchange.execution = { received, progress, done };
        return done;
      },
      { timeoutMs, signal: client.signal },
    );

    if (res.destroyed) throw new ClientClosedError(); // o cliente saiu entre o fim da execução e a resposta
    const body = ChatResponse.parse({ requestId: id, ...result });
    // Antes da resposta: quem a recebe já pode consultar o pedido.
    await conclude(exchange, () => completedRecord(received, exchange.elapsed(), body), { status: 200, code: null });
    return body;
  }

  /** Registra um pedido que não teve resposta 200. Recusado antes de executar, só conta no log. */
  async function recordFailure(exchange: Exchange, error: unknown, refused: { status: number; code: string | null }) {
    const { execution } = exchange;
    // No prazo e na desconexão, o grafo ainda está devolvendo o que fez. O que chegar depois deste limite é ignorado.
    if (execution) await settled(execution.done, SETTLE_MS);
    const build = () => (execution ? failedRecord(execution.received, exchange.elapsed(), error, execution.progress) : null);
    await conclude(exchange, build, refused);
  }

  // Antes do `request.start`: a verificação prévia do navegador não é um pedido (017, FR-022).
  app.use(corsHeaders(origins));
  // Antes de ler o corpo: o 400 de JSON malformado e o 413 também levam o id (015, research R5). O do cliente é ignorado.
  app.all("/chat", (_req, res, next) => {
    const exchange = newExchange();
    res.locals.exchange = exchange;
    res.set("X-Request-Id", exchange.id);
    withRequestId(exchange.id, () => {
      log({ event: "request.start" });
      next();
    });
  });
  // Depois do id, para a recusa do /chat aparecer no log, e antes de ler o corpo.
  app.use(refuseOtherOrigins(origins));
  // O A2A lê o próprio corpo, depois da autenticação, e responde os próprios erros em JSON-RPC (021).
  if (a2a !== undefined && a2a.config.clients.length > 0) {
    app.use(
      a2aRoutes({
        config: a2a.config,
        version: a2a.version,
        now: a2a.now,
        tools: deps.tools,
        requests,
        log,
        execute,
        recordFailure,
      }),
    );
  }
  app.use(express.json({ limit: `${BODY_LIMIT_KB}kb` }));

  // Sem try/catch: o Express 5 repassa rejeições ao middleware de erro (research.md R8).
  app.post("/chat", async (req, res) => {
    // Pedido e estratégia são validados antes de qualquer execução: 400 e 422 não custam nada.
    const parsed = ChatRequest.safeParse(req.body);
    if (!parsed.success) throw new InvalidBodyError(toIssues(parsed.error));
    const { message, strategy: name, reflect, conversationId, userId } = parsed.data;
    // Pedida, vale esta, sem o roteador (013). Fora das rotas: 422, antes de executar.
    const override = name === undefined ? undefined : requireRoute(routes, name);

    // As ferramentas de memória são deste pedido: o usuário fica preso nelas (008, research R9).
    const tools = userId === undefined ? deps.tools : [...deps.tools, ...createMemoryTools(memories, userId)];
    const body = await execute(res, exchangeOf(res)!, { message, conversationId, userId, reflect, override, tools });
    // Só depois de a resposta sair inteira: aprender nunca a atrasa, e um erro não ensina nada (009, R1).
    if (userId !== undefined) res.once("finish", () => learner.learn(userId, message));
    res.status(200).json(body);
  });

  app.get("/requests/:id", async (req, res) => {
    res.json(toRequestResponse(await requests.load(req.params.id)));
  });

  app.get("/stats", async (req, res) => {
    const parsed = StatsQuery.safeParse(req.query);
    if (!parsed.success) throw new InvalidQueryError(toIssues(parsed.error));
    const { since } = parsed.data;
    const from = windowStart(since, new Date());
    res.json(StatsResponse.parse({ since, from, ...requestStats(await requests.listSince(from)) }));
  });

  // O 404 padrão do Express é HTML; aqui ele segue o formato único de erro.
  app.use((req, _res, next) => next(new RouteNotFoundError(req.method, req.path)));

  /** Último middleware: todo erro (inclusive rejeições de handlers async) termina aqui. */
  const errorHandler: ErrorRequestHandler = async (error, _req, res, _next) => {
    const closed = error instanceof ClientClosedError; // ninguém para receber, e não é falha do servidor
    const { status, body } = toHttpError(error);
    // De um 500, o log leva só o tipo e as posições do código: a mensagem pode repetir a conversa (015, FR-019).
    if (status === 500 && !closed) log({ event: "internal.error", failure: failureType(error), at: codePositions(error) });

    const exchange = exchangeOf(res);
    if (exchange !== undefined) await recordFailure(exchange, error, { status, code: body.error.code });
    // Cliente já foi embora, ou a resposta já saiu: não há o que escrever.
    if (closed || res.headersSent || res.destroyed) return;
    res.status(status).json(exchange === undefined ? body : { requestId: exchange.id, ...body });
  };
  app.use(errorHandler);
  return app;
}


/** Sobe o app e resolve quando ele já está escutando. `port: 0` = porta efêmera (testes). */
export function listen(app: Express, { port, host }: { port: number; host: string }): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, host);
    server.once("listening", () => resolve(server));
    server.once("error", reject);
  });
}
