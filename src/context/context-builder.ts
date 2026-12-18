// Contexto do /chat com teto por seção (feature 012, contracts/context-builder.md): o único lugar que monta o texto
// entregue às estratégias. Funções puras: quem busca o resumo, as mensagens e os fatos é o `runChat`. As instruções do
// sistema variam a cada chamada e ficam nas estratégias: não passam por aqui, e por isso nunca são cortadas.
import { z } from "zod";
import type { ConversationMessage, RecalledMemory } from "../domain/schemas.ts";
import { clipStart } from "./clip.ts";
import { composeInput, composeWithMemories } from "./compose.ts";
import { estimateTokens } from "./tokens.ts";

const Ceiling = z.int().min(0);
/** Teto do conteúdo de cada seção, em tokens estimados. Zero remove a seção. */
export const ContextBudget = z.strictObject({
  /** O resumo nunca é cortado aqui: já é guardado com no máximo 200. Acima de zero, vai inteiro. */
  summary: Ceiling,
  /** As mensagens recentes. */
  history: Ceiling,
  memories: Ceiling,
});
export type ContextBudget = z.infer<typeof ContextBudget>;
export type SectionName = keyof ContextBudget;

export const DEFAULT_CONTEXT_BUDGET: Readonly<ContextBudget> = Object.freeze({ summary: 200, history: 1200, memories: 300 });

/** O que ficou de fora de um pedido por orçamento. Só números: nunca textos nem ids. */
export const ContextCuts = z.strictObject({
  /** Mensagens cortadas, no todo ou em parte. */
  messages: z.int().min(0),
  memories: z.int().min(0),
  /** O resumo ficou de fora, por teto zero. */
  summary: z.boolean(),
});
export type ContextCuts = z.infer<typeof ContextCuts>;

export interface BuildInput {
  summary: string | null;
  /** Da mais antiga para a mais nova. */
  messages: readonly ConversationMessage[];
  facts: readonly RecalledMemory[];
  /** A mensagem atual: nunca é cortada. */
  message: string;
  /**
   * Quem pede e o que pode, pelo canal (o A2A, 021, research R6). Vai no começo da seção da mensagem, nunca é cortado e não
   * é gravado na conversa.
   */
  preface?: string | undefined;
}

export interface SectionUsage {
  budget: number;
  /** Do que ficou, só o conteúdo: sem rótulos nem regras. */
  tokens: number;
  /** Itens que ficaram, inclusive o cortado em parte. */
  sent: number;
  /** Itens cortados, no todo ou em parte. */
  cut: number;
}

/** Invariante: `memories + history + message === text`. */
export interface BuildContext {
  /** O texto exato entregue à estratégia. */
  text: string;
  memories: string;
  /** Inclui o resumo. */
  history: string;
  message: string;
  breakdown: Record<SectionName, SectionUsage>;
}

// ---------------------------------------------------------------------------------------------
// Regras de corte: o que fica de uma seção, dado um teto acima de zero
// ---------------------------------------------------------------------------------------------

type CutRule<T> = (items: readonly T[], budget: number) => readonly T[];

const never: CutRule<string> = (items) => items;

/** Ficam as mais novas que cabem, sem buracos. Se nem a última couber, o começo dela. */
const oldestFirst: CutRule<ConversationMessage> = (messages, budget) => {
  const last = messages.at(-1);
  if (last === undefined) return [];
  let from = messages.length;
  let used = 0;
  while (from > 0 && (used += estimateTokens(messages[from - 1]!.content)) <= budget) from--;
  return from === messages.length ? [{ ...last, content: clipStart(last.content, budget) }] : messages.slice(from);
};

/** Ficam os mais próximos da mensagem que cabem, na ordem em que vieram. Em empate, o mais novo tem preferência. */
const lowestScoreFirst: CutRule<RecalledMemory> = (facts, budget) => {
  const closest = facts.toSorted(
    (a, b) =>
      b.score - a.score ||
      b.createdAt.localeCompare(a.createdAt) ||
      b.id.localeCompare(a.id, undefined, { numeric: true }),
  );
  const kept = new Set<RecalledMemory>();
  let used = 0;
  for (const fact of closest) {
    if ((used += estimateTokens(fact.fact)) > budget) break;
    kept.add(fact);
  }
  return facts.filter((fact) => kept.has(fact));
};

// ---------------------------------------------------------------------------------------------
// Montagem
// ---------------------------------------------------------------------------------------------

interface Section<T> {
  items: readonly T[];
  /** O texto que conta no teto. */
  content: (item: T) => string;
  budget: number;
  cut: CutRule<T>;
}

/** Aplica o teto e a regra de corte da seção. */
function fitToBudget<T>({ items, content, budget, cut }: Section<T>): { items: readonly T[]; usage: SectionUsage } {
  const kept = budget === 0 ? [] : cut(items, budget);
  const usage = {
    budget,
    tokens: kept.reduce((sum, item) => sum + estimateTokens(content(item)), 0),
    sent: kept.length,
    cut: items.length - kept.filter((item) => items.includes(item)).length,
  };
  return { items: kept, usage };
}

/** Cada seção é cortada só pelo próprio teto: a folga de uma não passa para outra. */
export function buildContext({ summary, messages, facts, message: own, preface }: BuildInput, budget: ContextBudget): BuildContext {
  const message = preface === undefined ? own : `${preface}\n\n${own}`;
  const fitted = {
    summary: fitToBudget({ items: summary === null ? [] : [summary], content: (s) => s, budget: budget.summary, cut: never }),
    history: fitToBudget({ items: messages, content: (m) => m.content, budget: budget.history, cut: oldestFirst }),
    memories: fitToBudget({ items: facts, content: (f) => f.fact, budget: budget.memories, cut: lowestScoreFirst }),
  };

  const request = composeInput(fitted.history.items, message, fitted.summary.items[0] ?? null);
  const text = composeWithMemories(fitted.memories.items, request);
  return {
    text,
    memories: text.slice(0, text.length - request.length),
    history: request.slice(0, request.length - message.length),
    message,
    breakdown: { summary: fitted.summary.usage, history: fitted.history.usage, memories: fitted.memories.usage },
  };
}

/** Os cortes, como saem em `metrics.contextCuts`. */
export function cutsOf({ breakdown }: Pick<BuildContext, "breakdown">): ContextCuts {
  return { messages: breakdown.history.cut, memories: breakdown.memories.cut, summary: breakdown.summary.cut > 0 };
}
