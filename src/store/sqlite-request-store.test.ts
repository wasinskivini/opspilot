// Store dos pedidos (015): casos de specs/015-request-trace/contracts/request-store.md.
// Quase tudo em `:memory:`; arquivo temporário (fora de data/) só para reabertura e base anterior.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { RequestNotFoundError } from "../domain/errors.ts";
import { SqliteMemoryStore } from "../memory/memory-store.ts";
import { fakeEmbed } from "../memory/testing/fake-embed.ts";
import { StoreUnavailableError } from "./ops-store.ts";
import type { RequestRecord } from "./request-store.ts";
import { SqliteConversationStore } from "./sqlite-conversation-store.ts";
import { SqliteOpsStore } from "./sqlite-ops-store.ts";
import { SqliteRequestStore } from "./sqlite-request-store.ts";

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

const METRICS = {
  llmCalls: 3,
  latencyMs: 812.25,
  historyMessages: 2,
  promptTokens: 1500,
  modelUsed: "p/principal",
  contextBreakdown: { instructions: 10, tools: 20, history: 0, memories: 0, message: 5, execution: 7 },
  contextCuts: { messages: 1, memories: 0, summary: false },
};

const record = (over: Partial<RequestRecord> = {}): RequestRecord => ({
  id: ID,
  startedAt: "2026-12-15T18:40:02.113Z",
  durationMs: 820.5,
  outcome: "completed",
  status: 200,
  errorCode: null,
  conversationId: "conversa-1",
  userId: "ana",
  message: "quais alertas?",
  route: "react",
  stoppedBy: "answer",
  client: null,
  messageId: null,
  metrics: METRICS,
  events: [
    { node: "roteador", type: "route", route: "react", reason: "consulta", source: "router" },
    { node: "react", type: "action", tool: "list_alerts", args: { status: "firing" } },
    { node: "react", type: "observation", tool: "list_alerts", result: { alerts: [{ id: "ALT-001" }] } },
    { node: "resposta", type: "answer", text: "há 1 alerta" },
  ],
  ...over,
});

const NO_RESULT = { route: null, stoppedBy: null, metrics: null, events: [] };
const memory = () => new SqliteRequestStore(":memory:");
const count = (store: SqliteRequestStore, table: "requests" | "trace_events") =>
  Number(store._db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n);

const dirs: string[] = [];
async function tempDb(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "opspilot-requests-"));
  dirs.push(dir);
  return join(dir, "base.db");
}
after(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true });
});

describe("SqliteRequestStore: gravar e ler", () => {
  const cases: Array<[string, RequestRecord]> = [
    ["respondido", record()],
    ["sem userId e sem promptTokens", record({ userId: null, metrics: { ...METRICS, promptTokens: null } })],
    ["falha depois do resultado", record({ outcome: "failed", status: 503, errorCode: "MODEL_UNAVAILABLE", stoppedBy: "error" })],
    ["falha antes do roteador", record({ outcome: "failed", status: 504, errorCode: "TIMEOUT", conversationId: null, ...NO_RESULT })],
    ["cliente que saiu", record({ outcome: "client_closed", status: null, ...NO_RESULT })],
  ];
  for (const [label, saved] of cases) {
    it(`${label}: volta igual`, async () => {
      const store = memory();
      await store.save(saved);
      assert.deepEqual(await store.load(ID), saved);
    });
  }

  it("eventos: seq a partir de 0, com node e type em colunas e o evento inteiro no payload", async () => {
    const store = memory();
    const saved = record();
    await store.save(saved);
    const rows = store._db.prepare("SELECT seq, node, type, payload FROM trace_events ORDER BY seq").all();
    assert.deepEqual(
      rows.map((r) => [r.seq, r.node, r.type, JSON.parse(String(r.payload))]),
      saved.events.map((e, seq) => [seq, e.node, e.type, e]),
    );
  });

  it("a ordem vem de seq, mesmo com mais de 10 eventos e gravações intercaladas", async () => {
    const store = memory();
    const events = Array.from({ length: 25 }, (_, i) => ({ node: "react", type: "thought", text: `passo ${i}` }));
    await store.save(record({ events }));
    await store.save(record({ id: OTHER, events: [{ node: "react", type: "thought", text: "de outro pedido" }] }));
    assert.deepEqual((await store.load(ID)).events, events);
    assert.equal((await store.load(OTHER)).events.length, 1);
  });

  it("texto com aspas, SQL, emoji e quebra de linha volta igual", async () => {
    const store = memory();
    const text = "'); DROP TABLE requests; -- \"x\" 🔥\nlinha 2\0fim";
    const saved = record({ userId: "o'ana", message: "a'b\n🔥", events: [{ node: "react", type: "thought", text }] });
    await store.save(saved);
    assert.deepEqual(await store.load(ID), saved);
  });

  it("id inexistente ou malformado: RequestNotFoundError, sem repetir o id", async () => {
    const store = memory();
    await store.save(record());
    for (const id of [OTHER, "", "'; DROP TABLE requests; --", `${ID} `, ID.slice(0, 8)]) {
      await assert.rejects(store.load(id), (error: unknown) => {
        assert.ok(error instanceof RequestNotFoundError);
        assert.equal(error.code, "REQUEST_NOT_FOUND");
        assert.equal(error.message, "Pedido não encontrado.");
        return true;
      });
    }
  });
});

