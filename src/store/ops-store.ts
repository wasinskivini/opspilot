// Contrato de armazenamento (specs/004-sqlite-ops-store/contracts/ops-store.md). Duas
// implementações com o mesmo comportamento observável: SQLite (padrão) e memória (testes, bench).
import type {
  Alert,
  AlertStatus,
  Incident,
  IncidentStatus,
  OpenIncidentInput,
  Runbook,
  Service,
} from "../domain/schemas.ts";

/** Filtro de incidentes: um status ou todos. */
export type IncidentFilter = IncidentStatus | "all";

/** A base não está acessível (arquivo ausente/inválido, travada, estrutura incompatível). */
export class StoreUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoreUnavailableError";
  }
}

export interface OpsStore {
  /** Serviços ordenados por nome, com o tier. */
  listServices(): Promise<Service[]>;
  /** Alertas ordenados por id; sem status, devolve todos. */
  listAlerts(status?: AlertStatus): Promise<Alert[]>;
  /** Incidentes ordenados pelo número do id, filtrados pelo status (padrão: all). */
  listIncidents(filter?: IncidentFilter): Promise<Incident[]>;
  /** @throws ServiceNotFoundError */
  openIncident(input: OpenIncidentInput): Promise<Incident>;
  /** `summary`: resumo opcional da resolução. @throws IncidentNotFoundError | IncidentAlreadyResolvedError */
  resolveIncident(id: string, summary?: string): Promise<Incident>;
  /** Runbook do serviço pelo nome exato. @throws ServiceNotFoundError | RunbookNotFoundError */
  getRunbook(service: string): Promise<Runbook>;
  /** Aplica o seed: apaga incidentes, restaura serviços, alertas e runbooks, reinicia a sequência INC-. */
  reset(): Promise<void>;
}
