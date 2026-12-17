// Estratégia plan-and-execute como grafo LangGraph (research.md R6, R7):
//   planner  → plano estruturado (lista de passos)
//   executor → resolve UM passo com as ferramentas e empurra [passo, resultado] para `done`
//   replanner→ decide seguir / ajustar / encerrar
// Teto de 8 passos no total (ou menos, se --max-iterations for menor).
import type { AIMessage, ToolMessage } from "@langchain/core/messages";
import type { RunnableConfig } from "@langchain/core/runnables";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { ToolNode } from "@langchain/langgraph/prebuilt";
import { z } from "zod";
import {
  failureMessage,
  finishRun,
  LlmCallCounter,
  RunOptions,
  type ReasoningStrategy,
  type StoppedBy,
  type StrategyDeps,
} from "./strategy.ts";
import { describeTools, OPS_RULES } from "./prompts.ts";
import { messageText, ReplanDecision, toTrace, type TraceEvent } from "./trace.ts";

export const MAX_STEPS = 8;

// ---------------------------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------------------------

const PEState = Annotation.Root({
  input: Annotation<string>(),
  /** Passos restantes; o primeiro é o próximo a executar. */
  plan: Annotation<string[]>(),
  /** Passos executados, na ordem: [passo, resultado]. */
  done: Annotation<[string, string][]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
  /** Resposta final; definida só quando o replanner encerra. */
  answer: Annotation<string | undefined>(),
  /** Eventos do trace (contracts/reasoning-strategy.md). */
  trace: Annotation<TraceEvent[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
});
type PEStateType = typeof PEState.State;

// ---------------------------------------------------------------------------------------------
// Saídas estruturadas. Esquemas planos (sem uniões) funcionam com mais provedores do OpenRouter.
// O teto de passos é imposto pelo grafo, não pelo esquema.
// ---------------------------------------------------------------------------------------------

const planSchema = z
  .object({
    steps: z.array(z.string()).describe("passos curtos, ordenados, executáveis com as ferramentas disponíveis"),
  })
  .describe("Plano para atender o pedido do plantonista");

const replanSchema = z
  .object({
    decision: ReplanDecision.describe(
      "seguir: manter os passos restantes; ajustar: trocar os passos restantes por `steps`; " +
        "encerrar: o pedido foi atendido",
    ),
    critique: z.string().describe("avaliação curta do progresso e do que falta"),
    steps: z.array(z.string()).describe("novos passos restantes quando decision=ajustar; vazio nos outros casos"),
    answer: z.string().describe("resposta final ao plantonista quando decision=encerrar; vazio nos outros casos"),
  })
  .describe("Revisão do plano após um passo");

// ---------------------------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------------------------

const PERSONA =
  "Você é o OpsPilot, copiloto de plantão que gerencia alertas e incidentes de produção. " +
  `Responda em português.\nRegras:\n${OPS_RULES}`;

const PLANNER_PROMPT = `${PERSONA}
Você é o planejador. Quebre o pedido em passos curtos e ordenados, no máximo ${MAX_STEPS}, \
executáveis com as ferramentas disponíveis. Cada passo é uma ação e cita a ferramenta que vai usar. \
Pedidos sobre alertas, serviços ou incidentes SEMPRE têm pelo menos um passo. Devolva uma lista \
vazia só para cumprimentos ou conversa que não exige dados.

Exemplo: 'Abra um incidente para cada alerta disparando' → ['Listar os alertas com status firing \
(list_alerts)', 'Abrir um incidente por alerta, com o serviço e a severidade dele (open_incident)'].`;

const EXECUTOR_PROMPT = `${PERSONA}
Você executa UM passo de um plano. Resolva o passo atual com as ferramentas quando precisar de \
dados ou para agir. Execute apenas o passo atual.`;

const REPLANNER_PROMPT = `${PERSONA}
Você revisa o plano depois de cada passo executado e decide:
- seguir: os passos restantes continuam certos;
- ajustar: os passos restantes precisam mudar; devolva em steps a nova lista (no máximo ${MAX_STEPS});
- encerrar: o pedido foi atendido; escreva em answer a resposta final, citando os ids.
Não encerre enquanto faltar uma ação pedida que as ferramentas abaixo conseguem fazer: nesse caso,
ajuste os passos para usá-las. Escreva tudo em português.`;

// Só na variante sem replanner (`replanner: false`, flag --no-replanner do bench).
const RESPONDER_PROMPT = `${PERSONA}
Todos os passos do plano foram executados. Escreva a resposta final ao pedido usando SOMENTE os \
resultados dos passos, citando os ids. Se algo pedido não foi feito, diga isso.`;

const RESULT_MAX = 4000;
const clip = (text: string) => (text.length <= RESULT_MAX ? text : `${text.slice(0, RESULT_MAX)}…`);
const numbered = (steps: readonly string[]) =>
  steps.length === 0 ? "(nenhum)" : steps.map((s, i) => `${i + 1}. ${s}`).join("\n");
const doneText = (done: readonly [string, string][]) =>
  done.length === 0
    ? "(nenhum)"
    : done.map(([step, result], i) => `${i + 1}. ${step}\n   Resultado: ${result}`).join("\n");

// ---------------------------------------------------------------------------------------------
// Estratégia
// ---------------------------------------------------------------------------------------------

export interface PlanAndExecuteDeps extends StrategyDeps {
  /**
   * `false`: sem replanner. O plano roda inteiro, sem revisão, e uma chamada final responde a
   * partir dos resultados (ablação usada pelo `--no-replanner` do bench). Padrão: `true`.
   */
  replanner?: boolean;
}

export function createPlanAndExecuteStrategy({
  model,
  tools,
  now = () => performance.now(),
  replanner: withReplanner = true,
}: PlanAndExecuteDeps): ReasoningStrategy {
  if (!model.bindTools) throw new Error("O modelo precisa suportar tool calling (bindTools).");

  // functionCalling: o método de saída estruturada mais suportado entre os modelos do OpenRouter.
  const plannerModel = model.withStructuredOutput(planSchema, { name: "plan", method: "functionCalling" });
  const replannerModel = model.withStructuredOutput(replanSchema, { name: "replan", method: "functionCalling" });
  const executorModel = model.bindTools(tools);
  const toolNode = new ToolNode(tools);
  const toolList = describeTools(tools);
  const plannerSystem = `${PLANNER_PROMPT}\n\nFerramentas:\n${toolList}`;
  // O replanner também precisa saber o que o executor consegue fazer; sem isso ele chegou a
  // encerrar dizendo que open_incident "não estava disponível" (002, T023).
  const replannerSystem = `${REPLANNER_PROMPT}\n\nFerramentas que o executor pode usar:\n${toolList}`;

  async function planner(state: PEStateType, config: RunnableConfig): Promise<Partial<PEStateType>> {
    const plan = planSchema.parse(
      await plannerModel.invoke(
        [
          ["system", plannerSystem],
          ["user", state.input],
        ],
        config,
      ),
    );
    return { plan: plan.steps, trace: [{ type: "plan", steps: plan.steps }] };
  }

  async function executor(state: PEStateType, config: RunnableConfig): Promise<Partial<PEStateType>> {
    const [step = "", ...rest] = state.plan;
    const ai = (await executorModel.invoke(
      [
        ["system", EXECUTOR_PROMPT],
        [
          "user",
          `Pedido original: ${state.input}\n\nPassos já executados:\n${doneText(state.done)}\n\n` +
            `Passo atual: ${step}`,
        ],
      ],
      config,
    )) as AIMessage;

    let results: ToolMessage[] = [];
    if (ai.tool_calls?.length) {
      const out = await toolNode.invoke({ messages: [ai] }, config);
      results = Array.isArray(out) ? out : out.messages;
    }

    // Aqui uma mensagem de IA sem ferramentas é raciocínio do passo, não a resposta final.
    const events = toTrace([ai, ...results])
      .map((e): TraceEvent => (e.type === "answer" ? { type: "thought", text: e.text } : e))
      .filter((e) => e.type !== "thought" || e.text !== "");
    const result = [messageText(ai).trim(), ...results.map((r) => `${r.name} → ${messageText(r)}`)]
      .filter(Boolean)
      .join("\n");

    return { plan: rest, done: [[step, clip(result || "(sem resultado)")]], trace: events };
  }

  async function replanner(state: PEStateType, config: RunnableConfig): Promise<Partial<PEStateType>> {
    const review = replanSchema.parse(
      await replannerModel.invoke(
        [
          ["system", replannerSystem],
          [
            "user",
            `Pedido original: ${state.input}\n\nPassos executados e resultados:\n${doneText(state.done)}` +
              `\n\nPassos restantes:\n${numbered(state.plan)}`,
          ],
        ],
        config,
      ),
    );

    const remaining =
      review.decision === "ajustar" ? review.steps : review.decision === "seguir" ? state.plan : [];
    const critique: TraceEvent = {
      type: "critique",
      text: review.critique,
      decision: review.decision,
      remainingSteps: remaining,
    };
    if (remaining.length > 0) return { plan: remaining, trace: [critique] };

    // Encerrou, ou não sobrou passo (FR-019): a execução termina com a resposta.
    const answer = review.answer.trim() || review.critique;
    return { plan: [], answer, trace: [critique, { type: "answer", text: answer }] };
  }

  async function responder(state: PEStateType, config: RunnableConfig): Promise<Partial<PEStateType>> {
    const message = await model.invoke(
      [
        ["system", RESPONDER_PROMPT],
        ["user", `Pedido original: ${state.input}\n\nPassos executados e resultados:\n${doneText(state.done)}`],
      ],
      config,
    );
    const answer = messageText(message).trim();
    return { answer, trace: [{ type: "answer", text: answer }] };
  }

  /** planner → executor → replanner (padrão) ou planner → executor* → responder (sem replanner). */
  function buildGraph(ceiling: number) {
    if (!withReplanner) {
      return new StateGraph(PEState)
        .addNode("planner", planner)
        .addNode("executor", executor)
        .addNode("responder", responder)
        .addEdge(START, "planner")
        .addConditionalEdges("planner", (s) => (s.plan.length > 0 ? "executor" : "responder"), [
          "executor",
          "responder",
        ])
        .addConditionalEdges(
          "executor",
          (s) => (s.plan.length === 0 ? "responder" : s.done.length >= ceiling ? END : "executor"),
          ["executor", "responder", END],
        )
        .addEdge("responder", END)
        .compile();
    }
    return new StateGraph(PEState)
      .addNode("planner", planner)
      .addNode("executor", executor)
      .addNode("replanner", replanner)
      .addEdge(START, "planner")
      .addConditionalEdges("planner", (s) => (s.plan.length > 0 ? "executor" : "replanner"), [
        "executor",
        "replanner",
      ])
      .addEdge("executor", "replanner")
      // Teto checado aqui: para sem chamada extra ao modelo.
      .addConditionalEdges(
        "replanner",
        (s) => (s.answer !== undefined || s.done.length >= ceiling ? END : "executor"),
        ["executor", END],
      )
      .compile();
  }

  return {
    name: withReplanner ? "plan-and-execute" : "plan-and-execute-sem-replanner",

    async run(input, options) {
      const { maxIterations, signal, callbacks = [] } = RunOptions.parse(options ?? {});
      const ceiling = Math.min(MAX_STEPS, maxIterations);
      const started = now();
      const counter = new LlmCallCounter();

      const graph = buildGraph(ceiling);

      let state: PEStateType | undefined;
      let stoppedBy: StoppedBy = "answer";
      let error: string | undefined;
      try {
        const stream = await graph.stream(
          { input },
          {
            streamMode: "values",
            recursionLimit: 3 * ceiling + 5,
            callbacks: [counter, ...callbacks],
            // Interrupção (feature 003): os nós repassam `config` (com o sinal) ao modelo e ao ToolNode.
            ...(signal ? { signal } : {}),
          },
        );
        for await (const values of stream) state = values;
        if (state?.answer === undefined) stoppedBy = "iteration-limit";
      } catch (e) {
        stoppedBy = "error";
        error = failureMessage(e, signal);
      }

      return finishRun({
        trace: state?.trace ?? [],
        answer: state?.answer ?? null,
        stoppedBy,
        limit: ceiling < maxIterations ? `limite de ${ceiling} passos` : `limite de ${maxIterations} iterações`,
        llmCalls: counter.calls,
        latencyMs: now() - started,
        ...(error !== undefined ? { error } : {}),
      });
    },
  };
}
