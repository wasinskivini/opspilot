// Abertura de uma base SQLite (node:sqlite), comum aos stores: pasta, conexão, DDL, conferência das
// colunas e tradução de erro. Extraído do SqliteOpsStore na feature 007 (research R2).
//
// `schema` é sempre SQL constante, sem valores (regras de SQL: sqlite-ops-store.ts).
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { StoreUnavailableError } from "./ops-store.ts";
import { displayPath } from "./paths.ts";

export interface SqliteLayout {
  /** DDL idempotente (`IF NOT EXISTS`): também roda sobre uma base que já existe. */
  schema: string;
  /** Colunas esperadas por tabela, na ordem do DDL. */
  columns: Readonly<Record<string, readonly string[]>>;
}

/**
 * Abre (ou cria) a base, aplica o DDL e confere a estrutura. `setup` roda com a conexão aberta; se
 * ele ou qualquer passo falhar, a conexão é fechada antes de lançar.
 * @throws StoreUnavailableError
 */
export function openSqlite<T>(path: string, { schema, columns }: SqliteLayout, setup: (db: DatabaseSync) => T): T {
  const shown = displayPath(path);

  if (path !== ":memory:") {
    try {
      mkdirSync(dirname(path), { recursive: true });
    } catch {
      throw new StoreUnavailableError(`não foi possível criar a pasta de ${shown}`);
    }
  }

  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(path, { timeout: 5000 });
    db.exec(schema);
    assertExpectedStructure(db, columns, shown);
    return setup(db);
  } catch (error) {
    if (db?.isOpen) db.close();
    throw toUnavailable(error, shown);
  }
}

/** Roda `work` inteiro numa transação de escrita; em erro, desfaz tudo e relança. */
export function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function assertExpectedStructure(db: DatabaseSync, columns: SqliteLayout["columns"], shown: string): void {
  const columnsOf = db.prepare("SELECT name FROM pragma_table_info(?) ORDER BY cid");
  for (const [table, expected] of Object.entries(columns)) {
    const actual = columnsOf.all(table).map((row) => row.name);
    if (actual.length !== expected.length || expected.some((column, i) => actual[i] !== column)) {
      throw new StoreUnavailableError(
        `base SQLite em ${shown} tem estrutura incompatível (tabela ${table}); apague o arquivo para recriá-la`,
      );
    }
  }
}

/** Traduz uma falha de abertura pelo código primário do SQLite. Nunca inclui stack. */
function toUnavailable(error: unknown, shown: string): StoreUnavailableError {
  if (error instanceof StoreUnavailableError) return error;
  const errcode = (error as { errcode?: unknown }).errcode;
  switch (typeof errcode === "number" ? errcode & 0xff : undefined) {
    case 26: // SQLITE_NOTADB
      return new StoreUnavailableError(`${shown} não é uma base SQLite (apague o arquivo para recriá-la)`);
    case 14: // SQLITE_CANTOPEN
      return new StoreUnavailableError(
        `não foi possível abrir a base em ${shown} (confira o caminho e as permissões)`,
      );
    case 5: // SQLITE_BUSY
      return new StoreUnavailableError(`base em ${shown} ocupada por outro processo`);
    default:
      return new StoreUnavailableError(
        `não foi possível usar a base em ${shown}: ${error instanceof Error ? error.message : String(error)}`,
      );
  }
}
