// Contrato comum das estratégias de raciocínio (contracts/reasoning-strategy.md).
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { StructuredToolInterface } from "@langchain/core/tools";
import { z } from "zod";
import { partialAnswer, TraceEvent } from "./trace.ts";

export const DEFAULT_MAX_ITERATIONS = 10;

export const RunOptions = z.object({
  maxIterations: z.number().int().min(1).default(DEFAULT_MAX_ITERATIONS),
  /**
   * Interrupção (feature 003): abortado, nenhuma nova chamada ao modelo nem ação nas ferramentas
   * começa, e o `run` termina com `stoppedBy: "error"` e `error: INTERRUPTED`, sem lançar.
   */
  signal: z.instanceof(AbortSignal).optional(),
  /**
   * Observadores (feature 010): a estratégia e a reflexão os repassam a todas as suas chamadas ao modelo.
   * Não mudam o resultado, nem quando falham.
   */
  callbacks: z.array(z.instanceof(BaseCallbackHandler)).optional(),
});
export type RunOptions = z.input<typeof RunOptions>;

/** Erro de uma execução interrompida pelo sinal (prazo esgotado ou cliente desconectado). */
export const INTERRUPTED = "execução interrompida";

export const Metrics = z.object({
  llmCalls: z.number().int().min(0),
  latencyMs: z.number().min(0),
});
export type Metrics = z.infer<typeof Metrics>;

export const StoppedBy = z.enum(["answer", "iteration-limit", "error"]);
export type StoppedBy = z.infer<typeof StoppedBy>;

/** Preenchido só pelas estratégias refletidas (feature 002, data-model.md RunResult.reflection). */
export const Reflection = z.object({
  /** true: aprovada; false: reprovada; null: não avaliada. */
  approved: z.boolean().nullable(),
  regenerations: z.number().int().min(0),
});
export type Reflection = z.infer<typeof Reflection>;

export const RunResult = z.object({
  answer: z.string(),
  trace: z.array(TraceEvent),
  metrics: Metrics,
  stoppedBy: StoppedBy,
  error: z.string().optional(),
  reflection: Reflection.optional(),
});
export type RunResult = z.infer<typeof RunResult>;

export interface ReasoningStrategy {
  readonly name: string;
  /** Nunca lança por falha do modelo, de ferramenta ou por limite (ver o contrato). */
  run(input: string, options?: RunOptions): Promise<RunResult>;
}

/** Dependências injetadas em toda estratégia (constituição VI). */
export interface StrategyDeps {
  model: BaseChatModel;
  tools: StructuredToolInterface[];
  /** Relógio para a latência, em ms. Padrão: `performance.now`. */
  now?: () => number;
}

/**
 * Conta as chamadas ao modelo. O callback dispara no início de cada chamada, então as que falham
 * também contam (FR-005). `awaitHandlers` garante a contagem antes do fim da execução.
 */
export class LlmCallCounter extends BaseCallbackHandler {
  name = "llm-call-counter";
  calls = 0;

  constructor() {
    super();
    this.awaitHandlers = true;
  }

  handleChatModelStart(): void {
    this.calls += 1;
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Mensagem da falha: com o sinal abortado, a causa é a interrupção, não o AbortError interno. */
export function failureMessage(error: unknown, signal: AbortSignal | undefined): string {
  return signal?.aborted ? INTERRUPTED : errorMessage(error);
}

/**
 * Monta o resultado final. Execuções interrompidas (limite ou erro) ganham uma resposta parcial
 * determinística e terminam com um evento `answer`, sem chamada extra ao modelo.
 */
export function finishRun(args: {
  trace: TraceEvent[];
  answer: string | null;
  stoppedBy: StoppedBy;
  /** Descrição do limite para a resposta parcial, ex.: "limite de 10 iterações". */
  limit: string;
  llmCalls: number;
  latencyMs: number;
  error?: string;
}): RunResult {
  const { trace, stoppedBy, limit, error } = args;
  let answer = args.answer ?? "";
  const events = [...trace];

  if (stoppedBy === "iteration-limit") {
    answer = partialAnswer(`Resposta parcial: ${limit} atingido.`, trace);
  } else if (stoppedBy === "error") {
    answer = partialAnswer(`Resposta parcial: a execução falhou (${error ?? "erro desconhecido"}).`, trace);
  }
  if (events.at(-1)?.type !== "answer") events.push({ type: "answer", text: answer });

  return RunResult.parse({
    answer,
    trace: events,
    metrics: { llmCalls: args.llmCalls, latencyMs: Math.max(0, args.latencyMs) },
    stoppedBy,
    ...(error !== undefined ? { error } : {}),
  });
}
