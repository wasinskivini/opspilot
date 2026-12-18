// Grafo de produção do /chat (013, contracts/production-graph.md): contexto → roteador → a estratégia escolhida → resposta.
// O nó `contexto` faz o que o /chat já fazia antes de executar (007, 008, 011, 012); o `roteador` escolhe a rota, ou registra a
// escolha do cliente; cada estratégia é um nó; a `resposta` grava a troca e monta o trace com `node` em todo evento.
// O grafo recebe só dados e dependências: nada aqui lê o ambiente nem cria o modelo.
import { AsyncLocalStorageProviderSingleton } from "@langchain/core/singletons";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { ContextMeter, contextParts, type ContextTotal } from "../agents/context-meter.ts";
import { recallOrNothing } from "../agents/memory.ts";
import type { FallbackRecord, ModelSession, ModelSessions } from "../agents/model-resilience.ts";
import { RunResult, type Metrics, type StrategyDeps } from "../agents/strategy.ts";
import type { SummarizeEvent, Summarizer } from "../agents/summary.ts";
import { ModelUnavailableError } from "../domain/errors.ts";
import { buildContext, cutsOf, type BuildContext, type ContextBudget, type ContextCuts } from "../context/context-builder.ts";
import type { MemoryStore } from "../memory/memory-store.ts";
import type { Log } from "../obs/events.ts";
import type { ConversationStore } from "../store/conversation-store.ts";
import { resolveRoute, type RouteCatalog } from "./routes.ts";
import { attributeNodes, CLIENT_REASON, NODES, RouteDecision, type ChatTraceEvent, type Router, type RoutingResult } from "./trace.ts";

export interface ChatInput {
  message: string;
  /** Ausente: começa uma conversa nova. */
  conversationId?: string | undefined;
  /** Quem está falando. Ausente: a memória não é consultada. */
  userId?: string | undefined;
  /** O prefácio do canal (021): vai ao builder, e não à conversa gravada. */
  preface?: string | undefined;
}

export interface GraphContext {
  conversations: ConversationStore;
  memories: MemoryStore;
  summarizer: Summarizer;
  /** Tetos do resumo, das mensagens e dos fatos que acompanham a mensagem (012). */
  budget: ContextBudget;
  /** As rotas possíveis; cada uma vira um nó. */
  routes: RouteCatalog;
  router: Router;
  /** O estado do modelo em cada pedido: quem respondeu, se trocou para a reserva, se esgotou (014). */
  sessions: ModelSessions;
  /** Modelo e ferramentas das estratégias, já com as de memória do pedido. */
  deps: StrategyDeps;
  /** A reflexão (002) sobre a rota efetiva; a rota que já reflete não é envolvida de novo. */
  reflect: boolean;
  /** A estratégia pedida pelo cliente, já conferida: o roteador não é chamado. */
  override?: string | undefined;
  /** Prazo ou desconexão: abortado, nada é gravado. */
  signal?: AbortSignal | undefined;
  /** Recebe de cada nó o que ele concluiu, para quem precisa saber até onde foi um pedido que falhou (015). */
  onProgress?: ((step: ChatProgress) => void) | undefined;
  /** Para a falha do recall. Padrão: uma linha de texto no stderr (015). */
  log?: Log | undefined;
}

export interface ChatResult extends Omit<RunResult, "trace"> {
  conversationId: string;
  /** A rota efetiva. */
  strategy: string;
  trace: ChatTraceEvent[];
  metrics: ChatMetrics;
}
type ChatMetrics = Metrics & { historyMessages: number; contextCuts: ContextCuts; modelUsed: string } & ContextTotal;

/** Até onde um pedido foi. Tudo opcional, porque ele pode acabar em qualquer ponto (015, data-model.md "ChatProgress"). */
export interface ChatProgress {
  /** Só de uma conversa que existe: a carregada, ou a nova depois de gravada. */
  conversationId?: string;
  summarize?: SummarizeEvent | null;
  decision?: RoutingResult;
  outcome?: RunResult;
  metrics?: ChatMetrics;
  /** A troca de modelo, mesmo que a etapa em que aconteceu não tenha concluído. */
  fallback?: FallbackRecord;
  /** A resposta pronta: com ela, o resto é dispensável. */
  result?: ChatResult;
}

