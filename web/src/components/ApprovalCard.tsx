// O cartão de uma ação que espera decisão (contracts/web-ui.md "Cartão de aprovação"). Só mostra: quem garante o envio único é o
// estado (chat/state.ts).
import { useEffect, useRef, type ReactNode } from "react";
import type { ApprovalItem, Decision } from "../chat/state.ts";
import { DataView, Field } from "./DataView.tsx";
import { EntryTime } from "./EntryTime.tsx";

interface KnownAction {
  title: string;
  /** Na ordem em que ajudam a decidir. */
  fields: ReadonlyArray<{ arg: string; label: string; missing?: string }>;
}
const ACTIONS: Readonly<Record<string, KnownAction>> = {
  open_incident: {
    title: "Abrir incidente",
    fields: [
      { arg: "service", label: "Serviço" },
      { arg: "severity", label: "Severidade" },
      { arg: "title", label: "Título" },
    ],
  },
  resolve_incident: {
    title: "Resolver incidente",
    fields: [
      { arg: "id", label: "Incidente" },
      { arg: "summary", label: "Resumo", missing: "sem resumo" },
    ],
  },
};

interface ApprovalCardProps {
  item: ApprovalItem;
  onDecide: (decision: Decision) => void;
}

export function ApprovalCard({ item, onDecide }: ApprovalCardProps) {
  const { id, action, args, status } = item;
  const known = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined;
  const titleId = `approval-${id}`;
  return (
    <div role="group" className="approval" aria-labelledby={titleId} data-status={status}>
      <div>
        <p className="author">{status === "pending" ? "O copiloto pede a sua aprovação para" : "O copiloto pediu aprovação para"}</p>
        <h2 id={titleId}>{known?.title ?? `Executar ${action}`}</h2>
      </div>
      <Args args={args} known={known?.fields ?? []} />
      <DecisionArea item={item} onDecide={onDecide} />
    </div>
  );
}

/** Todos os argumentos: um que a tela não conhece aparece com o nome original. */
function Args({ args, known }: { args: Record<string, unknown>; known: KnownAction["fields"] }) {
  const others = Object.keys(args).filter((arg) => !known.some((field) => field.arg === arg));
  if (known.length + others.length === 0) return <p>Sem argumentos.</p>;
  return (
    <dl className="data">
      {known.map(({ arg, label, missing }) => (
        <Field key={arg} name={label}>
          {args[arg] === undefined && missing !== undefined ? missing : argument(arg, args[arg])}
        </Field>
      ))}
      {others.map((arg) => (
        <Field key={arg} name={arg}>
          <DataView value={args[arg]} />
        </Field>
      ))}
    </dl>
  );
}

function argument(arg: string, value: unknown): ReactNode {
  if (arg !== "severity" || typeof value !== "string") return <DataView value={value} />;
  return (
    <span className="severity" data-severity={value}>
      {value}
    </span>
  );
}

function DecisionArea({ item, onDecide }: ApprovalCardProps) {
  const { status, decision, decidedAt } = item;
  const result = useRef<HTMLDivElement>(null);
  const acted = useRef(false);
  const open = status === "pending" || status === "approving" || status === "denying";

  // Os botões somem com o foco de quem decidiu: ele passa ao desfecho, em vez de voltar ao início da página.
  useEffect(() => {
    if (!open && acted.current && document.activeElement === document.body) result.current?.focus();
  }, [open]);

  if (open) {
    const sending = status !== "pending";
    const decide = (choice: Decision) => () => {
      if (sending) return;
      acted.current = true;
      onDecide(choice);
    };
    return (
      <>
        <div className="actions">
          <button type="button" className="large" aria-disabled={sending} onClick={decide("approve")}>
            Aprovar
          </button>
          <button type="button" className="large" aria-disabled={sending} onClick={decide("deny")}>
            Negar
          </button>
        </div>
        {sending && <p>{decision === "approve" ? "Enviando a aprovação." : "Enviando a negativa."}</p>}
      </>
    );
  }
  const { text, tone, confirmed } = describe(item);
  const at = <EntryTime at={decidedAt!} />;
  return (
    <div ref={result} tabIndex={-1}>
      <p className="outcome" data-tone={tone}>
        {text}
        {confirmed && <> às {at}</>}
      </p>
      {!confirmed && (
        <p className="note">
          {decision === "approve" ? "Aprovação enviada" : "Negativa enviada"} às {at}
        </p>
      )}
    </div>
  );
}

interface Outcome {
  text: string;
  tone?: "success" | "danger";
  confirmed: boolean;
}

function describe({ status, decision, failure }: ApprovalItem): Outcome {
  if (status === "approved") return { text: "Aprovada", tone: "success", confirmed: true };
  if (status === "denied") return { text: "Negada", confirmed: true };
  if (status === "unconfirmed") {
    const known = decision === "approve" ? "A ação pode ter sido executada." : "Nada é executado sem aprovação.";
    return { text: `Sem confirmação da API. ${known}`, tone: "danger", confirmed: false };
  }
  const refused = failure?.kind === "api" ? failure : undefined;
  if (refused?.status === 404) return { text: "Esta aprovação não está mais disponível.", confirmed: false };
  if (refused?.status === 409) {
    const valid = refused.decision === undefined ? "" : `: ${refused.decision === "approve" ? "aprovada" : "negada"}`;
    return { text: `Esta ação já tinha sido decidida${valid}.`, confirmed: false };
  }
  return { text: "A API recusou a decisão, que não valeu. Nada foi executado.", tone: "danger", confirmed: false };
}