describe("SqliteRequestStore: tudo ou nada (FR-008)", () => {
  it("falha num evento do meio não deixa o pedido nem os eventos anteriores", async () => {
    const store = memory();
    store._db.exec(`CREATE TRIGGER quebra BEFORE INSERT ON trace_events WHEN NEW.seq = 2
      BEGIN SELECT RAISE(ABORT, 'disco cheio'); END`);
    await assert.rejects(store.save(record()), /disco cheio/);
    assert.equal(count(store, "requests"), 0);
    assert.equal(count(store, "trace_events"), 0);
    await assert.rejects(store.load(ID), RequestNotFoundError);
    // A transação foi desfeita: a conexão continua servindo.
    store._db.exec("DROP TRIGGER quebra");
    await store.save(record());
    assert.equal((await store.load(ID)).events.length, 4);
  });

  it("id repetido é recusado, e o primeiro registro não muda", async () => {
    const store = memory();
    await store.save(record());
    await assert.rejects(store.save(record({ message: "outra" })));
    assert.deepEqual(await store.load(ID), record());
  });

  const invalid: Array<[string, Partial<RequestRecord>]> = [
    ["id fora do formato", { id: "REQ-1" }],
    ["desfecho desconhecido", { outcome: "talvez" as never }],
    ["completed sem status", { status: null }],
    ["client_closed com status", { outcome: "client_closed" }],
    ["failed sem código", { outcome: "failed", status: 500 }],
    ["código sem failed", { errorCode: "INTERNAL" }],
    ["métricas sem stoppedBy", { stoppedBy: null }],
    ["stoppedBy sem métricas", { metrics: null }],
    ["duração negativa", { durationMs: -1 }],
    ["evento sem node", { events: [{ type: "thought" } as never] }],
  ];
  for (const [label, over] of invalid) {
    it(`${label}: recusado antes de gravar`, async () => {
      const store = memory();
      await assert.rejects(store.save(record(over)), { name: "ZodError" });
      assert.equal(count(store, "requests"), 0);
    });
  }

  it("a própria base recusa desfecho incoerente, evento órfão e JSON quebrado", async () => {
    const store = memory();
    await store.save(record());
    const run = (sql: string) => () => store._db.exec(sql);
    assert.throws(run("UPDATE requests SET outcome = 'talvez'"), /CHECK/);
    assert.throws(run("UPDATE requests SET status = NULL"), /CHECK/);
    assert.throws(run("UPDATE requests SET error_code = 'X'"), /CHECK/);
    assert.throws(run("UPDATE requests SET duration_ms = -1"), /CHECK/);
    assert.throws(run("UPDATE trace_events SET payload = '{' WHERE seq = 0"), /CHECK/);
    assert.throws(run(`INSERT INTO trace_events VALUES ('${OTHER}', 0, 'react', 'thought', '{}')`), /FOREIGN KEY/);
    store._db.exec("DELETE FROM requests");
    assert.equal(count(store, "trace_events"), 0, "apagar o pedido apaga os eventos");
  });
});

