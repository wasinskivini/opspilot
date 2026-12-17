// Store SQLite (feature 004): a base real do OpsPilot, via node:sqlite (DatabaseSync).
// Contrato: specs/004-sqlite-ops-store/contracts/ops-store.md; esquema em data-model.md.
//
// Regras de SQL (FR-005, constituição 2.0.0, research R14):
// - toda instrução com valor é um prepare de texto literal, com os valores como parâmetros;
// - exec só para SQL constante sem valores: o DDL e o controle de transação;
// - nenhum texto SQL é montado com interpolação ou concatenação (há um teste-guarda).
//
// DatabaseSync é síncrono: cada operação roda inteira antes de outra começar neste processo, então
// as chamadas paralelas do ToolNode não se misturam. Escritas com mais de uma instrução rodam em
// BEGIN IMMEDIATE, que também protege a sequência INC- contra outro processo.
import type { DatabaseSync, SQLOutputValue, StatementSync } from "node:sqlite";
import { loadStoreEnv } from "../config/env.ts";
import { IncidentNotFoundError, RunbookNotFoundError } from "../domain/errors.ts";
import { assertServiceExists, newIncident, resolveIncidentRecord } from "../domain/incidents.ts";
import {
  Alert,
  Incident,
  Runbook,
  Service,
  type AlertStatus,
  type OpenIncidentInput,
} from "../domain/schemas.ts";
import { Dataset } from "./dataset.ts";
import type { IncidentFilter, OpsStore } from "./ops-store.ts";
import { seedDataset } from "./seed-data.ts";
import { inTransaction, openSqlite } from "./sqlite-db.ts";

// ---------------------------------------------------------------------------------------------
// Esquema (data-model.md, "Esquema SQLite"). As listas dos CHECK são literais e um teste garante
// que batem com os enums zod do domínio.
// ---------------------------------------------------------------------------------------------

const SCHEMA = `
CREATE TABLE IF NOT EXISTS services (
  name TEXT PRIMARY KEY,
  tier TEXT NOT NULL CHECK (tier IN ('critical', 'high', 'standard'))
) STRICT;

CREATE TABLE IF NOT EXISTS alerts (
  id       TEXT PRIMARY KEY,
  service  TEXT NOT NULL REFERENCES services(name),
  title    TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
  status   TEXT NOT NULL CHECK (status IN ('firing', 'resolved')),
  fired_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS incidents (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  service     TEXT NOT NULL REFERENCES services(name),
  severity    TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
  status      TEXT NOT NULL CHECK (status IN ('open', 'resolved')),
  opened_at   TEXT NOT NULL,
  resolved_at TEXT,
  summary     TEXT,
  CHECK (
    (status = 'open' AND resolved_at IS NULL AND summary IS NULL)
    OR (status = 'resolved' AND resolved_at IS NOT NULL)
  )
) STRICT;

CREATE TABLE IF NOT EXISTS runbooks (
  service TEXT PRIMARY KEY REFERENCES services(name),
  content TEXT NOT NULL
) STRICT;
`;

/** Colunas esperadas, conferidas na abertura (research R5). */
const EXPECTED_COLUMNS: Record<string, readonly string[]> = {
  services: ["name", "tier"],
  alerts: ["id", "service", "title", "severity", "status", "fired_at"],
  incidents: ["id", "title", "service", "severity", "status", "opened_at", "resolved_at", "summary"],
  runbooks: ["service", "content"],
};

// ---------------------------------------------------------------------------------------------
// Linha <-> entidade (funções puras; a saída passa pelo schema zod do domínio)
// ---------------------------------------------------------------------------------------------

type Row = Record<string, SQLOutputValue>;

export const toService = (row: Row): Service => Service.parse({ name: row.name, tier: row.tier });

export const toAlert = (row: Row): Alert =>
  Alert.parse({
    id: row.id,
    service: row.service,
    title: row.title,
    severity: row.severity,
    status: row.status,
    firedAt: row.fired_at,
  });

