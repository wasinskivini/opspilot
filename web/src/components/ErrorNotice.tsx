import { useState } from "react";
import type { TraceResult } from "../api/client.ts";
import { describeFailure, type ErrorAction } from "../chat/error-text.ts";
import type { ErrorItem } from "../chat/state.ts";
import { RecordedReasoning } from "./Reasoning.tsx";

const LABELS: Record<Exclude<ErrorAction, "reasoning">, string> = {
  edit: "Editar a mensagem",
  restart: "Começar outra conversa com esta mensagem",
  settings: "Configurar a API",
};

/** O que a tela sabe fazer com cada ação. Sem função, a ação não aparece: nunca um botão morto. */
export type ErrorHandlers = Partial<Record<keyof typeof LABELS, (item: ErrorItem) => void>>;

interface ErrorNoticeProps {
  item: ErrorItem;
  handlers: ErrorHandlers;
  loadRequest: (requestId: string) => Promise<TraceResult>;
}

export function ErrorNotice({ item, handlers, loadRequest }: ErrorNoticeProps) {
  const { failure, decision, retryText } = item;
  const { title, details, actions } = describeFailure(failure, { origin: location.origin, decision });
  const requestId = failure.kind === "api" ? failure.requestId : undefined;
  const offered = actions.filter(
    (action): action is keyof typeof LABELS =>
      action !== "reasoning" && handlers[action] !== undefined && (action === "settings" || retryText !== null),
  );
  return (
    <div className="error">
      <div role="alert" className="error-message">
        <p className="error-title">{title}</p>
        {details.map((line) => (
          <p key={line}>{line}</p>
        ))}
        {requestId !== undefined && <RequestId id={requestId} />}
        {offered.length > 0 && (
          <div className="actions">
            {offered.map((action) => (
              <button key={action} type="button" onClick={() => handlers[action]!(item)}>
                {LABELS[action]}
              </button>
            ))}
          </div>
        )}
      </div>
      {requestId !== undefined && actions.includes("reasoning") && <RecordedReasoning requestId={requestId} load={loadRequest} />}
    </div>
  );
}

function RequestId({ id }: { id: string }) {
  const [result, setResult] = useState("");
  const copy = () =>
    navigator.clipboard.writeText(id).then(
      () => setResult("Copiado."),
      () => setResult("Não foi possível copiar. Selecione o id."),
    );
  return (
    <p className="request-id">
      Pedido <code>{id}</code>
      <button type="button" onClick={() => void copy()} aria-label="Copiar id do pedido">
        Copiar
      </button>
      <span role="status">{result}</span>
    </p>
  );
}
