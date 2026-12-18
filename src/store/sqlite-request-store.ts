// Pedidos do /chat em SQLite (feature 015): tabelas `requests` e `trace_events`, na mesma base das operações.
// Contratos: specs/015-request-trace/contracts/request-store.md e data-model.md.
//
// Conexão própria: seed, reset e restore do SqliteOpsStore não tocam nestas tabelas.
// Mesmas regras de SQL do SqliteOpsStore: texto literal, valores só como parâmetros.
import type { DatabaseSync, StatementSync } from "node:sqlite";
import { RequestNotFoundError } from "../domain/errors.ts";
import { RequestFacts, RequestRecord, type RequestStore } from "./request-store.ts";
import { inTransaction, openSqlite } from "./sqlite-db.ts";

/** `type` não tem CHECK: cada tipo novo de evento obrigaria a recriar a tabela (research R3). */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS requests (
  id                TEXT PRIMARY KEY,
  started_at        TEXT NOT NULL,
  duration_ms       REAL NOT NULL CHECK (duration_ms >= 0),
  outcome           TEXT NOT NULL CHECK (outcome IN ('completed', 'failed', 'client_closed')),
  status            INTEGER CHECK ((status IS NULL) = (outcome = 'client_closed')),
  error_code        TEXT CHECK ((error_code IS NOT NULL) = (outcome = 'failed')),
  conversation_id   TEXT,
  user_id           TEXT,
  message           TEXT NOT NULL,
  route             TEXT,
  stopped_by        TEXT,
  llm_calls         INTEGER,
  latency_ms        REAL,
  history_messages  INTEGER,
  prompt_tokens     INTEGER,
  model_used        TEXT,
  context_breakdown TEXT CHECK (json_valid(context_breakdown)),
  context_cuts      TEXT CHECK (json_valid(context_cuts))
) STRICT;

CREATE INDEX IF NOT EXISTS requests_by_conversation ON requests (conversation_id);
CREATE INDEX IF NOT EXISTS requests_by_start ON requests (started_at);

-- De quem veio o pedido do A2A (021). Tabela à parte: uma coluna nova em requests faria a base existente ser recusada
-- (research R12). O índice único é a segunda barreira da idempotência por mensagem.
CREATE TABLE IF NOT EXISTS request_origins (
  request_id TEXT PRIMARY KEY REFERENCES requests (id) ON DELETE CASCADE,
  client     TEXT NOT NULL,
  message_id TEXT NOT NULL,
  UNIQUE (client, message_id)
) STRICT;

