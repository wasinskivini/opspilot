// Conversas do POST /chat em SQLite: tabelas `messages` (feature 007) e `conversation_summaries` (feature 011), na
// mesma base das operações. Contratos: conversation-store.md e data-model.md das duas specs.
//
// Conexão própria: o SqliteOpsStore não conhece estas tabelas, então seed, reset e restore não as tocam.
// Mesmas regras de SQL do SqliteOpsStore: texto literal, valores só como parâmetros.
import { randomUUID } from "node:crypto";
import type { DatabaseSync, StatementSync } from "node:sqlite";
import { ConversationNotFoundError } from "../domain/errors.ts";
import { ConversationSummary, StoredMessage, type NewMessage } from "../domain/schemas.ts";
import type { ConversationStore, LoadedConversation } from "./conversation-store.ts";
import { inTransaction, openSqlite } from "./sqlite-db.ts";

/** `id` é a posição da mensagem: define a ordem mesmo com datas iguais. */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS messages (
  id              INTEGER PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content         TEXT NOT NULL,
  created_at      TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS messages_by_conversation ON messages (conversation_id, id);

CREATE TABLE IF NOT EXISTS conversation_summaries (
  conversation_id TEXT PRIMARY KEY,
  summary         TEXT NOT NULL CHECK (length(summary) > 0),
  covered_until   INTEGER NOT NULL CHECK (covered_until > 0),
  updated_at      TEXT NOT NULL
) STRICT;
`;

const EXPECTED_COLUMNS = {
  messages: ["id", "conversation_id", "role", "content", "created_at"],
  conversation_summaries: ["conversation_id", "summary", "covered_until", "updated_at"],
};

export interface SqliteConversationStoreOptions {
  now?: () => Date;
  newId?: () => string;
}

export class SqliteConversationStore implements ConversationStore {
  /** Conexão com a base. Os testes gravam direto por ela para provar as restrições. */
  readonly _db: DatabaseSync;
  readonly #now: () => Date;
  readonly #newId: () => string;
  readonly #insert: StatementSync;
  readonly #uncovered: StatementSync;
  readonly #summary: StatementSync;
  readonly #upsert: StatementSync;

  /**
   * Abre (ou cria) a base e as tabelas das conversas, sem alterar as demais.
   * @throws StoreUnavailableError
   */
  constructor(path: string, { now = () => new Date(), newId = randomUUID }: SqliteConversationStoreOptions = {}) {
    this.#now = now;
    this.#newId = newId;
    const opened = openSqlite(path, { schema: SCHEMA, columns: EXPECTED_COLUMNS }, (db) => ({
      db,
      insert: db.prepare("INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?, ?, ?, ?)"),
      uncovered: db.prepare(
        "SELECT id, role, content, created_at FROM messages WHERE conversation_id = ? AND id > ? ORDER BY id",
      ),
      summary: db.prepare(
        "SELECT summary, covered_until, updated_at FROM conversation_summaries WHERE conversation_id = ?",
      ),
      upsert: db.prepare(`
        INSERT INTO conversation_summaries (conversation_id, summary, covered_until, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (conversation_id) DO UPDATE
        SET summary = excluded.summary, covered_until = excluded.covered_until, updated_at = excluded.updated_at
        WHERE excluded.covered_until >= conversation_summaries.covered_until
      `),
    }));
    this._db = opened.db;
    this.#insert = opened.insert;
    this.#uncovered = opened.uncovered;
    this.#summary = opened.summary;
    this.#upsert = opened.upsert;
  }

  async create(): Promise<string> {
    return this.#newId();
  }

  async append(conversationId: string, messages: readonly NewMessage[]): Promise<void> {
    const createdAt = this.#now().toISOString();
    inTransaction(this._db, () => {
      for (const { role, content } of messages) this.#insert.run(conversationId, role, content, createdAt);
    });
  }

  async load(conversationId: string): Promise<LoadedConversation> {
    // O resumo primeiro: se outro processo gravar um novo entre as duas leituras, sobram mensagens, nunca faltam.
    const row = this.#summary.get(conversationId);
    const summary = row
      ? ConversationSummary.parse({ summary: row.summary, coveredUntil: row.covered_until, updatedAt: row.updated_at })
      : null;
    const messages = this.#uncovered
      .all(conversationId, summary?.coveredUntil ?? 0)
      .map(({ id, role, content, created_at }) => StoredMessage.parse({ id, role, content, createdAt: created_at }));
    if (summary === null && messages.length === 0) throw new ConversationNotFoundError(conversationId);
    return { summary, messages };
  }

  async saveSummary(
    conversationId: string,
    { summary, coveredUntil }: Omit<ConversationSummary, "updatedAt">,
  ): Promise<void> {
    this.#upsert.run(conversationId, summary, coveredUntil, this.#now().toISOString());
  }

  close(): void {
    if (this._db.isOpen) this._db.close();
  }
}
