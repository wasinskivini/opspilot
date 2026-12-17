// Seed (Controller/CLI): leva a base SQLite de OPSPILOT_DB ao cenário Mercadinho. Apaga os
// incidentes, restaura serviços, alertas e runbooks e reinicia a sequência INC-. Idempotente.
//   npm run seed                              → ./data/opspilot.db
//   OPSPILOT_DB=/tmp/ops.db npm run seed      → outra base
// Contrato: specs/004-sqlite-ops-store/contracts/cli.md ("npm run seed")
import { parseArgs } from "node:util";
import { loadStoreEnv } from "../config/env.ts";
import { displayPath } from "../store/paths.ts";
import { SqliteOpsStore } from "../store/sqlite-ops-store.ts";
import { StoreUnavailableError } from "../store/ops-store.ts";

export class SeedUsageError extends Error {
  constructor(received: string) {
    super(
      `flag desconhecida "${received}". O seed não aceita flags; use OPSPILOT_DB para escolher a base\n` +
        "uso: npm run seed",
    );
    this.name = "SeedUsageError";
  }
}

/** O seed não tem flags nem argumentos: qualquer um vira erro de uso. */
export function parseSeedArgs(argv: string[]): Record<string, never> {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: {}, allowPositionals: true, strict: true });
  } catch (e) {
    const received = /'(--?[\w-]+)/.exec((e as Error).message)?.[1] ?? argv[0] ?? "";
    throw new SeedUsageError(received);
  }
  const [extra] = parsed.positionals;
  if (extra !== undefined) throw new SeedUsageError(extra);
  return {};
}

async function main(argv: string[]): Promise<number> {
  let store: SqliteOpsStore;
  try {
    parseSeedArgs(argv);
    store = new SqliteOpsStore(loadStoreEnv(process.env).dbPath);
  } catch (e) {
    if (e instanceof SeedUsageError || e instanceof StoreUnavailableError) {
      console.error(`seed falhou: ${e.message}`);
      return 2;
    }
    throw e;
  }

  try {
    await store.reset();
    const { services, alerts, runbooks } = store.snapshot();
    const firing = alerts.filter((a) => a.status === "firing").length;
    console.log(
      `seed ok: ${services.length} services, ${alerts.length} alerts ` +
        `(${firing} firing, ${alerts.length - firing} resolved), ${runbooks.length} runbooks`,
    );
    console.log(`base: ${displayPath(store.path)}`);
    return 0;
  } catch (e) {
    console.error(`seed falhou: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  } finally {
    store.close();
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
