import { useEffect, useRef, type ReactNode } from "react";
import type { TraceResult } from "../api/client.ts";
import type { ApprovalItem, Decision, Item } from "../chat/state.ts";
import { Answer } from "./Answer.tsx";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { EntryTime } from "./EntryTime.tsx";
import { ErrorNotice, type ErrorHandlers } from "./ErrorNotice.tsx";
import { Reasoning } from "./Reasoning.tsx";

const EXAMPLES = ["O que está disparando agora?", "Qual alerta devo tratar primeiro?", "O que diz o runbook do checkout-api?"];

export function EmptyConversation({ onPick }: { onPick: (text: string) => void }) {
  return (
    <section className="empty" aria-labelledby="empty-title">
      <h2 id="empty-title">O que está acontecendo no plantão?</h2>
      <p>
        Pergunte sobre alertas, incidentes e runbooks, ou peça para abrir ou resolver um incidente. O copiloto executa o que você
        pedir na hora.
      </p>
      <ul aria-label="Exemplos" className="examples">
        {EXAMPLES.map((text) => (
          <li key={text}>
            <button type="button" onClick={() => onPick(text)}>
              {text}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface ConversationProps {
  items: readonly Item[];
  onDecide: (card: ApprovalItem, decision: Decision) => void;
  errorHandlers: ErrorHandlers;
  loadRequest: (requestId: string) => Promise<TraceResult>;
}

/** O diário do plantão: cada entrada ao lado do seu horário. A região existe desde o início, para o que entrar ser anunciado. */
export function Conversation({ items, ...handlers }: ConversationProps) {
  const last = useRef<HTMLLIElement>(null);
  useEffect(() => {
    last.current?.scrollIntoView({ block: "start" }); // sem retornar: em alguns navegadores, é uma Promise
  }, [items.length]);
  return (
    <div role="log" aria-label="Conversa">
      {items.length > 0 && (
        <ol className="entries">
          {items.map((item, i) => (
            <li key={item.id} ref={i === items.length - 1 ? last : null} className={`entry entry-${item.kind}`}>
              <EntryTime at={item.at} />
              <div className="entry-body">{content(item, handlers)}</div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function content(item: Item, { onDecide, errorHandlers, loadRequest }: Omit<ConversationProps, "items">): ReactNode {
  switch (item.kind) {
    case "user":
      return (
        <>
          <p className="author">Você</p>
          <p className="prose">{item.text}</p>
        </>
      );
    case "assistant":
      return (
        <>
          <p className="author">Copiloto</p>
          {item.partial && <p className="partial">Resposta parcial: o copiloto parou antes de terminar.</p>}
          <Answer text={item.text} />
          <Reasoning trace={item.trace} />
        </>
      );
    case "approval":
      return <ApprovalCard item={item} onDecide={(decision) => onDecide(item, decision)} />;
    case "error":
      return <ErrorNotice item={item} handlers={errorHandlers} loadRequest={loadRequest} />;
  }
}
