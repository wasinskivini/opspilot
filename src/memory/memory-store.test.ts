// Store de memórias (feature 008): casos de specs/008-semantic-memory/contracts/memory.md, com cálculo
// falso. Limites exatos só nas funções puras: em Float32, 0,92 vira 0,92000002 (research R7).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";
import { MemoryNotFoundError, MemoryUnavailableError } from "../domain/errors.ts";
import { RecalledMemory } from "../domain/schemas.ts";
import { StoreUnavailableError } from "../store/ops-store.ts";
import { SqliteConversationStore } from "../store/sqlite-conversation-store.ts";
import { SqliteOpsStore } from "../store/sqlite-ops-store.ts";
import { findDuplicate, selectRecall, SqliteMemoryStore } from "./memory-store.ts";
import { fakeEmbed, near, vector, type FakeEmbed } from "./testing/fake-embed.ts";

const T1 = "2026-12-11T10:00:00.000Z";

/** Relógio que avança um minuto a cada leitura, a partir de T1. */
function clock(): () => Date {
  let tick = 0;
  return () => new Date(Date.parse(T1) + 60_000 * tick++);
}

/** "pergunta" aponta para o eixo 0; os fatos de `scores` ficam à proximidade dada, cada um no seu eixo. */
function setup(scores: Record<string, number> = {}, path = ":memory:"): { store: SqliteMemoryStore; fake: FakeEmbed } {
  const vectors = Object.fromEntries(Object.entries(scores).map(([fact, score], i) => [fact, near(score, i + 1)]));
  const fake = fakeEmbed({ pergunta: vector(1), ...vectors });
  return { store: new SqliteMemoryStore(path, { embed: fake.embed, now: clock() }), fake };
}

const facts = (memories: ReadonlyArray<{ fact: string }>) => memories.map((m) => m.fact);
const rows = (store: SqliteMemoryStore) =>
  store._db.prepare("SELECT id, user_id, fact, created_at FROM memories ORDER BY id").all().map((r) => ({ ...r }));

// ---------------------------------------------------------------------------------------------

describe("selectRecall", () => {
  const scored = (score: number, createdAt = T1) => ({ score, createdAt });

  it("limite exclusivo: 0,3 não entra, 0,3001 entra", () => {
    assert.deepEqual(selectRecall([scored(0.3), scored(0.3001), scored(0.2999), scored(-1)]), [scored(0.3001)]);
  });

  it("traz os 3 mais próximos, em ordem, sem alterar a lista recebida", () => {
    const input = [0.5, 0.9, 0.4, 0.7].map((s) => scored(s));
    assert.deepEqual(selectRecall(input).map((m) => m.score), [0.9, 0.7, 0.5]);
    assert.deepEqual(input.map((m) => m.score), [0.5, 0.9, 0.4, 0.7]);
    assert.deepEqual(selectRecall(input, 1).map((m) => m.score), [0.9]);
  });

  it("empate: o mais recente primeiro", () => {
    const [older, newer] = [scored(0.5, "2026-12-01T00:00:00.000Z"), scored(0.5, "2026-12-02T00:00:00.000Z")];
    assert.deepEqual(selectRecall([older, newer]), [newer, older]);
  });

  it("lista vazia", () => {
    assert.deepEqual(selectRecall([]), []);
  });
});

describe("findDuplicate", () => {
  it("limite exclusivo: 0,92 não é duplicata, 0,9201 é", () => {
    assert.equal(findDuplicate([{ score: 0.92 }, { score: 0.5 }]), undefined);
    assert.deepEqual(findDuplicate([{ score: 0.9201 }]), { score: 0.9201 });
    assert.equal(findDuplicate([]), undefined);
  });

  it("entre várias, a mais próxima", () => {
    assert.deepEqual(findDuplicate([{ score: 0.93 }, { score: 0.99 }, { score: 0.95 }]), { score: 0.99 });
  });
});

