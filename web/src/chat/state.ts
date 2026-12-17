// O estado da conversa, puro (017, data-model.md "ChatState"). Uma ação fora de hora devolve o mesmo objeto: quem chama a API
// (use-chat.ts) só o faz quando o estado mudou.
import type { CallResult, Failure, Pending, Reply } from "../api/client.ts";
import type { Decision, TraceItem } from "../api/schemas.ts";

/** O limite da API, contado sem os espaços das pontas. */
export const MESSAGE_MAX = 4000;

export type { Decision };

interface Entry {
  id: number;
  /** Quando entrou na conversa (ms). */
  at: number;
}
export interface UserItem extends Entry {
  kind: "user";
  text: string;
}
export interface AssistantItem extends Entry {
  kind: "assistant";
  text: string;
  requestId: string;
  trace: TraceItem[];
  partial: boolean;
}
/** Nenhuma transição volta a `pending`: é o que garante uma decisão só por cartão. */
export interface ApprovalItem extends Entry {
  kind: "approval";
  approvalId: string;
  requestId: string;
  action: string;
  args: Record<string, unknown>;
  status: "pending" | "approving" | "denying" | "approved" | "denied" | "unavailable" | "unconfirmed";
  /** A que a pessoa enviou, e quando acionou; `null` só em `pending`. */
  decision: Decision | null;
  decidedAt: number | null;
  /** A recusa da API; `null` fora de `unavailable`. */
  failure: Failure | null;
}
export interface ErrorItem extends Entry {
  kind: "error";
  failure: Failure;
  /** A mensagem enviada; `null` quando o que falhou foi uma decisão. */
  retryText: string | null;
  /** A decisão enviada; `null` quando o que falhou foi uma mensagem. */
  decision: Decision | null;
}
export type Item = UserItem | AssistantItem | ApprovalItem | ErrorItem;

export interface ChatState {
  conversationId: string | null;
  items: readonly Item[];
  /** Só `idle` aceita mensagem; em `approval`, um cartão espera a decisão. */
  phase: "idle" | "waiting" | "approval";
  waitingSince: number | null;
  /** O próximo id; não volta atrás numa conversa nova. */
  nextId: number;
}

export type ChatAction =
  | { type: "send"; text: string; at: number }
  | { type: "decide"; id: number; decision: Decision; at: number }
  | { type: "settle"; result: CallResult; at: number }
  | { type: "reset" };

export const INITIAL: ChatState = { conversationId: null, items: [], phase: "idle", waitingSince: null, nextId: 1 };

export type CheckedMessage = { ok: true; text: string } | { ok: false; problem: "empty" | "too-long"; length: number };

export function checkMessage(raw: string): CheckedMessage {
  const text = raw.trim();
  if (text.length === 0) return { ok: false, problem: "empty", length: 0 };
  if (text.length > MESSAGE_MAX) return { ok: false, problem: "too-long", length: text.length };
  return { ok: true, text };
}

type NewItem = Item extends infer I ? (I extends Item ? Omit<I, "id"> : never) : never;
const add = (state: ChatState, item: NewItem): ChatState => ({
  ...state,
  items: [...state.items, { ...item, id: state.nextId } as Item],
  nextId: state.nextId + 1,
});

export function reduce(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "send": {
      const message = checkMessage(action.text);
      if (state.phase !== "idle" || !message.ok) return state;
      const sent = add(state, { kind: "user", text: message.text, at: action.at });
      return { ...sent, phase: "waiting", waitingSince: action.at };
    }
    case "decide": {
      const card = state.items.find((item) => item.id === action.id);
      if (state.phase !== "approval" || card?.kind !== "approval" || card.status !== "pending") return state;
      const { decision, at } = action;
      const sending = { status: decision === "approve" ? "approving" : "denying", decision, decidedAt: at } as const;
      return { ...update(state, card, sending), phase: "waiting", waitingSince: at };
    }
    case "settle":
      return state.phase === "waiting" ? settle({ ...state, phase: "idle", waitingSince: null }, action.result, action.at) : state;
    case "reset":
      return state.phase === "waiting" ? state : { ...INITIAL, nextId: state.nextId };
  }
}

const update = (state: ChatState, card: ApprovalItem, change: Partial<ApprovalItem>): ChatState => ({
  ...state,
  items: state.items.map((item) => (item === card ? { ...card, ...change } : item)),
});

/** O cartão cuja decisão está em envio; no máximo um. */
export const decidingCard = (state: ChatState): ApprovalItem | undefined =>
  state.items.find((item): item is ApprovalItem => item.kind === "approval" && (item.status === "approving" || item.status === "denying"));

function settle(state: ChatState, result: CallResult, at: number): ChatState {
  const card = decidingCard(state);
  if (card !== undefined) return settleDecision(state, card, result, at);
  if (result.kind !== "failure") return receive(state, result, at);
  const sent = state.items.findLast((item) => item.kind === "user");
  return add(state, { kind: "error", failure: result.failure, retryText: sent?.text ?? null, decision: null, at });
}

function settleDecision(state: ChatState, card: ApprovalItem, result: CallResult, at: number): ChatState {
  if (result.kind !== "failure") {
    return receive(update(state, card, { status: card.decision === "approve" ? "approved" : "denied" }), result, at);
  }
  const { failure } = result;
  // Um 4xx recusa a decisão antes de qualquer execução; no resto, não se sabe se ela valeu.
  if (failure.kind === "api" && failure.status < 500) return update(state, card, { status: "unavailable", failure });
  const unconfirmed = update(state, card, { status: "unconfirmed" });
  return add(unconfirmed, { kind: "error", failure, retryText: null, decision: card.decision, at });
}

function receive(state: ChatState, result: Reply | Pending, at: number): ChatState {
  const { requestId } = result;
  if (result.kind === "reply") {
    const { conversationId, answer: text, trace, partial } = result;
    return add({ ...state, conversationId }, { kind: "assistant", text, requestId, trace, partial, at });
  }
  const { approvalId, action, args } = result;
  const undecided = { status: "pending", decision: null, decidedAt: null, failure: null } as const;
  return add(
    { ...state, phase: "approval", conversationId: result.conversationId ?? state.conversationId },
    { kind: "approval", approvalId, requestId, action, args, ...undecided, at },
  );
}
