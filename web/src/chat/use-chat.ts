// Liga o estado puro à API. O estado vive numa ref: dois cliques no mesmo instante veem o resultado do primeiro, e a chamada só
// acontece quando a ação mudou o estado (017, research R7).
import { useCallback, useRef, useState } from "react";
import type { CallResult, Client } from "../api/client.ts";
import { INITIAL, reduce, type ApprovalItem, type ChatAction, type ChatState, type Decision } from "./state.ts";

export interface Chat {
  state: ChatState;
  /** Devolve se a mensagem foi enviada. */
  send(text: string): boolean;
  /** Devolve se a decisão foi enviada. */
  decide(card: ApprovalItem, decision: Decision): boolean;
  /** Devolve se a conversa foi reiniciada. */
  reset(): boolean;
}

export function useChat(client: Client, now: () => number): Chat {
  const current = useRef(INITIAL);
  const [state, setState] = useState(INITIAL);

  const apply = useCallback((action: ChatAction): boolean => {
    const next = reduce(current.current, action);
    if (next === current.current) return false;
    current.current = next;
    setState(next);
    return true;
  }, []);

  const settle = (call: Promise<CallResult>) => void call.then((result) => apply({ type: "settle", result, at: now() }));

  const send = (text: string): boolean => {
    if (!apply({ type: "send", text, at: now() })) return false;
    const { conversationId } = current.current;
    settle(client.sendMessage(text.trim(), conversationId));
    return true;
  };

  const decide = ({ id, approvalId }: ApprovalItem, decision: Decision): boolean => {
    if (!apply({ type: "decide", id, decision, at: now() })) return false;
    settle(client.decide(approvalId, decision));
    return true;
  };

  return { state, send, decide, reset: () => apply({ type: "reset" }) };
}