describe("SqliteMemoryStore: remember e recall", () => {
  it("grava o fato aparado e o encontra pela proximidade, com id, data e similaridade", async () => {
    const { store } = setup({ "Prefiro ser chamado de Vini": 0.6 });
    const saved = await store.remember("vini", "  Prefiro ser chamado de Vini ");
    assert.deepEqual(saved, {
      memory: { id: "MEM-001", fact: "Prefiro ser chamado de Vini", createdAt: T1 },
      replaced: null,
    });

    const [found, ...rest] = await store.recall("vini", "pergunta");
    assert.deepEqual(rest, []);
    const { score, ...memory } = RecalledMemory.parse(found);
    assert.deepEqual(memory, saved.memory);
    assert.ok(Math.abs(score - 0.6) < 1e-6, `score ${score}`);
    assert.deepEqual(Object.keys(found!).sort(), ["createdAt", "fact", "id", "score"]); // sem usuário nem vetor
  });

  it("traz no máximo 3, do mais próximo ao menos próximo, e aceita outro k", async () => {
    const { store } = setup({ a: 0.4, b: 0.8, c: 0.6, d: 0.5, longe: 0.2 });
    for (const fact of ["a", "b", "c", "d", "longe"]) await store.remember("vini", fact);
    assert.deepEqual(facts(await store.recall("vini", "pergunta")), ["b", "c", "d"]);
    assert.deepEqual(facts(await store.recall("vini", "pergunta", 10)), ["b", "c", "d", "a"]);
  });

  it("usuário sem fatos: lista vazia, sem chamar o cálculo", async () => {
    const { store, fake } = setup();
    assert.deepEqual(await store.recall("vini", "pergunta"), []);
    assert.deepEqual(fake.calls, []);
  });

  it("fato vazio ou com mais de 500 caracteres: recusado sem calcular nem gravar; 500 é aceito", async () => {
    const { store, fake } = setup();
    for (const fact of ["", "   ", "x".repeat(501)]) await assert.rejects(store.remember("vini", fact));
    assert.deepEqual(fake.calls, []);
    assert.deepEqual(rows(store), []);
    assert.equal((await store.remember("vini", "x".repeat(500))).memory.fact.length, 500);
  });

  it("texto com aspas, emoji e quebra de linha volta igual", async () => {
    const { store } = setup();
    const fact = "'; DROP TABLE memories; --\n🔥 \"x\"";
    await store.remember("vini", fact);
    assert.deepEqual(facts(await store.recall("vini", fact)), [fact]);
  });
});

describe("SqliteMemoryStore: substituir e esquecer (US3)", () => {
  it("acima de 0,92, o novo substitui o antigo no mesmo id, com texto, vetor e data novos", async () => {
    // O antigo está no eixo da pergunta; o novo, a 0,95 dele.
    const { store } = setup({ antigo: 1, novo: 0.95 });
    const first = await store.remember("vini", "antigo");
    const second = await store.remember("vini", "novo");
    assert.equal(second.replaced, "antigo");
    assert.equal(second.memory.id, first.memory.id);
    assert.equal(second.memory.fact, "novo");
    assert.ok(second.memory.createdAt > first.memory.createdAt);

    const found = await store.recall("vini", "pergunta");
    assert.deepEqual(facts(found), ["novo"]);
    assert.ok(Math.abs(found[0]!.score - 0.95) < 1e-6, "o vetor não foi trocado");
    assert.equal(found[0]!.createdAt, second.memory.createdAt);
    assert.equal(rows(store).length, 1);
  });

  it("abaixo do limite ficam os dois", async () => {
    const { store } = setup({ um: 1, dois: 0.9 });
    await store.remember("vini", "um");
    assert.equal((await store.remember("vini", "dois")).replaced, null);
    assert.equal(rows(store).length, 2);
  });

  it("o fato igual de outra pessoa não é tocado", async () => {
    const { store } = setup();
    await store.remember("ana", "Moro em Lisboa");
    const before = rows(store)[0];
    assert.equal((await store.remember("vini", "Moro em Lisboa")).replaced, null);
    assert.deepEqual(rows(store)[0], before);
  });

  it("dois remember iguais e simultâneos deixam um registro", async () => {
    const { store } = setup();
    const both = await Promise.all([store.remember("vini", "fato"), store.remember("vini", "fato")]);
    assert.deepEqual(both.map((r) => r.memory.id), ["MEM-001", "MEM-001"]);
    assert.equal(rows(store).length, 1);
  });

  it("forget apaga, e o fato não volta no recall", async () => {
    const { store } = setup({ fica: 0.5, sai: 0.6 });
    await store.remember("vini", "fica");
    const { memory } = await store.remember("vini", "sai");
    await store.forget("vini", memory.id);
    assert.deepEqual(facts(await store.recall("vini", "pergunta")), ["fica"]);
  });

  it("id inexistente, malformado ou de outra pessoa: o mesmo erro, sem apagar", async () => {
    const { store } = setup();
    await store.remember("ana", "fato da ana"); // MEM-001
    for (const id of ["MEM-001", "MEM-999", "MEM-1", "MEM-0001", "mem-001", "1", "", `MEM-${"9".repeat(30)}`]) {
      await assert.rejects(store.forget("vini", id), (e) => {
        assert.ok(e instanceof MemoryNotFoundError, String(e));
        assert.equal(e.message, new MemoryNotFoundError(id).message);
        return true;
      });
    }
    for (const id of ["MEM-1", "MEM-0001"]) await assert.rejects(store.forget("ana", id), MemoryNotFoundError);
    assert.equal(rows(store).length, 1);
  });
});

