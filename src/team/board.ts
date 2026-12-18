// O quadro do modo equipe (020, data-model.md "Board"): o estado compartilhado do grafo da equipe durante um pedido, e as
// funções puras que o escrevem em texto para o modelo e montam a resposta parcial. Nada daqui é gravado (FR-004).
import { Annotation } from "@langchain/langgraph";
import type { HandoffTarget, TraceEvent } from "../agents/trace.ts";
import { actionKey, type ActionRecord, type TeamPlan } from "./plan-guard.ts";

export type { ActionRecord } from "./plan-guard.ts";

/** data-model.md "Handoff": uma decisão do supervisor. */
export interface Handoff {
  turn: number;
  to: HandoffTarget;
  brief: string;
  /** Tipo da falha do supervisor; só com `to: "fim"`. */
  failure?: string;
}

const concat = <T>() => ({ reducer: (a: T[], b: T[]) => a.concat(b), default: (): T[] => [] });

/**
 * Cada papel escreve só o seu campo (FR-003): o analista `facts`, o planejador `plan`, o executor `results`, o supervisor
 * `handoffs` e o fechamento `answer`. Nenhum campo tem o nome de um nó (013, research R2).
 */
export const Board = Annotation.Root({
  /** O pedido composto (`buildContext`), inteiro em toda chamada: o medidor de contexto o reconhece (010). */
  input: Annotation<string>(),
  facts: Annotation<string[]>(concat<string>()),
  /** Um plano novo substitui o anterior. */
  plan: Annotation<TeamPlan | null>({ reducer: (_, next) => next, default: () => null }),
  results: Annotation<ActionRecord[]>(concat<ActionRecord>()),
  handoffs: Annotation<Handoff[]>(concat<Handoff>()),
  answer: Annotation<string | undefined>(),
  /** Tipo da falha que encerrou a equipe (supervisor, papel ou fechamento). */
  failure: Annotation<string | undefined>(),
  trace: Annotation<TraceEvent[]>(concat<TraceEvent>()),
});
export type BoardState = typeof Board.State;

/** O que as funções puras leem do quadro. */
export type BoardView = Pick<BoardState, "facts" | "plan" | "results" | "handoffs">;

/** Como no plan-and-execute: um resultado de ferramenta grande não enche o prompt. */
export const DETAIL_MAX = 4000;
const clip = (text: string, max = DETAIL_MAX) => (text.length <= max ? text : `${text.slice(0, max)}…`);
const section = (title: string, lines: string[]) => [`${title}:`, ...(lines.length === 0 ? ["(nenhum)"] : lines)].join("\n");

const recordName = ({ action, target }: ActionRecord): string =>
  action === null || target === null ? "executor" : actionKey({ action, target });

function planLines(plan: TeamPlan | null): string[] {
  if (plan === null) return [];
  const actions = plan.actions.length === 0 ? ["(sem ações)"] : plan.actions.map((a, i) => `${i + 1}. ${actionKey(a)}: ${a.reason}`);
  return [...actions, `Justificativa: ${plan.rationale}`];
}

const handoffLine = ({ turn, to, brief, failure }: Handoff): string =>
  failure !== undefined ? `${turn}. ${to} (falha do supervisor: ${failure})` : `${turn}. ${to}: ${brief}`;

/** Pura. O quadro em seções fixas, para o supervisor, os papéis e o fechamento. */
export function renderBoard({ facts, plan, results, handoffs }: BoardView): string {
  return [
    section("Fatos", facts.map((fact) => `- ${clip(fact)}`)),
    section("Plano", planLines(plan)),
    section("Resultados das ações", results.map((r) => `- ${recordName(r)} → ${r.outcome}: ${clip(r.detail)}`)),
    section("Passagens", handoffs.map(handoffLine)),
  ].join("\n\n");
}

/** O id do incidente ou o código do erro, quando o detalhe é a saída de uma ferramenta. */
function detailSummary(detail: string): { id?: string; code?: string } {
  try {
    const parsed = JSON.parse(detail) as { incident?: { id?: unknown }; error?: { code?: unknown } };
    return {
      ...(typeof parsed.incident?.id === "string" ? { id: parsed.incident.id } : {}),
      ...(typeof parsed.error?.code === "string" ? { code: parsed.error.code } : {}),
    };
  } catch {
    return {};
  }
}

function recordText(record: ActionRecord): string {
  const { id, code } = detailSummary(record.detail);
  const outcome =
    record.outcome === "done"
      ? `feita${id === undefined ? "" : ` (${id})`}`
      : record.outcome === "failed"
        ? `falhou${code === undefined ? "" : ` (${code})`}`
        : `recusada (${record.detail})`;
  return `${recordName(record)}: ${outcome}`;
}

/**
 * Pura. A resposta parcial do teto e das falhas, sem chamar o modelo (data-model.md "RunResult da equipe"): as ações, com os
 * ids; sem ações, os fatos; sem nada, que nenhuma ferramenta rodou.
 */
export function partialFromBoard(header: string, { facts, results }: BoardView): string {
  if (results.length > 0) return `${header} Ações: ${results.map(recordText).join("; ")}.`;
  if (facts.length > 0) return `${header} Fatos levantados: ${clip(facts.join(" "), 1000)}`;
  return `${header} Nenhuma ferramenta foi executada.`;
}
