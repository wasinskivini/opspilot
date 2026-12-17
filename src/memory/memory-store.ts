// Fatos guardados por pessoa, em SQLite (feature 008): tabela `memories`, na mesma base das operações.
// Contrato: specs/008-semantic-memory/contracts/memory.md; esquema e constantes em data-model.md.
//
// Faz parte da camada Store (research R5): mesmas regras de SQL do SqliteOpsStore (texto literal, valores
// só como parâmetros) e conexão própria, então seed, reset e restore não tocam nesta tabela.
import type { DatabaseSync, StatementSync } from "node:sqlite";
import { MemoryNotFoundError, MemoryUnavailableError } from "../domain/errors.ts";
import { Fact, Memory, type RecalledMemory } from "../domain/schemas.ts";
import { inTransaction, openSqlite } from "../store/sqlite-db.ts";
import { embed as localEmbed, type Embed } from "./embeddings.ts";

/** Fatos que acompanham cada mensagem. */
export const RECALL_LIMIT = 3;
/** Relevância mínima, exclusiva. */
export const RECALL_MIN_SCORE = 0.3;
/** Acima disto, exclusivo, o fato novo substitui o antigo. */
export const DUPLICATE_SCORE = 0.92;

export interface Remembered {
  memory: Memory;
  /** Texto que o fato novo substituiu; `null` se foi criado um registro. */
  replaced: string | null;
}

export interface RememberOptions {
  /** Abortado antes da gravação, nada é gravado (feature 009). */
  signal?: AbortSignal | undefined;
}

export interface MemoryStore {
  /**
   * Guarda um fato da pessoa. Se já houver um quase igual, o novo o substitui, com o mesmo id.
   * @throws MemoryUnavailableError se o cálculo de proximidade falhar
   * @throws o motivo de `signal`, se ele abortar antes da gravação
   */
  remember(userId: string, fact: string, options?: RememberOptions): Promise<Remembered>;
  /**
   * Os `k` fatos da pessoa mais próximos de `query` (padrão: 3), do mais ao menos próximo.
   * @throws MemoryUnavailableError se o cálculo de proximidade falhar
   */
  recall(userId: string, query: string, k?: number): Promise<RecalledMemory[]>;
  /**
   * Apaga de vez um fato da pessoa.
   * @throws MemoryNotFoundError se nenhum fato dela tiver este id
   */
  forget(userId: string, id: string): Promise<void>;
}

// ---------------------------------------------------------------------------------------------
// Regras puras
// ---------------------------------------------------------------------------------------------

/** Produto escalar. Com vetores de norma 1, é a similaridade de cosseno. */
export function dot(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
}

/** Os `k` mais próximos, só acima da relevância mínima. Empate: o mais recente primeiro. */
export function selectRecall<T extends { score: number; createdAt: string }>(
  scored: readonly T[],
  k: number = RECALL_LIMIT,
): T[] {
  return [...scored]
    .sort((a, b) => b.score - a.score || Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, k)
    .filter((m) => m.score > RECALL_MIN_SCORE);
}

/** O mais próximo entre os que passam do limite de duplicata. */
export function findDuplicate<T extends { score: number }>(scored: readonly T[]): T | undefined {
  return scored
    .filter((m) => m.score > DUPLICATE_SCORE)
    .reduce<T | undefined>((best, m) => (best === undefined || m.score > best.score ? m : best), undefined);
}

/** 7 → "MEM-007" */
const formatMemoryId = (id: number): string => `MEM-${String(id).padStart(3, "0")}`;

/** "MEM-007" → 7; `undefined` fora da forma exata que `formatMemoryId` gera (ex.: "MEM-0007"). */
function parseMemoryId(id: string): number | undefined {
  const n = Number(/^MEM-(\d{3,})$/.exec(id)?.[1]);
  return formatMemoryId(n) === id ? n : undefined;
}

// ---------------------------------------------------------------------------------------------
// SQLite
// ---------------------------------------------------------------------------------------------

/**
 * AUTOINCREMENT: um id apagado nunca volta, porque o histórico de uma conversa pode citá-lo. 1536 = 384
 * números de 4 bytes.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS memories (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL,
  fact       TEXT NOT NULL,
  embedding  BLOB NOT NULL CHECK (length(embedding) = 1536),
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS memories_by_user ON memories (user_id);
`;

const EXPECTED_COLUMNS = { memories: ["id", "user_id", "fact", "embedding", "created_at"] };

const toBlob = (v: Float32Array): Uint8Array => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
/** Copia antes de converter: o buffer devolvido pela base pode não estar alinhado em 4 bytes. */
const fromBlob = (blob: unknown): Float32Array => new Float32Array(Uint8Array.from(blob as Uint8Array).buffer);