describe("SqliteMemoryStore: cada pessoa tem a sua memória (US2)", () => {
  it("o fato de uma pessoa não chega a outra, mesmo com proximidade 1", async () => {
    const { store } = setup({ "fato da ana": 1, "fato do vini": 0.4 });
    await store.remember("ana", "fato da ana");
    assert.deepEqual(await store.recall("vini", "pergunta"), []);
    await store.remember("vini", "fato do vini");
    assert.deepEqual(facts(await store.recall("vini", "pergunta")), ["fato do vini"]);
    assert.deepEqual(facts(await store.recall("ana", "pergunta")), ["fato da ana"]);
  });

  it("o mesmo texto para duas pessoas gera dois registros", async () => {
    const { store } = setup();
    for (const user of ["ana", "vini"]) await store.remember(user, "Moro em Lisboa");
    assert.deepEqual(rows(store).map((r) => [r.user_id, r.fact]), [
      ["ana", "Moro em Lisboa"],
      ["vini", "Moro em Lisboa"],
    ]);
  });

  it("vini e Vini são pessoas diferentes", async () => {
    const { store } = setup({ fato: 0.9 });
    await store.remember("vini", "fato");
    assert.deepEqual(await store.recall("Vini", "pergunta"), []);
  });
});

describe("SqliteMemoryStore: cálculo fora do ar (US4)", () => {
  it("remember e recall rejeitam com MemoryUnavailableError, com a causa, sem gravar; depois voltam", async () => {
    const { store, fake } = setup({ fato: 0.6 });
    await store.remember("vini", "fato");
    const before = rows(store);
    const cause = new Error("sem rede");
    fake.error = cause;
    for (const attempt of [() => store.remember("vini", "outro"), () => store.recall("vini", "pergunta")]) {
      await assert.rejects(attempt(), (e) => e instanceof MemoryUnavailableError && e.cause === cause);
    }
    assert.deepEqual(rows(store), before);

    fake.error = undefined;
    assert.deepEqual(facts(await store.recall("vini", "pergunta")), ["fato"]);
  });

  it("forget não depende do cálculo", async () => {
    const { store, fake } = setup();
    const { memory } = await store.remember("vini", "fato");
    fake.error = new Error("sem rede");
    await store.forget("vini", memory.id);
    assert.deepEqual(rows(store), []);
  });
});

describe("SqliteMemoryStore: gravação cancelável (009)", () => {
  it("sinal abortado antes do cálculo: rejeita com o motivo, sem calcular nem gravar", async () => {
    const { store, fake } = setup();
    const reason = new Error("prazo");
    await assert.rejects(store.remember("vini", "fato", { signal: AbortSignal.abort(reason) }), (e) => e === reason);
    assert.deepEqual(fake.calls, []);
    assert.deepEqual(rows(store), []);
  });

  it("sinal abortado durante o cálculo: rejeita com o motivo e não grava, mesmo que o cálculo falhe", async () => {
    for (const error of [undefined, new Error("sem rede")]) {
      const { store, fake } = setup();
      const controller = new AbortController();
      const reason = new Error("prazo");
      fake.error = error;
      fake.gate = Promise.resolve().then(() => controller.abort(reason));
      await assert.rejects(store.remember("vini", "fato", { signal: controller.signal }), (e) => e === reason);
      assert.deepEqual(rows(store), []);
    }
  });

  it("sinal que não dispara não muda nada", async () => {
    const { store } = setup();
    await store.remember("vini", "fato", { signal: new AbortController().signal });
    assert.equal(rows(store).length, 1);
  });
});

