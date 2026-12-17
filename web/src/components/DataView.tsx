// Um valor qualquer vindo da API, sem JSON cru: campos viram lista de definições, e uma lista de objetos, tabela.
import type { ReactNode } from "react";

interface DataViewProps {
  value: unknown;
  /** Com ele, uma estrutura ou um texto longo rola no próprio quadro, alcançável pelo teclado, em vez de empurrar a conversa. */
  label?: string;
}

/** Cerca de dez linhas. */
const LONG_TEXT = 700;

export function DataView({ value, label }: DataViewProps) {
  const content = view(value);
  const tall = typeof value === "string" ? value.length > LONG_TEXT : typeof value === "object" && value !== null;
  if (label === undefined || !tall) return content;
  return (
    <div className="scroll" role="group" aria-label={label} tabIndex={0}>
      {content}
    </div>
  );
}

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const isEmpty = (value: object) => Object.keys(value).length === 0;

function view(value: unknown): ReactNode {
  if (value === null || value === undefined) return <span className="note">sem valor</span>;
  if (value === "") return <span className="note">texto vazio</span>;
  if (typeof value === "boolean") return value ? "sim" : "não";
  if (Array.isArray(value)) return list(value);
  if (isFields(value)) return fields(value);
  return String(value);
}

function fields(value: Fields): ReactNode {
  if (isEmpty(value)) return <span className="note">sem campos</span>;
  return (
    <dl className="data">
      {Object.entries(value).map(([name, inner]) => (
        <Field key={name} name={name}>
          {view(inner)}
        </Field>
      ))}
    </dl>
  );
}

export function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </>
  );
}

function list(items: unknown[]): ReactNode {
  if (items.length === 0) return <span className="note">nenhum item</span>;
  if (items.every((item): item is Fields => isFields(item) && !isEmpty(item))) return table(items);
  return (
    <ul className="data-list">
      {items.map((item, i) => (
        <li key={i}>{view(item)}</li>
      ))}
    </ul>
  );
}

function table(rows: Fields[]): ReactNode {
  const columns = [...new Set(rows.flatMap(Object.keys))].map((name) => ({
    name,
    className: rows.every((row) => typeof row[name] === "number") ? "number" : undefined,
  }));
  return (
    <table>
      <thead>
        <tr>
          {columns.map(({ name, className }) => (
            <th key={name} scope="col" className={className}>
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i}>
            {columns.map(({ name, className }) => (
              <td key={name} className={className}>
                {view(row[name])}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
