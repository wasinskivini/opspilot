// Regras puras de incidentes, usadas pelas duas implementações do OpsStore (memória e SQLite).
import { IncidentAlreadyResolvedError, ServiceNotFoundError } from "./errors.ts";
import { Incident, type OpenIncidentInput } from "./schemas.ts";

const INCIDENT_ID = /^INC-(\d{3,})$/;

export function formatIncidentId(seq: number): string {
  return `INC-${String(seq).padStart(3, "0")}`;
}

/** Número do incidente, ou `null` se o id não estiver no formato `INC-NNN`. */
export function parseIncidentId(id: string): number | null {
  const match = INCIDENT_ID.exec(id);
  return match ? Number(match[1]) : null;
}

export function assertServiceExists(serviceNames: readonly string[], service: string): void {
  if (!serviceNames.includes(service)) throw new ServiceNotFoundError(service, serviceNames);
}

export function newIncident(input: OpenIncidentInput, seq: number, now: Date): Incident {
  return Incident.parse({
    id: formatIncidentId(seq),
    title: input.title,
    service: input.service,
    severity: input.severity,
    status: "open",
    openedAt: now.toISOString(),
    resolvedAt: null,
    summary: null,
  });
}

/** `summary`: resumo opcional da resolução (feature 004). @throws IncidentAlreadyResolvedError */
export function resolveIncidentRecord(incident: Incident, now: Date, summary?: string): Incident {
  if (incident.status === "resolved") throw new IncidentAlreadyResolvedError(incident.id);
  return { ...incident, status: "resolved", resolvedAt: now.toISOString(), summary: summary ?? null };
}
