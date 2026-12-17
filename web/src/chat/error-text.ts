// De uma falha ao que a tela diz e oferece (contracts/web-ui.md, "Erros"). Pura. Decide pelo código, nunca pela mensagem da API.
import type { ApiFailure, Failure } from "../api/client.ts";
import { MESSAGE_MAX, type Decision } from "./state.ts";

/** `reasoning` só numa falha com registro: um pedido recusado (4xx) não tem. Nenhuma delas reenvia sozinha; `restart` é um envio pedido pela pessoa. */
export type ErrorAction = "edit" | "restart" | "reasoning" | "settings";

export interface ErrorText {
  title: string;
  details: string[];
  /** Da mais útil para a menos. */
  actions: ErrorAction[];
}

export interface ErrorContext {
  /** A origem desta página, que a API precisa permitir. */
  origin: string;
  /** Presente quando o que falhou foi uma decisão. */
  decision: Decision | null;
}

/** O que se sabe do efeito de um pedido que não terminou. Ao negar, não há dúvida a levantar: sem aprovação, nada é executado. */
const EFFECT = {
  message: "Alguma ação pode ter sido executada antes disso. Confira antes de repetir.",
  approve: "A ação aprovada pode ter sido executada. Confira antes de pedir de novo.",
  deny: "A negativa não foi confirmada. Nada é executado sem aprovação.",
};

export function describeFailure(failure: Failure, { origin, decision }: ErrorContext): ErrorText {
  const effect = EFFECT[decision ?? "message"];
  switch (failure.kind) {
    case "unreachable":
      return {
        title: "A API não respondeu",
        details: [
          `Endereço usado: ${failure.url}.`,
          decision === null ? "Não dá para saber se o pedido foi executado." : effect,
          "Confira se a API está no ar.",
          `Confira se ela permite esta página: ${origin} precisa estar em OPSPILOT_CORS_ORIGINS.`,
          "Se o navegador pediu acesso à rede local, permita.",
        ],
        actions: ["settings", "edit"],
      };
    case "unexpected":
      return {
        title: "Este endereço não respondeu como o OpsPilot",
        details: [
          `${failure.url} respondeu com o status ${failure.status}, fora do formato esperado. Confira a URL da API.`,
          ...(decision === null ? [] : [effect]),
        ],
        actions: ["settings", "edit"],
      };
    case "api":
      return describeApi(failure, decision, effect);
  }
}

function describeApi(
  { status, code, message, issues = [], toolsExecuted, timeoutSeconds }: ApiFailure,
  decision: Decision | null,
  effect: string,
): ErrorText {
  switch (code) {
    case "INVALID_BODY":
    case "INVALID_QUERY":
      return {
        title: "A API recusou o pedido",
        details: issues.length > 0 ? issues.map(({ path, message }) => (path ? `${path}: ${message}` : message)) : [message],
        actions: ["edit"],
      };
    case "PAYLOAD_TOO_LARGE":
      return {
        title: "A mensagem é longa demais",
        details: [`O limite é de ${MESSAGE_MAX} caracteres. Encurte a mensagem e envie de novo.`],
        actions: ["edit"],
      };
    case "CONVERSATION_NOT_FOUND":
      return {
        title: "O servidor não conhece mais esta conversa",
        details: ["A mensagem não foi processada. Ela pode seguir numa conversa nova, sem o contexto desta."],
        actions: ["restart"],
      };
    case "MODEL_UNAVAILABLE":
      return {
        title: "Nenhum modelo respondeu",
        details: decision === null ? [executed(toolsExecuted)] : [effect, ...listed(toolsExecuted)],
        actions: ["reasoning", "edit"],
      };
    case "TIMEOUT":
      return {
        title: "O pedido passou do prazo",
        details: [`A execução foi interrompida${timeoutSeconds === undefined ? "" : ` depois de ${timeoutSeconds} s`}.`, effect],
        actions: ["reasoning", "edit"],
      };
    case "INTERNAL":
      return { title: "O servidor falhou", details: ["O pedido parou no meio.", effect], actions: ["reasoning", "edit"] };
    default:
      return { title: "O pedido não foi concluído", details: decision === null ? [message] : [message, effect], actions: status < 500 ? ["edit"] : ["reasoning", "edit"] };
  }
}

function executed(tools: string[] | undefined): string {
  if (tools === undefined) return "Tente de novo em instantes.";
  if (tools.length === 0) return "Nenhuma ação foi executada. Tente de novo em instantes.";
  return `${listed(tools)[0]} O efeito continua valendo. Confira antes de repetir.`;
}

const listed = (tools: string[] = []): string[] =>
  tools.length === 0 ? [] : [`Antes da falha, o copiloto executou: ${tools.join(", ")}.`];
