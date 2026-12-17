// Store SQLite: a suíte de contrato em `:memory:`, as garantias da própria base (CHECK, chaves
// estrangeiras, texto hostil, SQL literal) e o ciclo de vida (seed, reset, snapshot, abertura).
// Só o teste de persistência usa arquivo, num diretório temporário fora de data/.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";
import { AlertStatus, IncidentStatus, ServiceTier, Severity } from "../domain/schemas.ts";
import { SqliteOpsStore } from "./sqlite-ops-store.ts";
import { StoreUnavailableError } from "./ops-store.ts";
import { describeStoreContract } from "./testing/store-contract.ts";

const T1 = "2026-12-02T10:00:00.000Z";
const NOW = () => new Date(T1);

describeStoreContract("SqliteOpsStore", {
  setup: async (now) => new SqliteOpsStore(":memory:", { now }),
});

// Contagem por tabela, com SQL literal também no teste.
const COUNT_SQL = {
  services: "SELECT COUNT(*) AS n FROM services",
  alerts: "SELECT COUNT(*) AS n FROM alerts",
  incidents: "SELECT COUNT(*) AS n FROM incidents",
  runbooks: "SELECT COUNT(*) AS n FROM runbooks",
} as const;

function counts(store: SqliteOpsStore): Record<keyof typeof COUNT_SQL, number> {
  const n = (sql: string) => Number((store._db.prepare(sql).get() as { n: number }).n);
  return {
    services: n(COUNT_SQL.services),
    alerts: n(COUNT_SQL.alerts),
    incidents: n(COUNT_SQL.incidents),
    runbooks: n(COUNT_SQL.runbooks),
  };
}

const SEEDED = { services: 5, alerts: 6, incidents: 0, runbooks: 3 };

// ---------------------------------------------------------------------------------------------
// Garantias da própria base
// ---------------------------------------------------------------------------------------------

describe("SqliteOpsStore: CHECK em todo domínio fechado", () => {
  type Write = (db: DatabaseSync, value: string, i: number) => void;
  const cases: Array<{ column: string; valid: readonly string[]; write: Write }> = [
    {
      column: "services.tier",
      valid: ServiceTier.options,
      write: (db, value, i) => db.prepare("INSERT INTO services (name, tier) VALUES (?, ?)").run(`svc-${i}`, value),
    },
    {
      column: "alerts.severity",
      valid: Severity.options,
      write: (db, value, i) =>
        db
          .prepare(
            "INSERT INTO alerts (id, service, title, severity, status, fired_at) VALUES (?, 'auth', 't', ?, 'firing', ?)",
          )
          .run(`ALT-1${i}0`, value, T1),
    },
    {
      column: "alerts.status",
      valid: AlertStatus.options,
      write: (db, value, i) =>
        db
          .prepare(
            "INSERT INTO alerts (id, service, title, severity, status, fired_at) VALUES (?, 'auth', 't', 'low', ?, ?)",
          )
          .run(`ALT-2${i}0`, value, T1),
    },
    {
      column: "incidents.severity",
      valid: Severity.options,
      write: (db, value, i) =>
        db
          .prepare(
            "INSERT INTO incidents (id, title, service, severity, status, opened_at) VALUES (?, 't', 'auth', ?, 'open', ?)",
          )
          .run(`INC-1${i}0`, value, T1),
    },
    {
      column: "incidents.status",
      valid: IncidentStatus.options,
      write: (db, value, i) =>
        db
          .prepare(
            "INSERT INTO incidents (id, title, service, severity, status, opened_at, resolved_at) VALUES (?, 't', 'auth', 'low', ?, ?, ?)",
          )
          .run(`INC-2${i}0`, value, T1, value === "resolved" ? T1 : null),
    },
  ];

  for (const { column, valid, write } of cases) {
    it(`${column}: recusa valor fora do domínio e não muda nada`, () => {
      const store = new SqliteOpsStore(":memory:", { now: NOW });
      const before = counts(store);
      assert.throws(() => write(store._db, "invalido", 9), /CHECK constraint failed/);
      assert.deepEqual(counts(store), before);
    });

    it(`${column}: aceita cada valor do enum zod (DDL e domínio batem)`, () => {
      const store = new SqliteOpsStore(":memory:", { now: NOW });
      valid.forEach((value, i) => assert.doesNotThrow(() => write(store._db, value, i), `${column} = ${value}`));
    });
  }

  it("coerência do incidente: resolved exige resolved_at; open não tem resolved_at nem summary", () => {
    const store = new SqliteOpsStore(":memory:", { now: NOW });
    const insert = store._db.prepare(
      "INSERT INTO incidents (id, title, service, severity, status, opened_at, resolved_at, summary) VALUES (?, 't', 'auth', 'low', ?, ?, ?, ?)",
    );
    assert.doesNotThrow(() => insert.run("INC-901", "resolved", T1, T1, null));
    assert.throws(() => insert.run("INC-902", "resolved", T1, null, null), /CHECK constraint failed/);
    assert.throws(() => insert.run("INC-903", "open", T1, T1, null), /CHECK constraint failed/);
    assert.throws(() => insert.run("INC-904", "open", T1, null, "resumo"), /CHECK constraint failed/);
    assert.deepEqual(
      (store._db.prepare("SELECT id FROM incidents ORDER BY id").all() as Array<{ id: string }>).map((r) => r.id),
      ["INC-901"],
    );
  });

  it("chaves estrangeiras: alerta, incidente e runbook só para serviço existente", () => {
    const store = new SqliteOpsStore(":memory:", { now: NOW });
    const before = counts(store);
    assert.throws(
      () =>
        store._db
          .prepare(
            "INSERT INTO alerts (id, service, title, severity, status, fired_at) VALUES ('ALT-900', 'fantasma', 't', 'low', 'firing', ?)",
          )
          .run(T1),
      /FOREIGN KEY constraint failed/,
    );
    assert.throws(
      () =>
        store._db
          .prepare(
            "INSERT INTO incidents (id, title, service, severity, status, opened_at) VALUES ('INC-900', 't', 'fantasma', 'low', 'open', ?)",
          )
          .run(T1),
      /FOREIGN KEY constraint failed/,
    );
    assert.throws(
      () => store._db.prepare("INSERT INTO runbooks (service, content) VALUES ('fantasma', 'x')").run(),
      /FOREIGN KEY constraint failed/,
    );
    assert.deepEqual(counts(store), before);
  });

  it("tabelas estritas: um BLOB num campo de texto é recusado", () => {
    const store = new SqliteOpsStore(":memory:", { now: NOW });
    assert.throws(
      () => store._db.prepare("INSERT INTO runbooks (service, content) VALUES ('search', ?)").run(new Uint8Array([1, 2])),
      /cannot store BLOB value in TEXT column/,
    );
  });
});