CREATE TABLE IF NOT EXISTS trace_events (
  request_id TEXT NOT NULL REFERENCES requests (id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL CHECK (seq >= 0),
  node       TEXT NOT NULL,
  type       TEXT NOT NULL,
  payload    TEXT NOT NULL CHECK (json_valid(payload)),
  PRIMARY KEY (request_id, seq)
) STRICT;
`;

const EXPECTED_COLUMNS = {
  requests: [
    "id",
    "started_at",
    "duration_ms",
    "outcome",
    "status",
    "error_code",
    "conversation_id",
    "user_id",
    "message",
    "route",
    "stopped_by",
    "llm_calls",
    "latency_ms",
    "history_messages",
    "prompt_tokens",
    "model_used",
    "context_breakdown",
    "context_cuts",
  ],
  trace_events: ["request_id", "seq", "node", "type", "payload"],
  request_origins: ["request_id", "client", "message_id"],
};

export class SqliteRequestStore implements RequestStore {
  /** Conexão com a base. Os testes gravam direto por ela para provar as restrições. */
  readonly _db: DatabaseSync;
  readonly #insertRequest: StatementSync;
  readonly #insertEvent: StatementSync;
  readonly #request: StatementSync;
  readonly #events: StatementSync;
  readonly #since: StatementSync;
  readonly #insertOrigin: StatementSync;
  readonly #origin: StatementSync;
  readonly #byMessage: StatementSync;
  readonly #owns: StatementSync;

  /**
   * Abre (ou cria) a base e as tabelas dos pedidos, sem alterar as demais.
   * @throws StoreUnavailableError
   */
  constructor(path: string) {
    const opened = openSqlite(path, { schema: SCHEMA, columns: EXPECTED_COLUMNS }, (db) => ({
      db,
      insertRequest: db.prepare(`
        INSERT INTO requests (
          id, started_at, duration_ms, outcome, status, error_code, conversation_id, user_id, message, route, stopped_by,
          llm_calls, latency_ms, history_messages, prompt_tokens, model_used, context_breakdown, context_cuts
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      insertEvent: db.prepare("INSERT INTO trace_events (request_id, seq, node, type, payload) VALUES (?, ?, ?, ?, ?)"),
      request: db.prepare(`
        SELECT requests.*, request_origins.client, request_origins.message_id
        FROM requests LEFT JOIN request_origins ON request_origins.request_id = requests.id WHERE requests.id = ?
      `),
      insertOrigin: db.prepare("INSERT INTO request_origins (request_id, client, message_id) VALUES (?, ?, ?)"),
      origin: db.prepare("SELECT 1 FROM request_origins WHERE request_id = ? AND client = ?"),
      byMessage: db.prepare("SELECT request_id FROM request_origins WHERE client = ? AND message_id = ?"),
      owns: db.prepare(`
        SELECT 1 FROM request_origins JOIN requests ON requests.id = request_origins.request_id
        WHERE request_origins.client = ? AND requests.conversation_id = ? LIMIT 1
      `),
      events: db.prepare("SELECT payload FROM trace_events WHERE request_id = ? ORDER BY seq"),
      // As datas são todas `toISOString`, então a ordem do texto é a do tempo.
      since: db.prepare(`
        SELECT route, model_used, outcome, duration_ms, prompt_tokens, request_origins.client AS client,
          (SELECT json_extract(payload, '$.from') FROM trace_events WHERE request_id = requests.id AND type = 'fallback' LIMIT 1)
            AS switched_from
        FROM requests LEFT JOIN request_origins ON request_origins.request_id = requests.id
        WHERE started_at >= ? ORDER BY started_at
      `),
    }));
    this._db = opened.db;
    this.#insertRequest = opened.insertRequest;
    this.#insertEvent = opened.insertEvent;
    this.#request = opened.request;
    this.#events = opened.events;
    this.#since = opened.since;
    this.#insertOrigin = opened.insertOrigin;
    this.#origin = opened.origin;
    this.#byMessage = opened.byMessage;
    this.#owns = opened.owns;
  }

  async save(record: RequestRecord): Promise<void> {
    const r = RequestRecord.parse(record);
    const m = r.metrics;
    inTransaction(this._db, () => {
      this.#insertRequest.run(
        r.id,
        r.startedAt,
        r.durationMs,
        r.outcome,
        r.status,
        r.errorCode,
        r.conversationId,
        r.userId,
        r.message,
        r.route,
        r.stoppedBy,
        m?.llmCalls ?? null,
        m?.latencyMs ?? null,
        m?.historyMessages ?? null,
        m?.promptTokens ?? null,
        m?.modelUsed ?? null,
        m === null ? null : JSON.stringify(m.contextBreakdown),
        m === null ? null : JSON.stringify(m.contextCuts),
      );
      r.events.forEach((event, seq) => this.#insertEvent.run(r.id, seq, event.node, event.type, JSON.stringify(event)));
      if (r.client !== null && r.messageId !== null) this.#insertOrigin.run(r.id, r.client, r.messageId);
    });
  }

  async load(id: string): Promise<RequestRecord> {
    const row = this.#request.get(id);
    if (row === undefined) throw new RequestNotFoundError();
    return RequestRecord.parse({
      id: row.id,
      startedAt: row.started_at,
      durationMs: row.duration_ms,
      outcome: row.outcome,
      status: row.status,
      errorCode: row.error_code,
      conversationId: row.conversation_id,
      userId: row.user_id,
      message: row.message,
      route: row.route,
      stoppedBy: row.stopped_by,
      client: row.client,
      messageId: row.message_id,
      metrics:
        row.llm_calls === null
          ? null
          : {
              llmCalls: row.llm_calls,
              latencyMs: row.latency_ms,
              historyMessages: row.history_messages,
              promptTokens: row.prompt_tokens,
              modelUsed: row.model_used,
              contextBreakdown: JSON.parse(String(row.context_breakdown)),
              contextCuts: JSON.parse(String(row.context_cuts)),
            },
      events: this.#events.all(id).map(({ payload }) => JSON.parse(String(payload))),
    });
  }

  async listSince(from: string): Promise<RequestFacts[]> {
    return this.#since.all(from).map((row) =>
      RequestFacts.parse({
        route: row.route,
        model: row.model_used,
        switchedFrom: row.switched_from,
        outcome: row.outcome,
        durationMs: row.duration_ms,
        promptTokens: row.prompt_tokens,
        client: row.client,
      }),
    );
  }

  async loadFor(client: string, id: string): Promise<RequestRecord> {
    if (this.#origin.get(id, client) === undefined) throw new RequestNotFoundError();
    return this.load(id);
  }

  async findByMessage(client: string, messageId: string): Promise<string | null> {
    const row = this.#byMessage.get(client, messageId);
    return row === undefined ? null : String(row.request_id);
  }

  async ownsContext(client: string, conversationId: string): Promise<boolean> {
    return this.#owns.get(client, conversationId) !== undefined;
  }

  close(): void {
    if (this._db.isOpen) this._db.close();
  }
}
