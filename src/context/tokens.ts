// Contagem de tokens do contexto (feature 010, contracts/context.md). Funções puras: não conhecem o agente
// nem o HTTP.
import type { LLMResult } from "@langchain/core/outputs";
import { z } from "zod";

/** De onde vem cada texto enviado ao modelo (spec FR-005). */
export const CONTEXT_SOURCES = ["instructions", "tools", "history", "memories", "message", "execution"] as const;
export type ContextSource = (typeof CONTEXT_SOURCES)[number];

const Estimate = z.int().min(0);
/** Tokens estimados por fonte. */
export const ContextBreakdown = z.strictObject({
  instructions: Estimate,
  tools: Estimate,
  history: Estimate,
  memories: Estimate,
  message: Estimate,
  execution: Estimate,
} satisfies Record<ContextSource, typeof Estimate>);
export type ContextBreakdown = z.infer<typeof ContextBreakdown>;

/**
 * Estimativa: 1 token a cada 4 caracteres, arredondado para cima. Em português tende a ficar abaixo do real.
 * Nunca substitui o uso informado pelo provedor.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** O LangChain põe o uso informado pelo provedor na mensagem do modelo. */
const MeteredMessage = z.object({ usage_metadata: z.object({ input_tokens: z.int().min(1) }) });

/**
 * Uso real: os tokens de entrada que o provedor informou na mensagem, ou `null` se ele não informou. Zero conta
 * como não informado, porque nenhuma chamada tem entrada vazia.
 */
export function readMessageTokens(message: unknown): number | null {
  const metered = MeteredMessage.safeParse(message);
  return metered.success ? metered.data.usage_metadata.input_tokens : null;
}

/** A forma do fim de uma chamada que interessa aqui. */
const AnsweredCall = z.object({
  generations: z.tuple([z.tuple([z.object({ message: z.unknown() })]).rest(z.unknown())]).rest(z.unknown()),
});

/** O mesmo uso, lido do fim de uma chamada. */
export function readPromptTokens(output: LLMResult): number | null {
  const call = AnsweredCall.safeParse(output);
  return call.success ? readMessageTokens(call.data.generations[0][0].message) : null;
}
