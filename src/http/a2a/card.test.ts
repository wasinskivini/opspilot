import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { A2aConfig } from "../../config/env.ts";
import { agentCard } from "./card.ts";
import { AgentCard } from "./protocol.ts";

const CONFIG: A2aConfig = {
  clients: [
    { name: "deploy", permission: "read", key: "chave-de-leitura-0123456789abcdef0" },
    { name: "orquestrador", permission: "write", key: "chave-de-escrita-0123456789abcdef" },
  ],
  tasksPerHour: 30,
  url: "https://opspilot.exemplo.com/a2a",
};

describe("agentCard (021, caso 1)", () => {
  const card = agentCard(CONFIG, "1.2.3");

  it("tem os campos obrigatórios da 1.0 e passa no schema", () => {
    assert.doesNotThrow(() => AgentCard.parse(card));
    assert.equal(card.name, "ops-pilot");
    assert.equal(card.version, "1.2.3");
    assert.deepEqual(card.supportedInterfaces, [
      { url: "https://opspilot.exemplo.com/a2a", protocolBinding: "JSONRPC", protocolVersion: "1.0" },
    ]);
    assert.deepEqual(card.capabilities, { streaming: false, pushNotifications: false, extendedAgentCard: false });
    assert.deepEqual(card.defaultInputModes, ["text/plain"]);
    assert.deepEqual(card.defaultOutputModes, ["text/markdown", "text/plain"]);
    assert.deepEqual(card.skills.map((s) => s.id), ["plantao"]);
    assert.ok((card.skills[0]!.examples ?? []).length >= 3);
  });

  it("declara o bearer", () => {
    assert.deepEqual(card.securitySchemes, { bearer: { httpAuthSecurityScheme: { scheme: "Bearer" } } });
    assert.deepEqual(card.securityRequirements, [{ schemes: { bearer: { list: [] } } }]);
  });

  it("não traz nome de cliente nem chave", () => {
    const text = JSON.stringify(card);
    for (const { name, key } of CONFIG.clients) {
      assert.ok(!text.includes(key), "chave no cartão");
      assert.ok(!text.includes(name), `nome ${name} no cartão`);
    }
  });

  it("é o mesmo para qualquer conjunto de clientes", () => {
    assert.deepEqual(agentCard({ ...CONFIG, clients: [CONFIG.clients[0]!] }, "1.2.3"), card);
  });
});
