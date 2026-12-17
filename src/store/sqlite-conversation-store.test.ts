// Store de conversas (features 007 e 011): casos de contracts/conversation-store.md das duas specs.
// Quase tudo em `:memory:`; arquivo temporário (fora de data/) só para reabertura, bases antigas e desempenho.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";
import { ConversationNotFoundError } from "../domain/errors.ts";
import { MessageRole, type NewMessage } from "../domain/schemas.ts";
import { SqliteMemoryStore } from "../memory/memory-store.ts";
import { fakeEmbed } from "../memory/testing/fake-embed.ts";
import { StoreUnavailableError } from "./ops-store.ts";
import { SqliteConversationStore } from "./sqlite-conversation-store.ts";
import { SqliteOpsStore } from "./sqlite-ops-store.ts";

const T1 = "2026-12-11T10:00:00.000Z";
const NOW = () => new Date(T1);
const memory = () => new SqliteConversationStore(":memory:", { now: NOW });

const user = (content: string): NewMessage => ({ role: "user", content });
const assistant = (content: string): NewMessage => ({ role: "assistant", content });
const contents = (messages: ReadonlyArray<{ content: string }>) => messages.map((m) => m.content);
const count = (store: SqliteConversationStore) =>
  Number((store._db.prepare("SELECT COUNT(*) AS n FROM messages").get() as { n: number }).n);

// ---------------------------------------------------------------------------------------------

describe("SqliteConversationStore: texto volta igual", () => {
  const cases: Array<[label: string, text: string]> = [
    ["aspas e ponto e vírgula", "Checkout'; DROP TABLE messages; -- \"x\""],
    ["emoji e acentos", "🔥 produção caiu às 3h"],
    ["quebra de linha", "linha 1\nlinha 2\r\nlinha 3"],
    ["tabulação", "a\tb"],
    ["vazio", ""],
    ["espaços nas pontas", "  x  "],
  ];
  for (const [label, text] of cases) {
    it(label, async () => {
      const store = memory();
      const id = await store.create();
      await store.append(id, [user(text)]);
      assert.equal((await store.load(id)).messages[0]!.content, text);
    });
  }

  // Limitação conhecida do node:sqlite (research R10): a leitura corta o texto no NUL. Não aparece em
  // conversa digitada; o teste documenta que o corte fica só na própria mensagem.
  it("caractere NUL: o texto volta cortado nele, sem afetar as outras mensagens", async () => {
    const store = memory();
    const id = await store.create();
    await store.append(id, [user("antes\0depois"), assistant("resposta")]);
    assert.deepEqual(contents((await store.load(id)).messages), ["antes", "resposta"]);
  });
});

describe("SqliteConversationStore: create, append e load", () => {
  it("create devolve ids distintos, e a conversa só existe depois do primeiro append", async () => {
    const store = memory();
    const [a, b] = [await store.create(), await store.create()];
    assert.notEqual(a, b);
    assert.equal(count(store), 0);
    await assert.rejects(store.load(a), (e) => {
      assert.ok(e instanceof ConversationNotFoundError);
      assert.equal(e.conversationId, a);
      return true;
    });
    await store.append(a, [user("oi")]);
    assert.equal((await store.load(a)).messages.length, 1);
    await assert.rejects(store.load(b), ConversationNotFoundError);
  });

  it("devolve autoria, texto e data do relógio, na ordem de gravação mesmo com datas iguais", async () => {
    const store = memory();
    const id = await store.create();
    await store.append(id, [user("pergunta"), assistant("resposta")]);
    assert.deepEqual((await store.load(id)).messages, [
      { id: 1, role: "user", content: "pergunta", createdAt: T1 },
      { id: 2, role: "assistant", content: "resposta", createdAt: T1 },
    ]);
  });

  it("sem resumo, devolve todas as mensagens, da mais antiga para a mais nova", async () => {
    const store = memory();
    const id = await store.create();
    for (let i = 1; i <= 30; i += 2) await store.append(id, [user(`m${i}`), assistant(`m${i + 1}`)]);
    const { summary, messages } = await store.load(id);
    assert.equal(summary, null);
    assert.deepEqual(contents(messages), Array.from({ length: 30 }, (_, i) => `m${i + 1}`));
  });

  it("isola conversas intercaladas", async () => {
    const store = memory();
    const [a, b] = [await store.create(), await store.create()];
    await store.append(a, [user("a1")]);
    await store.append(b, [user("b1")]);
    await store.append(a, [assistant("a2")]);
    await store.append(b, [assistant("b2")]);
    assert.deepEqual(contents((await store.load(a)).messages), ["a1", "a2"]);
    assert.deepEqual(contents((await store.load(b)).messages), ["b1", "b2"]);
  });

  it("append é tudo ou nada: uma mensagem recusada pela base desfaz as anteriores", async () => {
    const store = memory();
    const id = await store.create();
    await assert.rejects(
      store.append(id, [user("a"), { role: "system", content: "b" } as unknown as NewMessage]),
      /CHECK constraint failed/,
    );
    assert.equal(count(store), 0);
    await store.append(id, [user("depois")]); // a transação foi encerrada
    assert.equal(count(store), 1);
  });
});

