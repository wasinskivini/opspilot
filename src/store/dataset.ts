// Conteúdo completo da base (serviços, alertas, incidentes) e as operações puras sobre ele.
// É o formato do seed (src/store/seed-data.ts), do snapshot/restore do SQLite e o estado do MemoryStore.
import { z } from "zod";
import { IncidentNotFoundError, RunbookNotFoundError } from "../domain/errors.ts";
import {
  assertServiceExists,
  newIncident,
  parseIncidentId,
  resolveIncidentRecord,
} from "../domain/incidents.ts";
import { Alert, Incident, Runbook, Service, type AlertStatus, type OpenIncidentInput } from "../domain/schemas.ts";
import type { IncidentFilter } from "./ops-store.ts";

export const Dataset = z.object({
  services: z.array(Service),
  alerts: z.array(Alert),
  incidents: z.array(Incident),
  runbooks: z.array(Runbook),
});
export type Dataset = z.infer<typeof Dataset>;

const byKey =
  <T>(key: (item: T) => string) =>
  (a: T, b: T): number =>
    key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;

/** Serviços ordenados por nome (cópias). */
export function selectServices(data: Dataset): Service[] {
  return data.services.map((s) => ({ ...s })).sort(byKey((s) => s.name));
}

/** Alertas ordenados por id, filtrados por status quando informado (cópias). */
export function selectAlerts(data: Dataset, status?: AlertStatus): Alert[] {
  return data.alerts
    .filter((a) => status === undefined || a.status === status)
    .map((a) => ({ ...a }))
    .sort(byKey((a) => a.id));
}

/** Incidentes ordenados pelo número do id (INC-002 antes de INC-010), filtrados pelo status (cópias). */
export function selectIncidents(data: Dataset, filter: IncidentFilter = "all"): Incident[] {
  const seq = (i: Incident) => parseIncidentId(i.id) ?? 0;
  return data.incidents
    .filter((i) => filter === "all" || i.status === filter)
    .map((i) => ({ ...i }))
    .sort((a, b) => seq(a) - seq(b));
}

/** Runbook do serviço pelo nome exato (cópia). @throws ServiceNotFoundError | RunbookNotFoundError */
export function selectRunbook(data: Dataset, service: string): Runbook {
  assertServiceExists(
    data.services.map((s) => s.name),
    service,
  );
  const runbook = data.runbooks.find((r) => r.service === service);
  if (!runbook) throw new RunbookNotFoundError(service, data.runbooks.map((r) => r.service));
  return { ...runbook };
}

/** Abre um incidente com o próximo número da sequência. @throws ServiceNotFoundError */
export function withOpenedIncident(
  data: Dataset,
  input: OpenIncidentInput,
  now: Date,
): { data: Dataset; incident: Incident } {
  assertServiceExists(
    data.services.map((s) => s.name),
    input.service,
  );
  const seq = Math.max(0, ...data.incidents.map((i) => parseIncidentId(i.id) ?? 0)) + 1;
  const incident = newIncident(input, seq, now);
  return { data: { ...data, incidents: [...data.incidents, incident] }, incident: { ...incident } };
}

/** @throws IncidentNotFoundError | IncidentAlreadyResolvedError */
export function withResolvedIncident(
  data: Dataset,
  id: string,
  now: Date,
  summary?: string,
): { data: Dataset; incident: Incident } {
  const current = data.incidents.find((i) => i.id === id);
  if (!current) throw new IncidentNotFoundError(id);
  const resolved = resolveIncidentRecord(current, now, summary);
  return {
    data: { ...data, incidents: data.incidents.map((i) => (i.id === id ? resolved : i)) },
    incident: { ...resolved },
  };
}