describe("SqliteRequestStore: listSince (016)", () => {
  const at = (id: string, startedAt: string, over: Partial<RequestRecord> = {}) => record({ id, startedAt, ...over });
  const THIRD = "33333333-3333-4333-8333-333333333333";

  it("os que começaram a partir do instante, do mais antigo para o mais novo, só com o que as contas usam", async () => {
    const store = memory();
    await store.save(at(OTHER, "2026-12-15T12:00:00.001Z", { outcome: "failed", status: 504, errorCode: "TIMEOUT", ...NO_RESULT }));
    await store.save(at(THIRD, "2026-12-15T11:59:59.999Z"));
    await store.save(at(ID, "2026-12-15T12:00:00.000Z"));
    assert.deepEqual(await store.listSince("2026-12-15T12:00:00.000Z"), [
      { route: "react", model: "p/principal", switchedFrom: null, outcome: "completed", durationMs: 820.5, promptTokens: 1500, client: null },
      { route: null, model: null, switchedFrom: null, outcome: "failed", durationMs: 820.5, promptTokens: null, client: null },
    ]);
    assert.deepEqual(await store.listSince("2027-01-01T00:00:00.000Z"), []);
  });

  it("diz de que modelo o pedido trocou, mesmo sem métricas", async () => {
    const store = memory();
    const events = [...record().events, { node: "react", type: "fallback", from: "p/principal", to: "p/reserva", failure: "HTTP 503", attempts: 2 }];
    await store.save(record({ events }));
    await store.save(at(OTHER, "2026-12-15T18:41:00.000Z"));
    assert.deepEqual((await store.listSince("2026-12-15T00:00:00.000Z")).map((f) => f.switchedFrom), ["p/principal", null]);
  });

  it("uma base da 015, sem o índice novo, abre sem perder os registros", async () => {
    const path = await tempDb();
    const first = new SqliteRequestStore(path);
    await first.save(record());
    first._db.exec("DROP INDEX requests_by_start");
    first.close();
    const second = new SqliteRequestStore(path);
    assert.equal((await second.listSince("2026-12-15T00:00:00.000Z")).length, 1);
    assert.deepEqual(await second.load(ID), record());
    second.close();
  });
});

describe("SqliteRequestStore: base", () => {
  it("o registro sobrevive a fechar e reabrir", async () => {
    const path = await tempDb();
    const first = new SqliteRequestStore(path);
    await first.save(record());
    first.close();
    first.close(); // repetir não lança
    const second = new SqliteRequestStore(path);
    assert.deepEqual(await second.load(ID), record());
    second.close();
  });

  it("uma base anterior à 015 ganha as tabelas, sem perder nada", async () => {
    const path = await tempDb();
    const ops = new SqliteOpsStore(path);
    const conversations = new SqliteConversationStore(path);
    const memories = new SqliteMemoryStore(path, { embed: fakeEmbed().embed });
    const incident = await ops.openIncident({ service: "checkout-api", title: "Fora do ar", severity: "high" });
    await conversations.append("c1", [{ role: "user", content: "oi" }]);
    await memories.remember("ana", "prefere respostas curtas");
    const snapshot = () =>
      ["services", "alerts", "incidents", "runbooks", "messages", "conversation_summaries", "memories"].map((table) =>
        ops._db.prepare(`SELECT * FROM ${table}`).all(),
      );
    const before = snapshot();

    const requests = new SqliteRequestStore(path);
    await requests.save(record());
    assert.deepEqual(snapshot(), before);
    assert.ok(incident.id);

    for (const store of [requests, memories, conversations, ops]) store.close();
    for (const reopen of [() => new SqliteOpsStore(path), () => new SqliteConversationStore(path)]) reopen().close();
  });

  it("tabela com outras colunas é recusada ao abrir", async () => {
    const path = await tempDb();
    const first = new SqliteRequestStore(path);
    first._db.exec("ALTER TABLE requests ADD COLUMN extra TEXT");
    first.close();
    assert.throws(() => new SqliteRequestStore(path), (e: unknown) => e instanceof StoreUnavailableError && /requests/.test(e.message));
  });
});

