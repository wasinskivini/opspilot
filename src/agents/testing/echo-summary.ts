// Resumo falso e verificável: o texto anterior seguido dos textos das mensagens recebidas. Assim um teste vê o que
// cada resumo cobriu e que nada foi relido.
import type { BaseMessage } from "@langchain/core/messages";
import { reply, type ScriptStep } from "./scripted-model.ts";

export interface SummaryRequest {
  previous: string | null;
  messages: Array<{ autor: string; texto: string }>;
}

/** O pedido de resumo, lido do texto que o modelo recebe. */
export function readSummaryRequest(messages: readonly BaseMessage[]): SummaryRequest {
  const lines = String(messages.at(-1)!.content).split("\n");
  const previous = lines.find((l) => l.startsWith("Resumo anterior"));
  return {
    previous: previous === undefined ? null : (JSON.parse(previous.slice(previous.indexOf('"'))) as string),
    messages: lines.filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as SummaryRequest["messages"][number]),
  };
}

export const echoSummary: ScriptStep = (received) => {
  const { previous, messages } = readSummaryRequest(received);
  return reply([...(previous === null ? [] : [previous]), ...messages.map((m) => m.texto)].join(" "));
};
