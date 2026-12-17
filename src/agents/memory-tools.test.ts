// Ferramenta de memória do agente (features 008 e 009): specs/009-learning-reflector/contracts/learning.md.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { z } from "zod";
import { SqliteMemoryStore } from "../memory/memory-store.ts";
import { fakeEmbed } from "../memory/testing/fake-embed.ts";
import { createMemoryTools } from "./memory-tools.ts";

let store: SqliteMemoryStore;
beforeEach(() => {
  store = new SqliteMemoryStore(":memory:", { embed: fakeEmbed().embed });
});

const toolFor = (userId = "vini") => createMemoryTools(store, userId)[0]!;
const shapeOf = (): Record<string, z.ZodType> => {
  const schema = toolFor().schema as unknown;
  assert.ok(schema instanceof z.ZodObject);
  return schema.shape as Record<string, z.ZodType>;
};
const facts = (userId: string) => store._all(userId).map((m) => m.fact);

describe("createMemoryTools", () => {
  it("só forget_preference: quem grava é o refletor (009)", () => {
    assert.deepEqual(createMemoryTools(store, "vini").map((t) => t.name), ["forget_preference"]);
  });
});

describe("forget_preference", () => {
  it("apaga o fato e devolve o id", async () => {
    await store.remember("vini", "Moro em Lisboa");
    assert.deepEqual(JSON.parse(await toolFor().invoke({ id: "MEM-001" })), { forgotten: "MEM-001" });
    assert.deepEqual(facts("vini"), []);
  });

  it("id de outra pessoa ou inexistente: MEMORY_NOT_FOUND, sem apagar nem lançar", async () => {
    await store.remember("ana", "Moro em Lisboa");
    for (const id of ["MEM-001", "MEM-999"]) {
      const out = JSON.parse(await toolFor("vini").invoke({ id }));
      assert.equal(out.error.code, "MEMORY_NOT_FOUND");
      assert.ok(out.error.message.includes(id));
    }
    assert.deepEqual(facts("ana"), ["Moro em Lisboa"]);
  });

  it("o schema tem só id, no formato MEM-NNN, e um userId nos argumentos não muda a pessoa", async () => {
    const shape = shapeOf();
    assert.deepEqual(Object.keys(shape), ["id"]);
    assert.ok(shape.id!.safeParse("MEM-001").success);
    for (const id of ["1", "INC-001", "MEM-1", ""]) assert.ok(!shape.id!.safeParse(id).success, id);

    await store.remember("ana", "Moro em Lisboa");
    await toolFor("vini").invoke({ id: "MEM-001", userId: "ana", user_id: "ana" });
    assert.deepEqual(facts("ana"), ["Moro em Lisboa"]);
  });

  it("cumpre as 6 regras de descrição (specs/005-provider-status-tool/contracts/tools.md)", () => {
    const { name, description } = toolFor();
    assert.match(name, /^[a-z]+(_[a-z]+)*$/);
    assert.ok(description.split("Use quando")[0]!.trim().length >= 20, "falta o que faz");
    assert.match(description, /Use quando /);
    assert.match(description, /Não use .*resolve_incident/);
    for (const [field, schema] of Object.entries(shapeOf())) {
      assert.ok(schema.description?.trim(), `${field} sem .describe()`);
    }
  });

  it("orienta a esquecer e corrigir, e a não falar do que será guardado (FR-017, FR-018)", () => {
    const { description } = toolFor();
    assert.match(description, /esquecer algo ou corrigir um fato/);
    assert.match(description, /guardado automaticamente depois da resposta/);
    assert.match(description, /não diga que já guardou nem que não consegue guardar/);
    assert.doesNotMatch(description, /\bremember\b/);
  });
});