describe("SqliteRequestStore: origem do A2A (021, contracts/http.md)", () => {
  const A2A = { client: "deploy", messageId: "m-1", userId: null } as const;
  const origins = (store: SqliteRequestStore) => store._db.prepare("SELECT * FROM request_origins").all();

  it("1. pedido do /chat: client e messageId null, e nenhuma origem", async () => {
    const store = memory();
    await store.save(record());
    const loaded = await store.load(ID);
    assert.equal(loaded.client, null);
    assert.equal(loaded.messageId, null);
    assert.deepEqual(origins(store), []);
  });

  it("2. pedido do A2A: grava e lê a origem, na mesma transação", async () => {
    const store = memory();
    await store.save(record(A2A));
    assert.deepEqual(await store.load(ID), record(A2A));
    assert.equal(origins(store).length, 1);

    // Se a origem falhar, nada fica: nem o pedido, nem os eventos.
    store._db.exec("CREATE TRIGGER falha BEFORE INSERT ON request_origins BEGIN SELECT RAISE(ABORT, 'falha'); END");
    await assert.rejects(store.save(record({ ...A2A, id: OTHER, messageId: "m-2" })));
    await assert.rejects(store.load(OTHER), RequestNotFoundError);
    assert.equal(count(store, "requests"), 1);
    assert.equal(count(store, "trace_events"), record().events.length);
  });

  it("os dois campos vêm juntos", async () => {
    const store = memory();
    for (const half of [{ client: "deploy", messageId: null }, { client: null, messageId: "m-1" }]) {
      await assert.rejects(store.save(record(half)));
    }
  });

  it("3. a mesma mensagem do mesmo cliente duas vezes: o segundo save lança e não grava", async () => {
    const store = memory();
    await store.save(record(A2A));
    await assert.rejects(store.save(record({ ...A2A, id: OTHER })));
    await assert.rejects(store.load(OTHER), RequestNotFoundError);
    // Outro cliente pode usar o mesmo messageId.
    await store.save(record({ ...A2A, id: OTHER, client: "orquestrador" }));
    assert.equal(await store.findByMessage("deploy", "m-1"), ID);
    assert.equal(await store.findByMessage("orquestrador", "m-1"), OTHER);
    assert.equal(await store.findByMessage("deploy", "m-9"), null);
  });

  it("4. loadFor: só o pedido do próprio cliente", async () => {
    const store = memory();
    await store.save(record(A2A));
    await store.save(record({ id: OTHER }));
    assert.deepEqual(await store.loadFor("deploy", ID), record(A2A));
    await assert.rejects(store.loadFor("orquestrador", ID), RequestNotFoundError);
    await assert.rejects(store.loadFor("deploy", OTHER), RequestNotFoundError);
    await assert.rejects(store.loadFor("deploy", "nao-existe"), RequestNotFoundError);
  });

  it("5. ownsContext: só o cliente que tem pedido naquela conversa", async () => {
    const store = memory();
    await store.save(record({ ...A2A, conversationId: "c-a2a" }));
    await store.save(record({ id: OTHER, conversationId: "c-chat" }));
    assert.equal(await store.ownsContext("deploy", "c-a2a"), true);
    assert.equal(await store.ownsContext("orquestrador", "c-a2a"), false);
    assert.equal(await store.ownsContext("deploy", "c-chat"), false);
    assert.equal(await store.ownsContext("deploy", "c-nenhuma"), false);
  });

  it("listSince traz o cliente", async () => {
    const store = memory();
    await store.save(record(A2A));
    await store.save(record({ id: OTHER, startedAt: "2026-12-15T18:41:00.000Z" }));
    assert.deepEqual((await store.listSince("2026-12-15T00:00:00.000Z")).map((f) => f.client), ["deploy", null]);
  });

  it("6. uma base de antes da 021 abre, ganha a tabela e não perde os pedidos", async () => {
    const path = await tempDb();
    const first = new SqliteRequestStore(path);
    await first.save(record());
    first._db.exec("DROP TABLE request_origins");
    first.close();
    const second = new SqliteRequestStore(path);
    assert.deepEqual(await second.load(ID), record());
    await second.save(record({ ...A2A, id: OTHER }));
    assert.equal((await second.loadFor("deploy", OTHER)).client, "deploy");
    second.close();
  });
});
