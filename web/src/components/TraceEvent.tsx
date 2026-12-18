// Um evento do trace, com a apresentação do seu tipo (contracts/web-ui.md "Ver raciocínio").
import type { ReactNode } from "react";
import type { KnownEvent, TraceItem } from "../api/schemas.ts";
import { DataView, Field } from "./DataView.tsx";

export function TraceEvent({ event }: { event: TraceItem }) {
  const { label, body } = event.type === "unknown" ? { label: event.name, body: <DataView value={event.raw} label="Dados do evento" /> } : present(event);
  return (
    <li data-failed={failed(event)}>
      <p className="event-head">
        <strong>{label}</strong>
        {event.node !== null && <span className="event-node">etapa: {event.node}</span>}
      </p>
      {body}
    </li>
  );
}

const CHOSEN_BY: Readonly<Record<string, string>> = { router: "roteador", client: "cliente" };
/** Os papéis do modo equipe aparecem pelo nome; `fim`, como encerramento (020). */
const HANDOFF_TO: Readonly<Record<string, string>> = { fim: "encerramento" };

/** Um resultado com erro, ou a passagem em que o supervisor falhou. */
const failed = (event: TraceItem): boolean =>
  (event.type === "observation" && event.error !== undefined) || (event.type === "handoff" && event.failure !== undefined);
const prose = (text: string) => <p className="prose">{text}</p>;
const steps = (items: string[]) => (
  <ol className="steps">
    {items.map((step, i) => (
      <li key={i}>{step}</li>
    ))}
  </ol>
);

/** Sem `default`: um tipo novo em `KNOWN` (api/schemas.ts) não compila até ganhar um caso aqui. */
function present(event: KnownEvent): { label: string; body: ReactNode } {
  switch (event.type) {
    case "summarize":
      return {
        label: "Resumo do histórico",
        body: (
          <>
            <p>{event.messages === 1 ? "1 mensagem resumida" : `${event.messages} mensagens resumidas`}</p>
            {prose(event.summary)}
            <p className="note">Tokens de entrada: {event.promptTokens ?? "desconhecido"}</p>
          </>
        ),
      };
    case "route": {
      const { route, reason, source, failure } = event;
      const byDefault = `rota padrão, porque o roteador falhou${failure === undefined ? "" : ` (${failure})`}`;
      return {
        label: "Rota",
        body: (
          <dl className="data">
            <Field name="Rota">{route}</Field>
            <Field name="Motivo">{reason}</Field>
            <Field name="Quem escolheu">{source === "fallback" ? byDefault : (CHOSEN_BY[source] ?? source)}</Field>
          </dl>
        ),
      };
    }
    case "fallback":
      return {
        label: "Troca de modelo",
        body: (
          <dl className="data">
            <Field name="De">{event.from}</Field>
            <Field name="Para">{event.to}</Field>
            <Field name="Falha">{event.failure}</Field>
            <Field name="Tentativas">{event.attempts}</Field>
          </dl>
        ),
      };
    case "thought":
      return { label: "Pensamento", body: prose(event.text) };
    case "action":
      return {
        label: "Ação",
        body: (
          <>
            <code>{event.tool}</code>
            <DataView value={event.args} label={`Argumentos de ${event.tool}`} />
          </>
        ),
      };
    case "observation":
      return {
        label: "Resultado",
        body: (
          <>
            <code>{event.tool}</code>
            {event.error === undefined ? (
              <DataView value={event.result} label={`Resultado de ${event.tool}`} />
            ) : (
              <p className="problem">Falhou: {event.error}</p>
            )}
          </>
        ),
      };
    case "plan":
      return { label: "Plano", body: steps(event.steps) };
    case "critique":
      return {
        label: "Crítica",
        body: (
          <>
            {prose(event.text)}
            {event.verdict !== undefined && <p>Veredito: {event.verdict}</p>}
            {event.decision !== undefined && <p>Decisão: {event.decision}</p>}
            {event.remainingSteps.length > 0 && (
              <>
                <p>Passos restantes:</p>
                {steps(event.remainingSteps)}
              </>
            )}
          </>
        ),
      };
    case "answer":
      return { label: "Resposta", body: prose(event.text) };
    case "handoff":
      return {
        label: "Passagem",
        body: (
          <dl className="data">
            <Field name="Passagem">{event.turn}</Field>
            <Field name="Para">{HANDOFF_TO[event.to] ?? event.to}</Field>
            {event.failure === undefined ? (
              <Field name="Instrução">{event.brief}</Field>
            ) : (
              <Field name="Falha">
                <span className="problem">o supervisor falhou ({event.failure})</span>
              </Field>
            )}
          </dl>
        ),
      };
  }
}