interface StoredMemory extends Memory {
  embedding: Float32Array;
}

export interface SqliteMemoryStoreOptions {
  /** Cálculo de proximidade. Padrão: o modelo local, carregado só no primeiro uso. */
  embed?: Embed;
  now?: () => Date;
}

export class SqliteMemoryStore implements MemoryStore {
  /** Conexão com a base. Os testes gravam direto por ela para provar as restrições. */
  readonly _db: DatabaseSync;
  readonly #embed: Embed;
  readonly #now: () => Date;
  readonly #insert: StatementSync;
  readonly #replace: StatementSync;
  readonly #delete: StatementSync;
  readonly #byUser: StatementSync;
  readonly #hasAny: StatementSync;

  /**
   * Abre (ou cria) a base e a tabela `memories`, sem alterar as demais. Não carrega o modelo.
   * @throws StoreUnavailableError
   */
  constructor(path: string, { embed = localEmbed, now = () => new Date() }: SqliteMemoryStoreOptions = {}) {
    this.#embed = embed;
    this.#now = now;
    const opened = openSqlite(path, { schema: SCHEMA, columns: EXPECTED_COLUMNS }, (db) => ({
      db,
      insert: db.prepare("INSERT INTO memories (user_id, fact, embedding, created_at) VALUES (?, ?, ?, ?)"),
      replace: db.prepare("UPDATE memories SET fact = ?, embedding = ?, created_at = ? WHERE id = ? AND user_id = ?"),
      delete: db.prepare("DELETE FROM memories WHERE id = ? AND user_id = ?"),
      byUser: db.prepare("SELECT id, fact, embedding, created_at FROM memories WHERE user_id = ? ORDER BY id DESC"),
      hasAny: db.prepare("SELECT 1 FROM memories WHERE user_id = ? LIMIT 1"),
    }));
    this._db = opened.db;
    this.#insert = opened.insert;
    this.#replace = opened.replace;
    this.#delete = opened.delete;
    this.#byUser = opened.byUser;
    this.#hasAny = opened.hasAny;
  }

  async remember(userId: string, fact: string, { signal }: RememberOptions = {}): Promise<Remembered> {
    const text = Fact.parse(fact);
    signal?.throwIfAborted();
    const embedding = await this.#vectorOf(text).finally(() => signal?.throwIfAborted());
    // Ler, comparar e gravar numa transação só: dois pedidos iguais ao mesmo tempo deixam um registro.
    return inTransaction(this._db, () => {
      const createdAt = this.#now().toISOString();
      const duplicate = findDuplicate(this.#scored(userId, embedding));
      if (duplicate) {
        this.#replace.run(text, toBlob(embedding), createdAt, parseMemoryId(duplicate.id)!, userId);
        return { memory: Memory.parse({ id: duplicate.id, fact: text, createdAt }), replaced: duplicate.fact };
      }
      const { lastInsertRowid } = this.#insert.run(userId, text, toBlob(embedding), createdAt);
      const id = formatMemoryId(Number(lastInsertRowid));
      return { memory: Memory.parse({ id, fact: text, createdAt }), replaced: null };
    });
  }

  async recall(userId: string, query: string, k: number = RECALL_LIMIT): Promise<RecalledMemory[]> {
    if (this.#hasAny.get(userId) === undefined) return []; // nada a comparar: não carrega o modelo
    const q = await this.#vectorOf(query);
    return selectRecall(this.#scored(userId, q), k);
  }

  async forget(userId: string, id: string): Promise<void> {
    const n = parseMemoryId(id);
    if (n === undefined || this.#delete.run(n, userId).changes === 0) throw new MemoryNotFoundError(id);
  }

  async #vectorOf(text: string): Promise<Float32Array> {
    try {
      return await this.#embed(text);
    } catch (error) {
      throw new MemoryUnavailableError(error);
    }
  }

  /** Todos os fatos da pessoa, com a proximidade de `q` e sem o vetor. */
  #scored(userId: string, q: Float32Array): RecalledMemory[] {
    return this._all(userId).map(({ embedding, ...memory }) => ({ ...memory, score: dot(q, embedding) }));
  }

  /** Todos os fatos da pessoa, do mais novo ao mais antigo. */
  _all(userId: string): StoredMemory[] {
    return this.#byUser.all(userId).map((row) => ({
      ...Memory.parse({ id: formatMemoryId(Number(row.id)), fact: row.fact, createdAt: row.created_at }),
      embedding: fromBlob(row.embedding),
    }));
  }

  close(): void {
    if (this._db.isOpen) this._db.close();
  }
}