describe("SqliteMemoryStore: garantias da base", () => {
  it("o BLOB tem de ter 1.536 bytes", () => {
    const { store } = setup();
    const insert = store._db.prepare(
      "INSERT INTO memories (user_id, fact, embedding, created_at) VALUES ('vini', 'x', ?, 'hoje')",
    );
    assert.throws(() => insert.run(new Uint8Array(1535)), /CHECK constraint failed/);
    assert.doesNotThrow(() => insert.run(new Uint8Array(1536)));
  });

  it("memory-store.ts: SQL só literal, sem interpolação nem concatenação", () => {
    const source = readFileSync(new URL("./memory-store.ts", import.meta.url), "utf8");
    const literals = source.match(/`[^`]*`|"(?:[^"\\\n]|\\.)*"/g) ?? [];
    const sql = literals.filter((l) => /\b(SELECT|INSERT|UPDATE|DELETE|CREATE)\b/.test(l));
    assert.ok(sql.length >= 3, `esperava instruções SQL, achou ${sql.length}`);
    for (const literal of sql) assert.ok(!literal.includes("${"), `SQL com interpolação: ${literal}`);
    assert.doesNotMatch(source, /(?:\.prepare|\.exec|\bsql)\(\s*(?:`[^`]*`|"[^"]*"|[\w.]+)\s*\+/);
  });
});

// ---------------------------------------------------------------------------------------------
// Arquivo: persistência, bases antigas e desempenho
// ---------------------------------------------------------------------------------------------

const dir = await mkdtemp(join(tmpdir(), "opspilot-memorias-"));
after(() => rm(dir, { recursive: true, force: true }));

describe("SqliteMemoryStore: arquivo", () => {
  it("persiste entre aberturas, com a mesma proximidade", async () => {
    const path = join(dir, "memoria.db");
    const first = setup({ fato: 0.6 }, path).store;
    await first.remember("vini", "fato");
    const before = await first.recall("vini", "pergunta");
    first.close();

    const second = setup({ fato: 0.6 }, path).store;
    assert.deepEqual(await second.recall("vini", "pergunta"), before);
    second.close();
  });

  it("base anterior à feature ganha a tabela sem perder dados; reset e restore não apagam memórias", async () => {
    const path = join(dir, "antiga.db");
    const ops = new SqliteOpsStore(path);
    const conversations = new SqliteConversationStore(path);
    await ops.openIncident({ title: "Checkout lento", service: "checkout-api", severity: "high" });
    const conversation = await conversations.create();
    await conversations.append(conversation, [{ role: "user", content: "oi" }]);
    const before = ops.snapshot();

    const { store } = setup({ fato: 0.6 }, path);
    try {
      assert.deepEqual(ops.snapshot(), before);
      assert.equal((await conversations.load(conversation)).messages.length, 1);
      await store.remember("vini", "fato");
      await ops.reset();
      ops.restore(before);
      assert.deepEqual(facts(await store.recall("vini", "pergunta")), ["fato"]);
    } finally {
      store.close();
      conversations.close();
      ops.close();
    }
  });

  it("o id apagado não é reutilizado, nem depois de reabrir", async () => {
    const path = join(dir, "ids.db");
    const scores = { um: 0, dois: 0, três: 0, quatro: 0 };
    const first = setup(scores, path).store;
    await first.remember("vini", "um");
    const { memory } = await first.remember("vini", "dois");
    await first.forget("vini", memory.id);
    assert.equal((await first.remember("vini", "três")).memory.id, "MEM-003");
    await first.forget("vini", "MEM-003");
    first.close();
    const second = setup(scores, path).store;
    assert.equal((await second.remember("vini", "quatro")).memory.id, "MEM-004");
    second.close();
  });

  it("tabela memories com outras colunas: StoreUnavailableError", () => {
    const path = join(dir, "incompativel.db");
    const raw = new DatabaseSync(path);
    raw.exec("CREATE TABLE memories (id INTEGER PRIMARY KEY, user_id TEXT, texto TEXT)");
    raw.close();
    assert.throws(
      () => new SqliteMemoryStore(path),
      (e) => e instanceof StoreUnavailableError && /estrutura incompatível \(tabela memories\)/.test(e.message),
    );
  });

  it("com 1.000 fatos, o recall leva menos de 200 ms", async () => {
    const { store } = setup({}, join(dir, "muitos.db"));
    const insert = store._db.prepare(
      "INSERT INTO memories (user_id, fact, embedding, created_at) VALUES ('vini', ?, ?, ?)",
    );
    store._db.exec("BEGIN");
    for (let i = 0; i < 1000; i++) insert.run(`fato ${i}`, new Uint8Array(near(i / 1000).buffer), T1);
    store._db.exec("COMMIT");
    const started = performance.now();
    const found = await store.recall("vini", "pergunta");
    const ms = performance.now() - started;
    store.close();
    assert.deepEqual(facts(found), ["fato 999", "fato 998", "fato 997"]);
    assert.ok(ms < 200, `levou ${ms.toFixed(1)} ms`);
  });
});