export const toIncident = (row: Row): Incident =>
  Incident.parse({
    id: row.id,
    title: row.title,
    service: row.service,
    severity: row.severity,
    status: row.status,
    openedAt: row.opened_at,
    resolvedAt: row.resolved_at,
    summary: row.summary,
  });

export const toRunbook = (row: Row): Runbook => Runbook.parse({ service: row.service, content: row.content });

// ---------------------------------------------------------------------------------------------
// Instruções preparadas (uma vez por conexão)
// ---------------------------------------------------------------------------------------------

function prepareStatements(db: DatabaseSync) {
  const sql = (text: string): StatementSync => db.prepare(text);
  return {
    countServices: sql("SELECT COUNT(*) AS n FROM services"),
    services: sql("SELECT name, tier FROM services ORDER BY name"),
    alerts: sql("SELECT id, service, title, severity, status, fired_at FROM alerts ORDER BY id"),
    alertsByStatus: sql(
      "SELECT id, service, title, severity, status, fired_at FROM alerts WHERE status = ? ORDER BY id",
    ),
    incidents: sql(`
      SELECT id, title, service, severity, status, opened_at, resolved_at, summary
      FROM incidents
      ORDER BY CAST(SUBSTR(id, 5) AS INTEGER)`),
    incidentsByStatus: sql(`
      SELECT id, title, service, severity, status, opened_at, resolved_at, summary
      FROM incidents
      WHERE status = ?
      ORDER BY CAST(SUBSTR(id, 5) AS INTEGER)`),
    incidentById: sql(
      "SELECT id, title, service, severity, status, opened_at, resolved_at, summary FROM incidents WHERE id = ?",
    ),
    lastIncidentSeq: sql("SELECT MAX(CAST(SUBSTR(id, 5) AS INTEGER)) AS seq FROM incidents"),
    runbooks: sql("SELECT service, content FROM runbooks ORDER BY service"),
    runbookByService: sql("SELECT service, content FROM runbooks WHERE service = ?"),
    insertService: sql("INSERT INTO services (name, tier) VALUES (?, ?)"),
    insertAlert: sql(
      "INSERT INTO alerts (id, service, title, severity, status, fired_at) VALUES (?, ?, ?, ?, ?, ?)",
    ),
    insertIncident: sql(`
      INSERT INTO incidents (id, title, service, severity, status, opened_at, resolved_at, summary)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
    insertRunbook: sql("INSERT INTO runbooks (service, content) VALUES (?, ?)"),
    resolveIncident: sql("UPDATE incidents SET status = ?, resolved_at = ?, summary = ? WHERE id = ?"),
    deleteIncidents: sql("DELETE FROM incidents"),
    deleteAlerts: sql("DELETE FROM alerts"),
    deleteRunbooks: sql("DELETE FROM runbooks"),
    deleteServices: sql("DELETE FROM services"),
  };
}

type Statements = ReturnType<typeof prepareStatements>;

/** Apaga tudo e insere o dado; a ordem respeita as chaves estrangeiras. Chamar dentro de transação. */
function replaceAll(sql: Statements, data: Dataset): void {
  sql.deleteIncidents.run();
  sql.deleteAlerts.run();
  sql.deleteRunbooks.run();
  sql.deleteServices.run();
  for (const v of data.services) sql.insertService.run(v.name, v.tier);
  for (const a of data.alerts) sql.insertAlert.run(a.id, a.service, a.title, a.severity, a.status, a.firedAt);
  for (const i of data.incidents) {
    sql.insertIncident.run(i.id, i.title, i.service, i.severity, i.status, i.openedAt, i.resolvedAt, i.summary);
  }
  for (const r of data.runbooks) sql.insertRunbook.run(r.service, r.content);
}

// ---------------------------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------------------------

export interface SqliteOpsStoreOptions {
  now?: () => Date;
}

export class SqliteOpsStore implements OpsStore {
  /** Conexão com a base. Os testes gravam direto por ela para provar as restrições. */
  readonly _db: DatabaseSync;
  /** Caminho do arquivo, ou ":memory:". */
  readonly path: string;
  readonly #now: () => Date;
  readonly #sql: Statements;

  /**
   * Abre (ou cria) a base, cria as tabelas, confere a estrutura e aplica o seed se a base estiver
   * vazia. O caminho padrão vem de OPSPILOT_DB (validada por loadStoreEnv).
   * @throws StoreUnavailableError
   */
  constructor(path: string = loadStoreEnv(process.env).dbPath, { now = () => new Date() }: SqliteOpsStoreOptions = {}) {
    this.path = path;
    this.#now = now;

    const { db, statements } = openSqlite(path, { schema: SCHEMA, columns: EXPECTED_COLUMNS }, (db) => {
      const statements = prepareStatements(db);
      if (Number(statements.countServices.get()?.n ?? 0) === 0) {
        inTransaction(db, () => replaceAll(statements, seedDataset()));
      }
      return { db, statements };
    });
    this._db = db;
    this.#sql = statements;
  }

  // --- contrato -------------------------------------------------------------------------------

  async listServices(): Promise<Service[]> {
    return this.#services();
  }

  async listAlerts(status?: AlertStatus): Promise<Alert[]> {
    return this.#alerts(status);
  }

  async listIncidents(filter: IncidentFilter = "all"): Promise<Incident[]> {
    return this.#incidents(filter);
  }

  async openIncident(input: OpenIncidentInput): Promise<Incident> {
    return this.#transaction(() => {
      assertServiceExists(
        this.#services().map((s) => s.name),
        input.service,
      );
      const last = this.#sql.lastIncidentSeq.get()?.seq;
      const incident = newIncident(input, (typeof last === "number" ? last : 0) + 1, this.#now());
      this.#sql.insertIncident.run(
        incident.id,
        incident.title,
        incident.service,
        incident.severity,
        incident.status,
        incident.openedAt,
        incident.resolvedAt,
        incident.summary,
      );
      return incident;
    });
  }

  async resolveIncident(id: string, summary?: string): Promise<Incident> {
    return this.#transaction(() => {
      const row = this.#sql.incidentById.get(id);
      if (row === undefined) throw new IncidentNotFoundError(id);
      const resolved = resolveIncidentRecord(toIncident(row), this.#now(), summary);
      this.#sql.resolveIncident.run(resolved.status, resolved.resolvedAt, resolved.summary, resolved.id);
      return resolved;
    });
  }

  async getRunbook(service: string): Promise<Runbook> {
    const row = this.#sql.runbookByService.get(service);
    if (row !== undefined) return toRunbook(row);
    assertServiceExists(
      this.#services().map((s) => s.name),
      service,
    );
    throw new RunbookNotFoundError(
      service,
      this.#sql.runbooks.all().map((r) => String(r.service)),
    );
  }

  async reset(): Promise<void> {
    this.restore(seedDataset());
  }

  // --- além do contrato -----------------------------------------------------------------------

  /** Conteúdo completo da base (cópias), para a arena restaurar entre estratégias. */
  snapshot(): Dataset {
    return {
      services: this.#services(),
      alerts: this.#alerts(),
      incidents: this.#incidents(),
      runbooks: this.#sql.runbooks.all().map(toRunbook),
    };
  }

  /** Substitui todo o conteúdo da base pelo dado, numa transação. */
  restore(data: Dataset): void {
    const valid = Dataset.parse(data);
    this.#transaction(() => replaceAll(this.#sql, valid));
  }

  close(): void {
    if (this._db.isOpen) this._db.close();
  }

  // --- internos -------------------------------------------------------------------------------

  #services(): Service[] {
    return this.#sql.services.all().map(toService);
  }

  #alerts(status?: AlertStatus): Alert[] {
    const rows = status === undefined ? this.#sql.alerts.all() : this.#sql.alertsByStatus.all(status);
    return rows.map(toAlert);
  }

  /** Um SQL literal por caso (sem e com WHERE), escolhido pelo filtro: nada de SQL montado. */
  #incidents(filter: IncidentFilter = "all"): Incident[] {
    const rows = filter === "all" ? this.#sql.incidents.all() : this.#sql.incidentsByStatus.all(filter);
    return rows.map(toIncident);
  }

  #transaction<T>(work: () => T): T {
    return inTransaction(this._db, work);
  }
}