describe("SqliteConversationStore: resumo (011)", () => {
  /** Duas conversas intercaladas, com 4 mensagens cada: ids ímpares e pares. */
  async function interleaved() {
    const store = memory();
    const [a, b] = [await store.create(), await store.create()];
    for (let i = 1; i <= 4; i++) {
      await store.append(a, [user(`a${i}`)]);
      await store.append(b, [user(`b${i}`)]);
    }
    return { store, a, b };
  }

  it("load devolve o resumo e só as mensagens que ele não cobre; a outra conversa não muda", async () => {
    const { store, a, b } = await interleaved();
    const { messages } = await store.load(a);
    await store.saveSummary(a, { summary: "a1 e a2", coveredUntil: messages[1]!.id });

    const loaded = await store.load(a);
    assert.deepEqual(loaded.summary, { summary: "a1 e a2", coveredUntil: messages[1]!.id, updatedAt: T1 });
    assert.deepEqual(contents(loaded.messages), ["a3", "a4"]);
    assert.deepEqual(contents((await store.load(b)).messages), ["b1", "b2", "b3", "b4"]);
    assert.equal((await store.load(b)).summary, null);
    assert.equal(count(store), 8); // as mensagens cobertas continuam na tabela
  });

  it("resumo que cobre tudo: a conversa existe, sem mensagens a mostrar", async () => {
    const { store, a } = await interleaved();
    const last = (await store.load(a)).messages.at(-1)!.id;
    await store.saveSummary(a, { summary: "tudo", coveredUntil: last });
    assert.deepEqual((await store.load(a)).messages, []);
  });

  it("saveSummary substitui por um que cobre o mesmo ou mais, e ignora um que cobre menos (FR-014)", async () => {
    const { store, a } = await interleaved();
    const saved = async (summary: string, coveredUntil: number) => {
      await store.saveSummary(a, { summary, coveredUntil });
      return (await store.load(a)).summary?.summary;
    };
    assert.equal(await saved("até 3", 3), "até 3");
    assert.equal(await saved("até 1", 1), "até 3");
    assert.equal(await saved("até 3, de novo", 3), "até 3, de novo");
    assert.equal(await saved("até 5", 5), "até 5");
    const { n } = store._db.prepare("SELECT COUNT(*) AS n FROM conversation_summaries").get() as { n: number };
    assert.equal(n, 1);
  });

  it("recusa resumo vazio e cobertura que não é de uma mensagem, e mantém o anterior", async () => {
    const { store, a } = await interleaved();
    await store.saveSummary(a, { summary: "bom", coveredUntil: 1 });
    await assert.rejects(store.saveSummary(a, { summary: "", coveredUntil: 3 }), /CHECK constraint failed/);
    await assert.rejects(store.saveSummary("outra", { summary: "x", coveredUntil: 0 }), /CHECK constraint failed/);
    assert.equal((await store.load(a)).summary?.summary, "bom");
  });

  it("texto difícil volta igual", async () => {
    const { store, a } = await interleaved();
    const summary = "'); DROP TABLE messages; --\n- 🔥 decisão\t\"x\"";
    await store.saveSummary(a, { summary, coveredUntil: 1 });
    assert.equal((await store.load(a)).summary?.summary, summary);
  });
});

describe("SqliteConversationStore: garantias da base", () => {
  const insert = (store: SqliteConversationStore, role: string) =>
    store._db
      .prepare("INSERT INTO messages (conversation_id, role, content, created_at) VALUES ('c', ?, 'x', ?)")
      .run(role, T1);

  it("role: recusa valor fora do domínio e aceita cada valor do enum zod", () => {
    const store = memory();
    assert.throws(() => insert(store, "system"), /CHECK constraint failed/);
    assert.equal(count(store), 0);
    for (const role of MessageRole.options) assert.doesNotThrow(() => insert(store, role));
  });

  for (const file of ["sqlite-conversation-store.ts", "sqlite-db.ts"]) {
    it(`${file}: SQL só literal, sem interpolação nem concatenação`, () => {
      const source = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
      const literals = source.match(/`[^`]*`|"(?:[^"\\\n]|\\.)*"/g) ?? [];
      const sql = literals.filter((l) => /\b(SELECT|INSERT|UPDATE|DELETE|CREATE|BEGIN|COMMIT|ROLLBACK)\b/.test(l));
      assert.ok(sql.length >= 3, `esperava instruções SQL, achou ${sql.length}`);
      for (const literal of sql) assert.ok(!literal.includes("${"), `SQL com interpolação: ${literal}`);
      assert.doesNotMatch(source, /(?:\.prepare|\.exec|\bsql)\(\s*(?:`[^`]*`|"[^"]*"|[\w.]+)\s*\+/);
    });
  }
});