describe("SqliteOpsStore: texto hostil é só texto", () => {
  it("título com aspas, ponto e vírgula e comando volta byte a byte; nenhuma tabela muda", async () => {
    const store = new SqliteOpsStore(":memory:", { now: NOW });
    const title = "Checkout'; DROP TABLE incidents; --";
    const opened = await store.openIncident({ title, service: "checkout-api", severity: "high" });
    assert.equal(opened.title, title);
    assert.equal((await store.listIncidents())[0]!.title, title);
    assert.deepEqual(counts(store), { ...SEEDED, incidents: 1 });
  });

  it("serviço com aspas vira SERVICE_NOT_FOUND, sem efeito na base", async () => {
    const store = new SqliteOpsStore(":memory:", { now: NOW });
    await assert.rejects(
      store.openIncident({ title: "x", service: "auth' OR '1'='1", severity: "low" }),
      /não existe/,
    );
    assert.deepEqual(counts(store), SEEDED);
  });
});

describe("SqliteOpsStore: SQL só literal (FR-005)", () => {
  const source = readFileSync(new URL("./sqlite-ops-store.ts", import.meta.url), "utf8");
  const literals = source.match(/`[^`]*`|"(?:[^"\\\n]|\\.)*"/g) ?? [];
  const sql = literals.filter((l) => /\b(SELECT|INSERT|UPDATE|DELETE|CREATE|BEGIN|COMMIT|ROLLBACK)\b/.test(l));

  it("encontra as instruções SQL do arquivo", () => {
    assert.ok(sql.length >= 10, `esperava as instruções do store, achou ${sql.length}`);
  });

  it("nenhum texto SQL tem interpolação", () => {
    for (const literal of sql) assert.ok(!literal.includes("${"), `SQL com interpolação: ${literal}`);
  });

  it("nenhum prepare/exec monta o SQL com +", () => {
    assert.doesNotMatch(source, /(?:\.prepare|\.exec|\bsql)\(\s*(?:`[^`]*`|"[^"]*"|[\w.]+)\s*\+/);
  });
});

// ---------------------------------------------------------------------------------------------
// Ciclo de vida
// ---------------------------------------------------------------------------------------------

