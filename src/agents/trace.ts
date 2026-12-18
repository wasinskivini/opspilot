// Trace tipado das estratégias e sua formatação legível (contracts/cli.md). Tudo puro.
import type { AIMessage, BaseMessage, ToolMessage } from "@langchain/core/messages";
import { z } from "zod";
import type { RunResult } from "./strategy.ts";

/** Decisão do replanner do plan-and-execute após cada passo. */
export const ReplanDecision = z.enum(["seguir", "ajustar", "encerrar"]);
export type ReplanDecision = z.infer<typeof ReplanDecision>;

/** Veredito do crítico da camada de reflexão (feature 002). */
export const ReflectionVerdict = z.enum(["aprovada", "reprovada"]);
export type ReflectionVerdict = z.infer<typeof ReflectionVerdict>;

/** Destinos de uma passagem do supervisor do modo equipe (feature 020): os três papéis, ou o encerramento. */
export const HandoffTarget = z.enum(["analista", "planejador", "executor", "fim"]);
export type HandoffTarget = z.infer<typeof HandoffTarget>;

/** No máximo 8 passagens por pedido (020, MAX_HANDOFFS). */
const HANDOFF_TURN_MAX = 8;

/**
 * Uma decisão do supervisor do modo equipe (020, data-model.md "HandoffEvent"). `failure` é o tipo da falha do supervisor,
 * nunca a mensagem, e só vem com `to: "fim"`; `brief` vazio só com `failure`. O refinamento sobrevive ao `extend` do
 * `ChatTraceEvent` (src/graph/trace.ts).
 */
const HandoffEvent = z
  .object({
    type: z.literal("handoff"),
    turn: z.int().min(1).max(HANDOFF_TURN_MAX),
    to: HandoffTarget,
    brief: z.string(),
    failure: z.string().min(1).optional(),
  })
  .superRefine((event, ctx) => {
    if (event.failure !== undefined && event.to !== "fim") {
      ctx.addIssue({ code: "custom", path: ["failure"], message: "failure vem só com to fim" });
    }
    if (event.brief === "" && event.failure === undefined) {
      ctx.addIssue({ code: "custom", path: ["brief"], message: "brief vazio só com failure" });
    }
  });

export const TraceEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("thought"), text: z.string() }),
  z.object({ type: z.literal("action"), tool: z.string(), args: z.record(z.string(), z.unknown()) }),
  z.object({
    type: z.literal("observation"),
    tool: z.string(),
    result: z.unknown().optional(),
    error: z.string().optional(),
  }),
  z.object({ type: z.literal("plan"), steps: z.array(z.string()) }),
  z.object({
    type: z.literal("critique"),
    text: z.string(),
    /** Só nas críticas do replanner do plan-and-execute. */
    decision: ReplanDecision.optional(),
    /** Só nas críticas da reflexão; nelas `text` é o feedback e `remainingSteps` fica `[]`. */
    verdict: ReflectionVerdict.optional(),
    remainingSteps: z.array(z.string()),
  }),
  z.object({ type: z.literal("answer"), text: z.string() }),
  HandoffEvent,
]);
export type TraceEvent = z.infer<typeof TraceEvent>;

const TYPE_WIDTH = 11;
const OBSERVATION_MAX = 200;

// ---------------------------------------------------------------------------------------------
// Mensagens do LangChain → eventos
// ---------------------------------------------------------------------------------------------

/** Texto de uma mensagem, juntando os blocos de texto quando o conteúdo vem em partes. */
export function messageText(message: BaseMessage): string {
  const { content } = message;
  if (typeof content === "string") return content;
  return content
    .map((block) => (block.type === "text" && "text" in block ? String(block.text) : ""))
    .join("");
}

const isAI = (m: BaseMessage): m is AIMessage => m.getType() === "ai";
const isTool = (m: BaseMessage): m is ToolMessage => m.getType() === "tool";

/** Observação a partir do resultado de uma ferramenta (JSON, erro de domínio ou erro do ToolNode). */
export function toolMessageToEvent(message: ToolMessage, toolName?: string): TraceEvent {
  const tool = message.name ?? toolName ?? "desconhecida";
  const text = messageText(message);
  if (message.status === "error") return { type: "observation", tool, error: text };

  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // resultado em texto puro: fica como string
  }
  const domainError = DomainErrorPayload.safeParse(parsed);
  if (domainError.success) {
    const { code, message: msg } = domainError.data.error;
    return { type: "observation", tool, error: `${code}: ${msg}` };
  }
  return { type: "observation", tool, result: parsed };
}

const DomainErrorPayload = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