// ---------------------------------------------------------------------------------------------
// Arquivo: persistência, bases antigas e desempenho (US2, US3)
// ---------------------------------------------------------------------------------------------

const dir = await mkdtemp(join(tmpdir(), "opspilot-conversas-"));
after(() => rm(dir, { recursive: true, force: true }));

describe("SqliteConversationStore: arquivo", () => {
  it("mensagens e resumo persistem entre aberturas", async () => {
    const path = join(dir, "conversa.db");
    const first = new SqliteConversationStore(path, { now: NOW });
    const id = await first.create();
    await first.append(id, [user("um"), assistant("dois")]);
    await first.saveSummary(id, { summary: "um", coveredUntil: 1 });
    const before = await first.load(id);
    assert.deepEqual([before.summary?.summary, contents(before.messages)], ["um", ["dois"]]);
    first.close();

    const second = new SqliteConversationStore(path, { now: NOW });
    assert.deepEqual(await second.load(id), before);
    second.close();
  });

  it("base anterior à feature ganha a tabela sem perder dados; reset e restore não apagam mensagens", async () => {
    const path = join(dir, "antiga.db");
    const old = new SqliteOpsStore(path, { now: NOW });
    await old.openIncident({ title: "Checkout lento", service: "checkout-api", severity: "high" });
    const before = old.snapshot();
    old.close();

    const conversations = new SqliteConversationStore(path, { now: NOW });
    const ops = new SqliteOpsStore(path, { now: NOW });
    try {
      assert.deepEqual(ops.snapshot(), before);
      const id = await conversations.create();
      await conversations.append(id, [user("abriu?"), assistant("INC-001")]);
      await ops.reset();
      ops.restore(before);
      assert.deepEqual(contents((await conversations.load(id)).messages), ["abriu?", "INC-001"]);
    } finally {
      ops.close();
      conversations.close();
    }
  });

  it("base anterior à 011, com operações, conversas e memórias, ganha a tabela de resumos e mantém tudo", async () => {
    const path = join(dir, "antes-do-resumo.db");
    const ops = new SqliteOpsStore(path, { now: NOW });
    const memories = new SqliteMemoryStore(path, { embed: fakeEmbed().embed });
    const old = new SqliteConversationStore(path, { now: NOW });
    const id = await old.create();
    await old.append(id, [user("abriu?"), assistant("INC-001")]);
    await memories.remember("vini", "Cuido do checkout-api");
    old._db.exec("DROP TABLE conversation_summaries"); // como a 010 deixou a base
    old.close();

    const conversations = new SqliteConversationStore(path, { now: NOW });
    try {
      assert.equal((await conversations.load(id)).summary, null);
      assert.deepEqual(contents((await conversations.load(id)).messages), ["abriu?", "INC-001"]);
      assert.equal(memories._all("vini").length, 1);

      const before = ops.snapshot();
      await conversations.saveSummary(id, { summary: "INC-001 aberto", coveredUntil: 1 });
      await ops.reset(); // o mesmo que o seed
      ops.restore(before);
      assert.equal((await conversations.load(id)).summary?.summary, "INC-001 aberto");
      assert.equal(memories._all("vini").length, 1);
    } finally {
      conversations.close();
      memories.close();
      ops.close();
    }
  });

  for (const [table, ddl] of [
    ["messages", "CREATE TABLE messages (id INTEGER PRIMARY KEY, conversation_id TEXT, texto TEXT)"],
    ["conversation_summaries", "CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, texto TEXT)"],
  ] as const) {
    it(`tabela ${table} com outras colunas: StoreUnavailableError`, () => {
      const path = join(dir, `incompativel-${table}.db`);
      const raw = new DatabaseSync(path);
      raw.exec(ddl);
      raw.close();
      assert.throws(
        () => new SqliteConversationStore(path),
        (e) => e instanceof StoreUnavailableError && e.message.includes(`estrutura incompatível (tabela ${table})`),
      );
    });
  }

  it("com 1.000 mensagens, ler o histórico e gravar uma troca levam menos de 100 ms (SC-008)", async () => {
    const store = new SqliteConversationStore(join(dir, "longa.db"), { now: NOW });
    const id = await store.create();
    await store.append(id, Array.from({ length: 1000 }, (_, i) => (i % 2 ? assistant(`m${i}`) : user(`m${i}`))));
    const started = performance.now();
    assert.equal((await store.load(id)).messages.length, 1000);
    await store.append(id, [user("p"), assistant("r")]);
    const ms = performance.now() - started;
    store.close();
    assert.ok(ms < 100, `levou ${ms.toFixed(1)} ms`);
  });
});
