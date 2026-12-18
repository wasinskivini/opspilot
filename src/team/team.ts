// Estratégia `team` (020, contracts/team.md, research R1 a R6): um supervisor decide, com saída estruturada `{ next, brief }`,
// quem trabalha a seguir sobre um quadro compartilhado, que é o estado deste grafo:
//   supervisor → analista | planejador | executor → supervisor … → fechamento
// O analista só lê, o planejador não tem ferramentas, e o executor só faz as ações do plano, conferidas por código
// (plan-guard.ts). No máximo 8 passagens; no teto e nas falhas, a resposta parcial sai do quadro, sem chamar o modelo.
import { HumanMessage, type BaseMessage } from "@langchain/core/messages";
import type { RunnableConfig } from "@langchain/core/runnables";
import type { StructuredToolInterface } from "@langchain/core/tools";
import { END, GraphRecursionError, START, StateGraph } from "@langchain/langgraph";
import { createReactAgent } from "@langchain/langgraph/prebuilt";
import { failureType } from "../agents/failure.ts";
import { INTERRUPTED, LlmCallCounter, RunOptions, RunResult, type ReasoningStrategy, type StoppedBy, type StrategyDeps } from "../agents/strategy.ts";
import { lastText, messageText, toTrace, type TraceEvent } from "../agents/trace.ts";
import { Board, partialFromBoard, renderBoard, type BoardState, type Handoff } from "./board.ts";
import { guardTools, newLedger, TeamPlan } from "./plan-guard.ts";
import { CLOSER_PROMPT, ROLE_MAX_ITERATIONS, ROLES, toolsFor, type TeamRole } from "./roles.ts";
import { SupervisorDecision, SupervisorOutput, supervisorPrompt } from "./supervisor.ts";

export const MAX_HANDOFFS = 8;

const NODES = { supervisor: "supervisor", closer: "fechamento" } as const;
const ROLE_NAMES = Object.keys(ROLES) as TeamRole[];

/** O texto de uma chamada: o pedido inteiro (o medidor o reconhece, 010), o quadro e, para um papel, a instrução. */
function promptText(state: BoardState, brief?: string): string {
  const parts = [state.input, `Quadro:\n${renderBoard(state)}`];
  if (brief !== undefined) parts.push(`Instrução do supervisor: ${brief}`);
  return parts.join("\n\n");
}

/** Os eventos de um agente ReAct de papel: a resposta dele é raciocínio da passagem, não a resposta final. */
function roleEvents(messages: readonly BaseMessage[]): TraceEvent[] {
  return toTrace(messages)
    .map((event): TraceEvent => (event.type === "answer" ? { type: "thought", text: event.text } : event))
    .filter((event) => event.type !== "thought" || event.text !== "");
}

/** O que um agente de papel devolveu. `error` é uma falha (não o limite de iterações, que não é falha). */
interface AgentRun {
  messages: BaseMessage[];
  limited: boolean;
  error?: unknown;
}

