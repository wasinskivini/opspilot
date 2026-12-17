// Camada de reflexão (specs/002-reflection-layer): decora qualquer ReasoningStrategy.
//   1. executa a base uma vez;
//   2. um crítico (mesmo modelo, saída estruturada { approved, feedback }) avalia a resposta
//      APENAS contra o pedido e as observações do trace;
//   3. se reprovar, regenera só a resposta (1 chamada, sem ferramentas) com o feedback no contexto;
//   4. para na aprovação ou ao chegar em maxReflections regenerações (padrão 2).
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { RunnableConfig } from "@langchain/core/runnables";
import { z } from "zod";
import {
  failureMessage,
  LlmCallCounter,
  RunResult,
  type ReasoningStrategy,
  type StoppedBy,
} from "./strategy.ts";
import { messageText, type TraceEvent } from "./trace.ts";

export const DEFAULT_MAX_REFLECTIONS = 2;
export const DEFAULT_FEEDBACK = "Revise a resposta contra as observações.";
const OBSERVATION_MAX = 4000;

// ---------------------------------------------------------------------------------------------
// Schemas (data-model.md Verdict, ReflectionOptions)
// ---------------------------------------------------------------------------------------------

export const verdictSchema = z
  .object({
    approved: z.boolean(),
    feedback: z
      .string()
      .describe("Se reprovado: o que corrigir, de forma específica e acionável. Se aprovado, pode ficar vazio."),
  })
  .describe("Veredito do crítico sobre a resposta");
export type Verdict = z.infer<typeof verdictSchema>;

const ReflectionOptions = z.object({
  model: z.custom<BaseChatModel>(
    (m) => typeof m === "object" && m !== null && "invoke" in m && "withStructuredOutput" in m,
    { error: "model deve ser um modelo de chat" },
  ),
  maxReflections: z.number().int().min(0).default(DEFAULT_MAX_REFLECTIONS),
  now: z.custom<() => number>((f) => typeof f === "function").optional(),
});
export type ReflectionOptions = z.input<typeof ReflectionOptions>;

// ---------------------------------------------------------------------------------------------
// Prompts (funções puras)
// ---------------------------------------------------------------------------------------------

export const CRITIQUE_PROMPT = `Você é o crítico do OpsPilot, copiloto de plantão que gerencia alertas e incidentes.
Avalie a resposta APENAS contra o pedido e as observações das ferramentas (os dados reais).
Reprove somente se a resposta:
(a) afirma fatos (ids, contagens, status, serviços, severidades) que as observações não sustentam ou contradizem;
(b) diz ter feito ações que não aparecem nas observações;
(c) não responde ao que foi pedido.
Não reprove por estilo, formato, tamanho ou sugestões extras. Sem observações, avalie só contra o \
pedido: uma resposta sem afirmações sobre dados deve ser aprovada.
Se reprovar, escreva no feedback o que corrigir, de forma específica e acionável. Escreva em português.`;

export const REGENERATE_PROMPT = `Você é o OpsPilot, copiloto de plantão. Sua resposta anterior foi reprovada pelo crítico.
Reescreva a resposta ao pedido corrigindo o que o feedback aponta. Use SOMENTE as observações \
como fonte de dados; não invente ids nem números. Você não pode executar ferramentas agora: se \
faltar dado para algo pedido, diga o que não foi possível verificar.
Responda em português, citando os ids (ALT-NNN, INC-NNN).`;

/** Observações do trace, uma por linha: `- ferramenta → resultado` ou `- ferramenta → ERRO: msg`. */
export function observationOf(trace: readonly TraceEvent[]): string {
  const lines = trace.flatMap((e) => {
    if (e.type !== "observation") return [];
    const body =
      e.error !== undefined
        ? `ERRO: ${e.error}`
        : typeof e.result === "string"
          ? e.result
          : JSON.stringify(e.result);
    const line = `${e.tool} → ${body}`;
    return [`- ${line.length <= OBSERVATION_MAX ? line : `${line.slice(0, OBSERVATION_MAX)}…`}`];
  });
  return lines.length > 0 ? lines.join("\n") : "(sem observações: nenhuma ferramenta foi executada)";
}

