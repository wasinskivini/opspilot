import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createMemoryTools } from "../agents/memory-tools.ts";
import { OPS_RULES } from "../agents/prompts.ts";
import { createTools } from "../agents/tools.ts";
import { SqliteMemoryStore } from "../memory/memory-store.ts";
import { fakeEmbed } from "../memory/testing/fake-embed.ts";
import { createMemoryStore } from "../store/memory.ts";
import { CLOSER_PROMPT, ROLE_MAX_ITERATIONS, ROLES, toolsFor } from "./roles.ts";

const names = (role: keyof typeof ROLES, tools = createTools(createMemoryStore())) => toolsFor(role, tools).map((t) => t.name);

describe("toolsFor (research R4)", () => {
  it("analista: exatamente as 5 de leitura", () => {
    assert.deepEqual(names("analista"), ["list_alerts", "list_services", "list_incidents", "consultar_runbook", "check_provider_status"]);
  });

  it("planejador: nenhuma", () => {
    assert.deepEqual(names("planejador"), []);
  });

  it("executor: abrir e resolver incidentes", () => {
    assert.deepEqual(names("executor"), ["open_incident", "resolve_incident"]);
  });

  it("forget_preference (008) não vai para nenhum papel", () => {
    const memories = new SqliteMemoryStore(":memory:", { embed: fakeEmbed().embed });
    const tools = [...createTools(createMemoryStore()), ...createMemoryTools(memories, "ana")];
    assert.ok(tools.some((t) => t.name === "forget_preference"));
    for (const role of Object.keys(ROLES) as Array<keyof typeof ROLES>) {
      assert.ok(!names(role, tools).includes("forget_preference"), role);
    }
    memories.close();
  });

  it("4 iterações por passagem", () => {
    assert.equal(ROLE_MAX_ITERATIONS, 4);
  });
});

describe("prompts dos papéis", () => {
  it("todos, e o do fechamento, trazem as regras de operação", () => {
    for (const { prompt } of Object.values(ROLES)) assert.ok(prompt.includes(OPS_RULES));
    assert.ok(CLOSER_PROMPT.includes(OPS_RULES));
  });

  it("o analista não propõe ações nem age, e é cético", () => {
    assert.match(ROLES.analista.prompt, /não proponha ações/i);
    assert.match(ROLES.analista.prompt, /não abra nem resolva nada/i);
    assert.match(ROLES.analista.prompt, /se um dado não está nas observações, não o afirme/i);
    assert.match(ROLES.analista.prompt, /tópicos telegráficos/i);
  });

  it("o planejador só planeja open_incident e resolve_incident, com nomes e ids dos fatos", () => {
    assert.match(ROLES.planejador.prompt, /open_incident/);
    assert.match(ROLES.planejador.prompt, /resolve_incident/);
    assert.match(ROLES.planejador.prompt, /só nomes e ids que aparecem nos fatos/i);
  });

  it("o executor só executa o plano", () => {
    assert.match(ROLES.executor.prompt, /só as ações do plano/i);
  });
});