describe("SqliteOpsStore: seed, reset e snapshot", () => {
  it("base nova recebe o cenário Mercadinho na abertura", () => {
    assert.deepEqual(counts(new SqliteOpsStore(":memory:", { now: NOW })), SEEDED);
  });

  it("reset duas vezes, com incidentes no meio: sempre 5/6/0/3 e a sequência recomeça", async () => {
    const store = new SqliteOpsStore(":memory:", { now: NOW });
    await store.openIncident({ title: "a", service: "auth", severity: "low" });
    await store.reset();
    await store.openIncident({ title: "b", service: "auth", severity: "low" });
    await store.openIncident({ title: "c", service: "auth", severity: "low" });
    await store.reset();
    assert.deepEqual(counts(store), SEEDED);
    assert.equal((await store.openIncident({ title: "d", service: "auth", severity: "low" })).id, "INC-001");
  });

  it("restore(snapshot) volta exatamente ao conteúdo do snapshot", async () => {
    const store = new SqliteOpsStore(":memory:", { now: NOW });
    await store.openIncident({ title: "antes", service: "payments", severity: "high" });
    const snapshot = store.snapshot();
    await store.openIncident({ title: "depois", service: "auth", severity: "low" });
    await store.resolveIncident("INC-001");
    store.restore(snapshot);
    assert.deepEqual(store.snapshot(), snapshot);
    assert.equal((await store.openIncident({ title: "de novo", service: "auth", severity: "low" })).id, "INC-002");
  });

  it("snapshot devolve cópias: mudar o retorno não altera a base", () => {
    const store = new SqliteOpsStore(":memory:", { now: NOW });
    store.snapshot().services.pop();
    assert.equal(store.snapshot().services.length, 5);
  });
});

const dir = await mkdtemp(join(tmpdir(), "opspilot-sqlite-"));
after(() => rm(dir, { recursive: true, force: true }));

describe("SqliteOpsStore: arquivo", () => {
  function unavailable(path: string): StoreUnavailableError {
    try {
      new SqliteOpsStore(path, { now: NOW }).close();
    } catch (e) {
      assert.ok(e instanceof StoreUnavailableError, `esperava StoreUnavailableError, veio ${String(e)}`);
      assert.doesNotMatch(e.message, /\n\s+at /, "sem stack trace na mensagem");
      return e;
    }
    assert.fail("deveria ter lançado StoreUnavailableError");
  }

  it("persiste entre aberturas e não semeia uma base com dados", async () => {
    const path = join(dir, "ops.db");
    const first = new SqliteOpsStore(path, { now: NOW });
    try {
      await first.openIncident({ title: "Checkout lento", service: "checkout-api", severity: "critical" });
      await first.openIncident({ title: "Erros 5xx", service: "payments", severity: "high" });
      await first.resolveIncident("INC-001", "Rollback do deploy 42");
    } finally {
      first.close();
    }
    const before = (() => {
      const s = new SqliteOpsStore(path, { now: NOW });
      try {
        return s.snapshot();
      } finally {
        s.close();
      }
    })();

    const second = new SqliteOpsStore(path, { now: NOW });
    try {
      const incidents = await second.listIncidents();
      assert.deepEqual(
        incidents.map((i) => [i.id, i.status]),
        [
          ["INC-001", "resolved"],
          ["INC-002", "open"],
        ],
      );
      assert.equal(incidents[0]!.resolvedAt, T1);
      assert.equal(incidents[0]!.summary, "Rollback do deploy 42");
      assert.deepEqual(second.snapshot(), before);
      assert.equal((await second.openIncident({ title: "x", service: "auth", severity: "low" })).id, "INC-003");
    } finally {
      second.close();
    }
  });

  it("cria as pastas que faltam", () => {
    const path = join(dir, "a", "b", "ops.db");
    new SqliteOpsStore(path, { now: NOW }).close();
    assert.ok(existsSync(path));
  });

  it(":memory: não cria arquivo", () => {
    new SqliteOpsStore(":memory:", { now: NOW }).close();
    assert.equal(existsSync(":memory:"), false);
  });

  it("arquivo que não é base SQLite", async () => {
    const path = join(dir, "texto.db");
    await writeFile(path, "isto é um arquivo de texto qualquer, não uma base SQLite. ".repeat(4));
    const e = unavailable(path);
    assert.match(e.message, /não é uma base SQLite/);
    assert.ok(e.message.includes(path), e.message);
  });

  it("pasta no lugar do arquivo", () => {
    const e = unavailable(dir);
    assert.match(e.message, /não foi possível abrir a base/);
    assert.ok(e.message.includes(dir), e.message);
  });

  it("estrutura incompatível: tabela sem uma coluna esperada", () => {
    const path = join(dir, "antiga.db");
    const raw = new DatabaseSync(path);
    raw.exec("CREATE TABLE services (name TEXT PRIMARY KEY)");
    raw.close();
    const e = unavailable(path);
    assert.match(e.message, /estrutura incompatível/);
    assert.match(e.message, /services/);
  });
});