/**
 * Converte as mensagens de uma execução ReAct em trace. Uma mensagem de IA sem tool calls é a
 * resposta. Cada `action` vem seguida da sua `observation` (pareadas pelo id da chamada).
 */
export function toTrace(messages: readonly BaseMessage[]): TraceEvent[] {
  const results = new Map<string, ToolMessage>();
  for (const m of messages) if (isTool(m)) results.set(m.tool_call_id, m);

  const consumed = new Set<string>();
  const trace: TraceEvent[] = [];
  for (const m of messages) {
    if (isAI(m)) {
      const text = messageText(m).trim();
      const calls = m.tool_calls ?? [];
      if (calls.length === 0) {
        trace.push({ type: "answer", text });
        continue;
      }
      if (text) trace.push({ type: "thought", text });
      for (const call of calls) {
        trace.push({ type: "action", tool: call.name, args: call.args });
        const result = call.id ? results.get(call.id) : undefined;
        if (result) {
          trace.push(toolMessageToEvent(result, call.name));
          consumed.add(result.tool_call_id);
        }
      }
    } else if (isTool(m) && !consumed.has(m.tool_call_id)) {
      trace.push(toolMessageToEvent(m));
    }
  }
  return trace;
}

/** Texto da última mensagem de IA, ou "" se não houver. */
export function lastText(messages: readonly BaseMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (isAI(m)) return messageText(m).trim();
  }
  return "";
}

/**
 * Resposta parcial determinística (sem chamar o modelo), usada quando a execução para por
 * limite ou por erro.
 */
export function partialAnswer(header: string, trace: readonly TraceEvent[]): string {
  const tools = [...new Set(trace.flatMap((e) => (e.type === "action" ? [e.tool] : [])))];
  if (tools.length === 0) return `${header} Nenhuma ferramenta foi executada.`;
  const last = trace.findLast((e) => e.type === "observation");
  const lastObservation = last ? ` Última observação: ${observationBody(last)}` : "";
  return `${header} Ferramentas executadas: ${tools.join(", ")}.${lastObservation}`;
}

// ---------------------------------------------------------------------------------------------
// Formatação
// ---------------------------------------------------------------------------------------------

const oneLine = (text: string): string => text.replace(/\s*\n\s*/g, " ").trim();

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function observationBody(event: Extract<TraceEvent, { type: "observation" }>): string {
  const body =
    event.error !== undefined
      ? `ERRO: ${event.error}`
      : typeof event.result === "string"
        ? event.result
        : JSON.stringify(event.result);
  return truncate(oneLine(`${event.tool} → ${body}`), OBSERVATION_MAX);
}

function eventBody(event: TraceEvent): string {
  switch (event.type) {
    case "thought":
    case "answer":
      return oneLine(event.text);
    case "action":
      return `${event.tool} ${JSON.stringify(event.args)}`;
    case "observation":
      return observationBody(event);
    case "plan":
      return event.steps.length === 0
        ? "(sem passos)"
        : event.steps.map((step, i) => `${i + 1}) ${oneLine(step)}`).join(" ");
    case "critique": {
      if (event.verdict) return event.text ? `${event.verdict}: ${oneLine(event.text)}` : event.verdict;
      const decision = event.decision ? `${event.decision}: ` : "";
      return `${decision}${oneLine(event.text)} (restam ${event.remainingSteps.length} passos)`;
    }
    case "handoff": {
      const head = `${event.turn} → ${event.to}`;
      return event.failure !== undefined ? `${head} (falha do supervisor: ${event.failure})` : `${head}: ${oneLine(event.brief)}`;
    }
  }
}

/** Uma linha por evento: `[NN] tipo        | conteúdo`. */
export function formatTrace(events: readonly TraceEvent[]): string {
  return events
    .map((event, i) => {
      const n = String(i + 1).padStart(2, "0");
      return `[${n}] ${event.type.padEnd(TYPE_WIDTH)} | ${eventBody(event)}`;
    })
    .join("\n");
}

export function formatMetrics(result: Pick<RunResult, "metrics" | "stoppedBy" | "reflection">): string {
  const { llmCalls, latencyMs } = result.metrics;
  const line = `metrics | llmCalls=${llmCalls} latencyMs=${Math.round(latencyMs)} stoppedBy=${result.stoppedBy}`;
  if (!result.reflection) return line;
  const { approved, regenerations } = result.reflection;
  return `${line} approved=${approvedLabel(approved)} regenerations=${regenerations}`;
}

/** yes / no / - (não avaliada). */
export const approvedLabel = (approved: boolean | null): string =>
  approved === null ? "-" : approved ? "yes" : "no";