function critiqueMessage(input: string, result: Pick<RunResult, "answer" | "trace">): string {
  return `Pedido: ${input}\nObservações:\n${observationOf(result.trace)}\nResposta: ${result.answer}`;
}

function regenerateMessage(input: string, trace: readonly TraceEvent[], answer: string, feedback: string): string {
  return (
    `Pedido: ${input}\nObservações:\n${observationOf(trace)}\n` +
    `Resposta reprovada: ${answer}\nFeedback do crítico: ${feedback}`
  );
}

// ---------------------------------------------------------------------------------------------
// Decorador
// ---------------------------------------------------------------------------------------------

/** @throws ZodError se as opções forem inválidas (ex.: maxReflections negativo ou fracionário). */
export function withReflection(strategy: ReasoningStrategy, options: ReflectionOptions): ReasoningStrategy {
  const { model, maxReflections, now = () => performance.now() } = ReflectionOptions.parse(options);
  // functionCalling: o método de saída estruturada já validado com o OpenRouter (001, R6).
  const critic = model.withStructuredOutput(verdictSchema, { name: "verdict", method: "functionCalling" });

  async function critique(
    input: string,
    result: Pick<RunResult, "answer" | "trace">,
    config: RunnableConfig,
  ): Promise<Verdict> {
    const raw = await critic.invoke(
      [
        ["system", CRITIQUE_PROMPT],
        ["user", critiqueMessage(input, result)],
      ],
      config,
    );
    return verdictSchema.parse(raw); // formato inválido = falha, nunca aprovação
  }

  async function regenerate(
    input: string,
    trace: readonly TraceEvent[],
    answer: string,
    feedback: string,
    config: RunnableConfig,
  ): Promise<string> {
    // Sem bindTools: a requisição vai sem ferramentas, então nenhuma ação da base se repete.
    const message = await model.invoke(
      [
        ["system", REGENERATE_PROMPT],
        ["user", regenerateMessage(input, trace, answer, feedback)],
      ],
      config,
    );
    return messageText(message).trim();
  }

  return {
    name: `reflect:${strategy.name}`,

    async run(input, runOptions) {
      const started = now();
      const base = await strategy.run(input, runOptions);

      // Base parou por limite ou erro: a resposta parcial já é determinística, não há o que
      // avaliar nem regenerar (FR-010). Nenhuma chamada extra.
      if (base.stoppedBy !== "answer") {
        return RunResult.parse({ ...base, reflection: { approved: null, regenerations: 0 } });
      }

      // Interrupção (feature 003): o sinal vai na config do crítico e da regeneração, e é checado
      // antes de cada chamada, porque o modelo base do LangChain não recusa um sinal já abortado.
      const signal = runOptions?.signal;
      const counter = new LlmCallCounter();
      const callbacks = [counter, ...(runOptions?.callbacks ?? [])];
      const config: RunnableConfig = { callbacks, ...(signal ? { signal } : {}) };
      const trace: TraceEvent[] = [...base.trace];
      let answer = base.answer;
      let approved: boolean | null = null;
      let regenerations = 0;
      let error: string | undefined;

      try {
        for (;;) {
          approved = null; // até o crítico responder, a resposta atual não foi avaliada
          signal?.throwIfAborted();
          const verdict = await critique(input, { answer, trace: base.trace }, config);
          const feedback = verdict.feedback.trim() || (verdict.approved ? "" : DEFAULT_FEEDBACK);
          trace.push({
            type: "critique",
            text: feedback,
            verdict: verdict.approved ? "aprovada" : "reprovada",
            remainingSteps: [],
          });
          approved = verdict.approved;
          if (approved || regenerations >= maxReflections) break;

          signal?.throwIfAborted();
          answer = await regenerate(input, base.trace, answer, feedback, config);
          regenerations += 1;
          trace.push({ type: "answer", text: answer });
        }
      } catch (e) {
        error = failureMessage(e, signal);
      }

      const stoppedBy: StoppedBy = error === undefined ? "answer" : "error";
      return RunResult.parse({
        answer,
        trace,
        metrics: {
          llmCalls: base.metrics.llmCalls + counter.calls,
          latencyMs: Math.max(0, now() - started),
        },
        stoppedBy,
        ...(error !== undefined ? { error } : {}),
        reflection: { approved, regenerations },
      });
    },
  };
}
