// "Ver raciocínio": recolhido; o trace já veio com a resposta, ou é buscado no registro do pedido que falhou, ao abrir.
import { useRef, useState, type ReactNode } from "react";
import type { Failure, TraceResult } from "../api/client.ts";
import type { TraceItem } from "../api/schemas.ts";
import { TraceEvent } from "./TraceEvent.tsx";

export function TraceList({ trace }: { trace: readonly TraceItem[] }) {
  if (trace.length === 0) return <p>Nenhuma etapa foi registrada neste pedido.</p>;
  return (
    <ol className="trace">
      {trace.map((event, i) => (
        <TraceEvent key={i} event={event} />
      ))}
    </ol>
  );
}

/** Dentro da conversa, que anuncia o que entra: o raciocínio, longo e aberto a pedido, fica de fora (`aria-live="off"`). */
function Disclosure({ onOpen, children }: { onOpen?: () => void; children: ReactNode }) {
  return (
    <details aria-live="off" onToggle={(event) => event.currentTarget.open && onOpen?.()}>
      <summary>Ver raciocínio</summary>
      <div className="reasoning-body">{children}</div>
    </details>
  );
}

export function Reasoning({ trace }: { trace: readonly TraceItem[] }) {
  return (
    <Disclosure>
      <TraceList trace={trace} />
    </Disclosure>
  );
}

interface RecordedReasoningProps {
  requestId: string;
  load: (requestId: string) => Promise<TraceResult>;
}

export function RecordedReasoning({ requestId, load }: RecordedReasoningProps) {
  const [result, setResult] = useState<TraceResult | null>(null);
  const asked = useRef(false);

  async function fetchOnce() {
    if (asked.current) return;
    asked.current = true;
    setResult(null);
    const loaded = await load(requestId);
    // Só consulta: repetir é seguro, mas continua sendo escolha da pessoa.
    if (loaded.kind === "failure") asked.current = false;
    setResult(loaded);
  }

  return (
    <Disclosure onOpen={() => result === null && void fetchOnce()}>
      {result === null ? (
        <p role="status">Buscando o registro do pedido.</p>
      ) : result.kind === "trace" ? (
        <TraceList trace={result.trace} />
      ) : (
        <LoadFailure failure={result.failure} requestId={requestId} onRetry={() => void fetchOnce()} />
      )}
    </Disclosure>
  );
}

function LoadFailure({ failure, requestId, onRetry }: { failure: Failure; requestId: string; onRetry: () => void }) {
  if (failure.kind === "api" && failure.code === "REQUEST_NOT_FOUND") {
    return (
      <p role="alert">
        Este pedido não tem registro no servidor: <code>{requestId}</code>
      </p>
    );
  }
  const reason =
    failure.kind === "api"
      ? "O servidor não conseguiu devolver o registro do pedido."
      : failure.kind === "unreachable"
        ? `A API não respondeu em ${failure.url}.`
        : `${failure.url} não respondeu como o OpsPilot.`;
  return (
    <div className="actions">
      <p role="alert">{reason}</p>
      <button type="button" onClick={onRetry}>
        Buscar de novo
      </button>
    </div>
  );
}
