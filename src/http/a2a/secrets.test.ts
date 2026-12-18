// A chave nunca aparece (021, caso 15, SC-004): nem no log, nem nas respostas, nem na base, em todos os caminhos do A2A.
import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import { after, before, describe, it } from "node:test";
import { KEY_READ, KEY_WRITE, rpc, send, startA2a, type A2aHarness, type RpcReply } from "./testing/harness.ts";

const KEYS = [KEY_READ, KEY_WRITE];

function tablesOf(db: DatabaseSync): string {
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => String(row.name));
  return names.map((name) => JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all())).join("\n");
}

describe("a chave não vaza (caso 15)", () => {
  let h: A2aHarness;
  const replies: RpcReply[] = [];
  const keep = async (reply: Promise<RpcReply>) => {
    const done = await reply;
    replies.push(done);
    return done;
  };

  before(async () => {
    h = await startA2a({ tasksPerHour: 2 });
    const ok = await keep(rpc(h, "SendMessage", send("alertas?")));
    await keep(rpc(h, "SendMessage", send("ação", { messageId: "w-1" }), { key: KEY_WRITE }));
    await keep(rpc(h, "SendMessage", send("x"), { key: `${KEY_READ}x` })); // 401
    await keep(rpc(h, "SendMessage", { message: { messageId: "", role: "ROLE_USER", parts: [] } })); // -32602
    await keep(rpc(h, "SendMessage", send("falha #503"))); // tarefa que falhou
    await keep(rpc(h, "GetTask", { id: ok.body.result.task.id }));
    await keep(rpc(h, "GetTask", { id: "nao-existe" })); // -32001
    await keep(rpc(h, "SendMessage", send("de novo", { contextId: ok.body.result.task.contextId }))); // limite (2/h; o -32602 não conta): 429
    await keep(rpc(h, "SendMessage", send("x"), { version: null })); // -32009
  });
  after(() => h.close());

  it("os caminhos foram percorridos", () => {
    assert.deepEqual(
      replies.map((r) => r.status),
      [200, 200, 401, 200, 200, 200, 200, 429, 200],
    );
  });

  it("nem no log", () => {
    const text = h.stderr.join("\n");
    for (const key of KEYS) assert.ok(!text.includes(key), "chave no log");
  });

  it("nem nas respostas, corpo ou cabeçalhos", () => {
    for (const reply of replies) {
      const text = JSON.stringify(reply.body) + JSON.stringify([...reply.headers.entries()]);
      for (const key of KEYS) assert.ok(!text.includes(key), "chave numa resposta");
    }
  });

  it("nem na base", () => {
    const text = tablesOf(h.requests._db) + tablesOf(h.conversations._db);
    assert.ok(text.includes("alertas?"), "a varredura precisa enxergar a base");
    for (const key of KEYS) assert.ok(!text.includes(key), "chave na base");
  });
});
