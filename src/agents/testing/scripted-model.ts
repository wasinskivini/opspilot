// Modelo falso roteirizado, só para testes: devolve as mensagens do roteiro em ordem, sem rede.
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessage, AIMessageChunk, type BaseMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";

/** Um passo do roteiro: a resposta, um erro a lançar, ou uma função das mensagens recebidas. */
export type ScriptStep = AIMessage | Error | ((messages: BaseMessage[]) => AIMessage | Error);

export interface ScriptedModelOptions {
  /** Quando o roteiro acaba, repete o último passo (útil para simular um modelo em loop). */
  repeatLast?: boolean;
}

let lastId = 0;

/** Resposta só com texto (sem tool calls). */
export function reply(text: string): AIMessage {
  return new AIMessage(text);
}

/** Resposta com uma ou mais tool calls; `text` vira o pensamento. */
export function callTools(
  calls: Array<[name: string, args: Record<string, unknown>]>,
  text = "",
): AIMessage {
  return new AIMessage({
    content: text,
    tool_calls: calls.map(([name, args]) => ({ id: "pending", name, args, type: "tool_call" as const })),
  });
}

/** Resposta com uma tool call. */
export function callTool(name: string, args: Record<string, unknown>, text = ""): AIMessage {
  return callTools([[name, args]], text);
}

/** Saída estruturada (`withStructuredOutput`, método functionCalling): tool call com o nome do schema. */
export function structured(name: string, args: Record<string, unknown>): AIMessage {
  return callTool(name, args);
}

/** A mesma resposta, com o uso que o provedor informaria. */
export function withUsage(message: AIMessage, promptTokens: number): AIMessage {
  message.usage_metadata = { input_tokens: promptTokens, output_tokens: 1, total_tokens: promptTokens + 1 };
  return message;
}

export class ScriptedModel extends BaseChatModel {
  /** Mensagens recebidas em cada chamada, na ordem. */
  readonly received: BaseMessage[][] = [];
  #index = 0;
  readonly #script: ScriptStep[];
  readonly #options: ScriptedModelOptions;

  constructor(script: ScriptStep[], options: ScriptedModelOptions = {}) {
    super({});
    this.#script = script;
    this.#options = options;
  }

  _llmType(): string {
    return "scripted";
  }

  override bindTools(): this {
    return this;
  }

  get callCount(): number {
    return this.#index;
  }

  async _generate(messages: BaseMessage[], options?: this["ParsedCallOptions"]): Promise<ChatResult> {
    // Como o modelo real (o fetch recusa um sinal abortado): interrompido, não consome o roteiro.
    options?.signal?.throwIfAborted();
    this.received.push(messages);
    const position = this.#index++;
    let step = this.#script[position];
    if (step === undefined) {
      if (!this.#options.repeatLast || this.#script.length === 0) {
        throw new Error(`ScriptedModel: roteiro esgotado na chamada ${position + 1}`);
      }
      step = this.#script[this.#script.length - 1]!;
    }
    const resolved = typeof step === "function" ? step(messages) : step;
    if (resolved instanceof Error) throw resolved;

    // Ids novos a cada chamada: o ToolNode pareia resultado e chamada pelo id. Devolve chunk porque
    // o withStructuredOutput da classe base só aceita AIMessageChunk.
    const message = new AIMessageChunk({
      content: resolved.content,
      tool_calls: (resolved.tool_calls ?? []).map((tc) => ({ ...tc, id: `call_${++lastId}` })),
      ...(resolved.usage_metadata ? { usage_metadata: resolved.usage_metadata } : {}),
    });
    return { generations: [{ message, text: typeof message.content === "string" ? message.content : "" }] };
  }
}
