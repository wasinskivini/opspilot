// Recall sem derrubar o pedido (feature 008): specs/008-semantic-memory/contracts/memory.md.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SqliteMemoryStore } from "../memory/memory-store.ts";
import { fakeEmbed, near, vector } from "../memory/testing/fake-embed.ts";
import { recallOrNothing } from "./memory.ts";
import { textLog } from "../obs/logger.ts";

const MESSAGE = "Qual é o meu nome?";

describe("recallOrNothing", () => {
  const FACT = "Prefiro ser chamado de Vini";

  async function setup() {
    const fake = fakeEmbed({ [MESSAGE]: vector(1), [FACT]: near(0.6) });
    const memories = new SqliteMemoryStore(":memory:", { embed: fake.embed });
    await memories.remember("vini", FACT);
    const lines: string[] = [];
    return { fake, memories, lines, log: textLog((line) => void lines.push(line)) };
  }

  it("sucesso: os fatos, sem registrar nada", async () => {
    const { memories, lines, log } = await setup();
    const found = await recallOrNothing(memories, "vini", MESSAGE, { log });
    assert.deepEqual(found.map((m) => m.fact), [FACT]);
    assert.ok(Math.abs(found[0]!.score - 0.6) < 1e-6, `score ${found[0]!.score}`); // decide o corte (012)
    assert.deepEqual(lines, []);
  });

  it("falha no cálculo: nenhum fato e uma linha só com o tipo da falha, sem a mensagem do erro", async () => {
    const { fake, memories, lines, log } = await setup();
    fake.error = new TypeError("fetch failed\n  detalhe");
    assert.deepEqual(await recallOrNothing(memories, "vini", MESSAGE, { log }), []);
    assert.deepEqual(lines, ["[ops-pilot] pedido atendido sem memória: TypeError"]);
  });

  it("falha da base também não derruba o pedido", async () => {
    const { memories, lines, log } = await setup();
    memories.close();
    assert.deepEqual(await recallOrNothing(memories, "vini", MESSAGE, { log }), []);
    assert.equal(lines.length, 1);
  });

  it("demora além do limite: nenhum fato, e o cálculo em curso serve ao pedido seguinte", async () => {
    const { fake, memories, lines, log } = await setup();
    let release = () => {};
    fake.gate = new Promise((resolve) => (release = resolve));
    assert.deepEqual(await recallOrNothing(memories, "vini", MESSAGE, { log, timeoutMs: 20 }), []);
    assert.equal(lines.length, 1);
    assert.deepEqual(lines, ["[ops-pilot] pedido atendido sem memória: TIMEOUT"]);
    release();
    assert.equal((await recallOrNothing(memories, "vini", MESSAGE, { log, timeoutMs: 1000 })).length, 1);
    assert.equal(lines.length, 1);
  });
});
