// Medidor de contexto de um pedido (feature 010, contracts/context.md): observa as chamadas ao modelo sem mudar
// nada do que é enviado. Um medidor por pedido: pedidos simultâneos e o aprendizado ficam de fora.
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import type { Serialized } from "@langchain/core/load/serializable";
import type { AIMessage, BaseMessage } from "@langchain/core/messages";
import type { LLMResult } from "@langchain/core/outputs";
import type { StructuredToolInterface } from "@langchain/core/tools";
import type { BuildContext } from "../context/context-builder.ts";
import {
  CONTEXT_SOURCES,
  estimateTokens,
  readPromptTokens,
  type ContextBreakdown,
  type ContextSource,
} from "../context/tokens.ts";
import { describeTools } from "./prompts.ts";
import { messageText } from "./trace.ts";

/** O que reconhecer nos textos enviados. Invariante: `memories + history + message === composed`. */
export interface ContextParts {
  /** O texto exato entregue à estratégia. */
  composed: string;
  memories: string;
  history: string;
  message: string;
  /** A lista de ferramentas que o plan-and-execute escreve nos prompts. */
  toolList: string;
}

/** As partes do contexto montado, que já vêm separadas. O resumo conta como histórico. */
export function contextParts(
  { text, memories, history, message }: BuildContext,
  tools: readonly StructuredToolInterface[],
): ContextParts {
  return { composed: text, memories, history, message, toolList: describeTools(tools) };
}

const bySource = <T>(value: (source: ContextSource) => T) =>
  Object.fromEntries(CONTEXT_SOURCES.map((source) => [source, value(source)])) as Record<ContextSource, T>;

/** `text` sem a primeira ocorrência de `part`, ou `undefined` se ela não estiver lá. */
function without(text: string, part: string): string | undefined {
  const at = part === "" ? -1 : text.indexOf(part);
  return at < 0 ? undefined : text.slice(0, at) + text.slice(at + part.length);
}

/**
 * Pura. Os textos de uma chamada ao modelo, cada um em exatamente uma fonte. `tools` são as definições enviadas
 * junto: ferramentas e formatos de resposta. Papéis e ids de chamada ficam de fora.
 */
export function splitContext(
  messages: readonly BaseMessage[],
  tools: unknown,
  parts: ContextParts,
): Record<ContextSource, string> {
  const sources = bySource(() => "");
  if (Array.isArray(tools) && tools.length > 0) sources.tools += JSON.stringify(tools);

  for (const message of messages) {
    const text = messageText(message);
    const type = message.getType();
    if (type === "system") {
      const instructions = without(text, parts.toolList);
      if (instructions !== undefined) sources.tools += parts.toolList;
      sources.instructions += instructions ?? text;
    } else if (type === "human") {
      // O pedido composto é achado inteiro: uma mensagem que imita os marcadores não muda a divisão.
      const around = without(text, parts.composed);
      if (around !== undefined) {
        sources.memories += parts.memories;
        sources.history += parts.history;
        sources.message += parts.message;
      }
      sources.execution += around ?? text;
    } else {
      sources.execution += text;
      for (const call of (message as Partial<AIMessage>).tool_calls ?? []) {
        sources.execution += call.name + JSON.stringify(call.args);
      }
    }
  }
  return sources;
}

export interface ContextTotal {
  /** Real: soma do que o provedor informou. `null` se alguma resposta não informou, ou se não houve resposta. */
  promptTokens: number | null;
  /** Estimativa por fonte, nas mesmas chamadas. */
  contextBreakdown: ContextBreakdown;
}

export class ContextMeter extends BaseCallbackHandler {
  name = "context-meter";
  readonly #parts: ContextParts;
  /** Chamadas sem resposta ainda, pelo id. As que falham ficam aqui e não contam. */
  readonly #open = new Map<string, ContextBreakdown>();
  readonly #answered: Array<{ promptTokens: number | null; estimate: ContextBreakdown | undefined }> = [];

  constructor(parts: ContextParts) {
    super();
    this.awaitHandlers = true; // como o LlmCallCounter: tudo contado antes do fim da execução
    this.#parts = parts;
  }

  override handleChatModelStart(
    _model: Serialized,
    [messages = []]: BaseMessage[][],
    runId: string,
    _parentRunId?: string,
    extra?: Record<string, unknown>,
  ): void {
    const { tools } = (extra?.invocation_params ?? {}) as { tools?: unknown };
    const sources = splitContext(messages, tools, this.#parts);
    this.#open.set(runId, bySource((source) => estimateTokens(sources[source])));
  }

  override handleLLMEnd(output: LLMResult, runId: string): void {
    this.#answered.push({ promptTokens: readPromptTokens(output), estimate: this.#open.get(runId) });
    this.#open.delete(runId);
  }

  total(): ContextTotal {
    const known = this.#answered.flatMap(({ promptTokens }) => promptTokens ?? []);
    const complete = known.length > 0 && known.length === this.#answered.length;
    const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
    return {
      promptTokens: complete ? sum(known) : null,
      contextBreakdown: bySource((source) => sum(this.#answered.map(({ estimate }) => estimate?.[source] ?? 0))),
    };
  }
}
