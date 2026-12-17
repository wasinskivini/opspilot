// Estratégia ReAct com o agente pré-construído do LangGraph (research.md R1, R2).
import { HumanMessage, type BaseMessage } from "@langchain/core/messages";
import { GraphRecursionError } from "@langchain/langgraph";
import { createReactAgent } from "@langchain/langgraph/prebuilt";
import {
  failureMessage,
  finishRun,
  LlmCallCounter,
  RunOptions,
  type ReasoningStrategy,
  type StoppedBy,
  type StrategyDeps,
} from "./strategy.ts";
import { OPS_RULES } from "./prompts.ts";
import { lastText, toTrace } from "./trace.ts";

const SYSTEM_PROMPT = [
  "Você é o OpsPilot, copiloto de plantão que gerencia alertas e incidentes de produção.",
  "Use as ferramentas para consultar e alterar dados.",
  OPS_RULES,
  "Responda em português, de forma objetiva, citando os ids (ALT-NNN, INC-NNN).",
].join("\n");

export function createReactStrategy({
  model,
  tools,
  now = () => performance.now(),
}: StrategyDeps): ReasoningStrategy {
  return {
    name: "react",

    async run(input, options) {
      const { maxIterations, signal, callbacks = [] } = RunOptions.parse(options ?? {});
      const started = now();
      const counter = new LlmCallCounter();
      const agent = createReactAgent({ llm: model, tools, prompt: SYSTEM_PROMPT });

      // Streaming guarda o último estado: se o limite estourar, o trace parcial não se perde.
      let messages: BaseMessage[] = [new HumanMessage(input)];
      let stoppedBy: StoppedBy = "answer";
      let error: string | undefined;
      try {
        const stream = await agent.stream(
          { messages },
          {
            streamMode: "values",
            // Cada iteração = nó do modelo + nó das ferramentas: 2n passos → n chamadas ao modelo.
            recursionLimit: 2 * maxIterations,
            callbacks: [counter, ...callbacks],
            // Interrupção (feature 003): o grafo para antes do próximo nó, e o modelo cancela a chamada.
            ...(signal ? { signal } : {}),
          },
        );
        for await (const state of stream) messages = state.messages;
      } catch (e) {
        if (e instanceof GraphRecursionError) {
          stoppedBy = "iteration-limit";
        } else {
          stoppedBy = "error";
          error = failureMessage(e, signal);
        }
      }

      return finishRun({
        trace: toTrace(messages),
        answer: lastText(messages),
        stoppedBy,
        limit: `limite de ${maxIterations} iterações`,
        llmCalls: counter.calls,
        latencyMs: now() - started,
        ...(error !== undefined ? { error } : {}),
      });
    },
  };
}