export function createTeamStrategy({ model, tools, now = () => performance.now() }: StrategyDeps): ReasoningStrategy {
  if (!model.bindTools) throw new Error("O modelo precisa suportar tool calling (bindTools).");

  // functionCalling: o método de saída estruturada já validado com o OpenRouter (001, R6).
  const supervisorModel = model.withStructuredOutput(SupervisorOutput, { name: "handoff", method: "functionCalling" });
  const plannerModel = model.withStructuredOutput(TeamPlan, { name: "plan", method: "functionCalling" });
  const analystTools = toolsFor("analista", tools);
  const executorTools = toolsFor("executor", tools);

  async function runAgent(agentTools: StructuredToolInterface[], prompt: string, text: string, config: RunnableConfig): Promise<AgentRun> {
    const agent = createReactAgent({ llm: model, tools: agentTools, prompt });
    let messages: BaseMessage[] = [new HumanMessage(text)];
    try {
      // O config do nó leva os callbacks e o signal do pedido ao agente e às ferramentas.
      const stream = await agent.stream({ messages }, { ...config, streamMode: "values", recursionLimit: 2 * ROLE_MAX_ITERATIONS });
      for await (const values of stream) messages = values.messages;
      return { messages, limited: false };
    } catch (error) {
      if (error instanceof GraphRecursionError) return { messages, limited: true };
      return { messages, limited: false, error };
    }
  }

  /** Uma falha de papel ou do fechamento: com o sinal abortado, é a interrupção, e quem trata é o `run`. */
  const failed = (error: unknown, config: RunnableConfig): string => {
    if (config.signal?.aborted) throw error;
    return failureType(error);
  };

  return {
    name: "team",

    async run(input, options) {
      const { maxIterations, signal, callbacks = [] } = RunOptions.parse(options ?? {});
      const ceiling = Math.min(MAX_HANDOFFS, maxIterations);
      const started = now();
      const counter = new LlmCallCounter();
      const supervisorSystem = supervisorPrompt(ROLES, ceiling);
      const brief = (state: BoardState) => state.handoffs.at(-1)?.brief ?? "";

      async function supervisor(state: BoardState, config: RunnableConfig): Promise<Partial<BoardState>> {
        const turn = state.handoffs.length + 1;
        let next: Handoff;
        let failure: string | undefined;
        try {
          const raw = await supervisorModel.invoke([["system", supervisorSystem], ["user", promptText(state)]], config);
          const decision = SupervisorDecision.parse(raw);
          next = { turn, to: decision.next, brief: decision.brief };
        } catch (error) {
          failure = failed(error, config);
          next = { turn, to: "fim", brief: "", failure };
        }
        return { handoffs: [next], trace: [{ type: "handoff", ...next }], ...(failure !== undefined ? { failure } : {}) };
      }

      async function analista(state: BoardState, config: RunnableConfig): Promise<Partial<BoardState>> {
        const run = await runAgent(analystTools, ROLES.analista.prompt, promptText(state, brief(state)), config);
        const trace = roleEvents(run.messages);
        if (run.error !== undefined) return { trace, failure: failed(run.error, config) };
        let fact = lastText(run.messages) || "(o analista não relatou fatos)";
        if (run.limited) {
          // No limite, o que as ferramentas devolveram vai junto: nada do que ele levantou se perde.
          const observed = trace.flatMap((e) => (e.type === "observation" ? [`${e.tool} → ${e.error ?? JSON.stringify(e.result)}`] : []));
          fact = [fact, ...observed, "(parou no limite de iterações)"].join("\n");
        }
        return { facts: [fact], trace };
      }

      async function planejador(state: BoardState, config: RunnableConfig): Promise<Partial<BoardState>> {
        try {
          const raw = await plannerModel.invoke([["system", ROLES.planejador.prompt], ["user", promptText(state, brief(state))]], config);
          const plan = TeamPlan.parse(raw);
          const steps = plan.actions.map(({ action, target, reason }) => `${action} ${target}: ${reason}`);
          return { plan, trace: [{ type: "plan", steps }] };
        } catch (error) {
          return { failure: failed(error, config) };
        }
      }

      async function executor(state: BoardState, config: RunnableConfig): Promise<Partial<BoardState>> {
        if (state.plan === null || state.plan.actions.length === 0) {
          // Sem ação no plano, não há o que executar: nenhuma chamada ao modelo (FR-007).
          const detail = state.plan === null ? "não há plano no quadro" : "o plano não tem ações";
          return {
            results: [{ action: null, target: null, outcome: "refused", detail }],
            trace: [{ type: "thought", text: `Executor: nada foi executado, porque ${detail}.` }],
          };
        }
        const ledger = newLedger(state.results);
        const guarded = guardTools(executorTools, state.plan, ledger);
        const run = await runAgent(guarded, ROLES.executor.prompt, promptText(state, brief(state)), config);
        const update = { results: ledger.records, trace: roleEvents(run.messages) };
        return run.error !== undefined ? { ...update, failure: failed(run.error, config) } : update;
      }

      async function fechamento(state: BoardState, config: RunnableConfig): Promise<Partial<BoardState>> {
        try {
          const message = await model.invoke([["system", CLOSER_PROMPT], ["user", promptText(state, brief(state))]], config);
          const answer = messageText(message).trim();
          return { answer, trace: [{ type: "answer", text: answer }] };
        } catch (error) {
          return { failure: failed(error, config) };
        }
      }

      const afterSupervisor = (state: BoardState): string => {
        const last = state.handoffs.at(-1);
        if (state.failure !== undefined || last === undefined) return END;
        return last.to === "fim" ? NODES.closer : last.to;
      };
      // O teto é checado aqui: depois da última passagem, o supervisor não é chamado de novo.
      const afterRole = (state: BoardState): string =>
        state.failure !== undefined || state.handoffs.length >= ceiling ? END : NODES.supervisor;

      const graph = new StateGraph(Board)
        .addNode(NODES.supervisor, supervisor)
        .addNode("analista", analista)
        .addNode("planejador", planejador)
        .addNode("executor", executor)
        .addNode(NODES.closer, fechamento)
        .addEdge(START, NODES.supervisor)
        .addConditionalEdges(NODES.supervisor, afterSupervisor, [...ROLE_NAMES, NODES.closer, END])
        .addConditionalEdges("analista", afterRole, [NODES.supervisor, END])
        .addConditionalEdges("planejador", afterRole, [NODES.supervisor, END])
        .addConditionalEdges("executor", afterRole, [NODES.supervisor, END])
        .addEdge(NODES.closer, END)
        .compile();

      let state: BoardState | undefined;
      let interrupted: string | undefined;
      try {
        const stream = await graph.stream(
          { input },
          {
            streamMode: "values",
            recursionLimit: 2 * ceiling + 5,
            callbacks: [counter, ...callbacks],
            ...(signal ? { signal } : {}),
          },
        );
        for await (const values of stream) state = values;
      } catch (error) {
        // Só o sinal ou um defeito chegam aqui: as falhas do modelo viram `failure` nos nós. Nunca o texto do erro.
        interrupted = signal?.aborted ? INTERRUPTED : failureType(error);
      }

      const board = state ?? { facts: [], plan: null, results: [], handoffs: [], trace: [] as TraceEvent[] };
      const failure = interrupted ?? state?.failure;
      let stoppedBy: StoppedBy = "answer";
      let answer = state?.answer;
      if (failure !== undefined) {
        stoppedBy = "error";
        answer = partialFromBoard(`Resposta parcial: a equipe falhou (${failure}).`, board);
      } else if (answer === undefined) {
        stoppedBy = "iteration-limit";
        answer = partialFromBoard(`Resposta parcial: limite de ${ceiling} passagens atingido.`, board);
      }
      const trace = [...board.trace];
      if (trace.at(-1)?.type !== "answer") trace.push({ type: "answer", text: answer });

      return RunResult.parse({
        answer,
        trace,
        metrics: { llmCalls: counter.calls, latencyMs: Math.max(0, now() - started) },
        stoppedBy,
        ...(failure !== undefined ? { error: failure } : {}),
      });
    },
  };
}