interface Built {
  context: BuildContext;
  event: SummarizeEvent | null;
  /** Um por pedido: mede o roteador e a estratégia, e só eles (research R2). */
  meter: ContextMeter;
}

// Nenhum campo tem o nome de um nó: o LangGraph recusaria (research R2).
const ProductionState = Annotation.Root({
  request: Annotation<ChatInput>,
  built: Annotation<Built>,
  decision: Annotation<RoutingResult>,
  outcome: Annotation<RunResult>,
  result: Annotation<ChatResult>,
});
type State = typeof ProductionState.State;

/**
 * Monta o grafo do pedido. As ferramentas mudam com o `userId`, então ele é montado a cada pedido (research R1).
 * Cada nó que chama o modelo marca a sua etapa na sessão, para a troca de modelo dizer onde aconteceu (014).
 */
export function createProductionGraph(ctx: GraphContext, session: ModelSession) {
  const { conversations, memories, summarizer, budget, routes, router, deps, reflect, override, signal, onProgress, log } = ctx;

  async function contexto({ request }: State): Promise<Partial<State>> {
    session.stage = NODES.context;
    const { message, conversationId, userId, preface } = request;
    const loaded = conversationId === undefined ? null : await conversations.load(conversationId);
    if (conversationId !== undefined) onProgress?.({ conversationId });
    // Depois da conversa: um id desconhecido não custa nem o cálculo nem o resumo. Em paralelo, porque um não usa o
    // outro. Só a mensagem nova conta na busca dos fatos.
    const [facts, { summary, messages, event }] = await Promise.all([
      userId === undefined ? [] : recallOrNothing(memories, userId, message, log === undefined ? {} : { log }),
      conversationId === undefined || loaded === null
        ? { summary: null, messages: [], event: null }
        : summarizer.refresh(conversationId, loaded, signal),
    ]);
    onProgress?.({ summarize: event });
    signal?.throwIfAborted(); // o recall não recebe o sinal: o prazo pode ter acabado durante ele

    // O texto é montado aqui, por fora do roteador, da estratégia e da reflexão: todos recebem o mesmo.
    const context = buildContext({ summary, messages, facts, message, preface }, budget);
    return { built: { context, event, meter: new ContextMeter(contextParts(context, deps.tools)) } };
  }

  async function roteador({ built }: State): Promise<Partial<State>> {
    session.stage = NODES.router;
    if (override !== undefined) {
      const decision: RoutingResult = { route: override, reason: CLIENT_REASON, source: "client", llmCalls: 0, latencyMs: 0 };
      onProgress?.({ decision });
      return { decision };
    }
    const decision = await router.route(built.context.text, { callbacks: [built.meter], ...(signal ? { signal } : {}) });
    signal?.throwIfAborted();
    onProgress?.({ decision });
    return { decision };
  }

  const metricsOf = ({ built: { context, meter }, decision }: State, outcome: RunResult): ChatMetrics => ({
    llmCalls: decision.llmCalls + outcome.metrics.llmCalls,
    latencyMs: decision.latencyMs + outcome.metrics.latencyMs,
    historyMessages: context.breakdown.history.sent,
    ...meter.total(),
    contextCuts: cutsOf(context),
    modelUsed: session.lastModel ?? session.primary,
  });

  const strategyNode =
    (name: string) =>
    async (state: State): Promise<Partial<State>> => {
      const { built } = state;
      session.stage = name;
      const strategy = resolveRoute(routes, name, { reflect }, deps);
      // Fora do contexto deste grafo: o LangGraph trataria o grafo da estratégia como parte dele e trocaria o `signal` pelo
      // daqui, que não existe. A chamada ao modelo em curso num 504 continuaria viva, gastando cota.
      const raw = await AsyncLocalStorageProviderSingleton.runWithConfig(
        undefined,
        () => strategy.run(built.context.text, { callbacks: [built.meter], ...(signal ? { signal } : {}) }),
        true,
      );
      const outcome = RunResult.parse(raw); // fora do contrato vira erro aqui, antes de gravar
      onProgress?.({ outcome, metrics: metricsOf(state, outcome) });
      return { outcome };
    };

  async function resposta(state: State): Promise<Partial<State>> {
    const { request, built, decision, outcome } = state;
    // Interrompida, a estratégia não lança: devolve stoppedBy "error". Sem esta checagem, um 504 ficaria no histórico.
    // Daqui ao fim do append só há trabalho síncrono da base, então o prazo não dispara no meio.
    signal?.throwIfAborted();
    // Sem modelo, a resposta parcial da estratégia não é resposta (014). Um erro com o modelo respondendo continua sendo parcial.
    if (session.active === "none" && outcome.stoppedBy === "error") {
      const toolsExecuted = outcome.trace.flatMap((event) => (event.type === "observation" ? [event.tool] : []));
      throw new ModelUnavailableError(session.tried, toolsExecuted);
    }
    const conversationId = request.conversationId ?? (await conversations.create());
    await conversations.append(conversationId, [
      { role: "user", content: request.message },
      { role: "assistant", content: outcome.answer },
    ]);
    onProgress?.({ conversationId });

    const trace = attributeNodes({
      summarize: built.event,
      decision: RouteDecision.parse(decision), // sem o custo, que fica nas métricas
      events: outcome.trace,
      fallback: session.switched,
    });
    const result: ChatResult = { conversationId, strategy: decision.route, ...outcome, trace, metrics: metricsOf(state, outcome) };
    onProgress?.({ result });
    return { result };
  }

  type Node = (state: State) => Promise<Partial<State>>;
  /** A troca de modelo é contada mesmo que o nó falhe: ela pode ter acontecido na etapa em que o pedido parou. */
  const reporting =
    (node: Node): Node =>
    async (state) => {
      try {
        return await node(state);
      } finally {
        if (session.switched !== null) onProgress?.({ fallback: session.switched });
      }
    };

  // Os nós das rotas vêm do catálogo: os nomes só são conhecidos aqui, daí o builder sem tipos de nó.
  const graph = new StateGraph(ProductionState) as unknown as StateGraph<typeof ProductionState.spec, State, Partial<State>, string>;
  graph.addNode(NODES.context, reporting(contexto)).addNode(NODES.router, reporting(roteador)).addNode(NODES.response, resposta);
  for (const name of Object.keys(routes)) graph.addNode(name, reporting(strategyNode(name))).addEdge(name, NODES.response);
  graph
    .addEdge(START, NODES.context)
    .addEdge(NODES.context, NODES.router)
    .addConditionalEdges(NODES.router, (state: State) => state.decision.route, Object.keys(routes))
    .addEdge(NODES.response, END);
  return graph.compile();
}

/**
 * Um pedido do /chat. A troca só é gravada depois de uma execução concluída e dentro do prazo.
 * @throws ConversationNotFoundError antes de rotear ou executar, se `conversationId` não existir
 * @throws ModelUnavailableError se a estratégia ficou sem modelo; nada é gravado
 * @throws o motivo do sinal, se abortado durante o recall, o resumo, o roteador ou a execução
 */
export async function runProductionGraph(input: ChatInput, ctx: GraphContext): Promise<ChatResult> {
  // Só o sinal, e nem ele vai ao grafo: callbacks passados aqui vazariam para o resumo (research R2), e os nós já
  // conferem o sinal e o repassam a quem chama o modelo.
  return ctx.sessions.run(async (session) => {
    const final = await createProductionGraph(ctx, session).invoke({ request: input });
    return (final as State).result;
  });
}
