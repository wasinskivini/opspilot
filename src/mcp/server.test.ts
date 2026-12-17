// Servidor MCP com um cliente em memória (specs/006-mcp-server/contracts/mcp-server.md): catálogo,
// chamadas e erros sobre uma base SQLite :memory: nova a cada teste, sem rede e sem tocar data/.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describeTool, SHARED_TOOL_NAMES } from "../agents/ops-tool-defs.ts";
import type { OpsStore } from "../store/ops-store.ts";
import { SqliteOpsStore } from "../store/sqlite-ops-store.ts";
import { createMcpServer, McpUsageError, parseMcpArgs } from "./server.ts";

const NOW = () => new Date("2026-12-09T09:00:00.000Z");

let store: SqliteOpsStore;
let client: Client;
let logs: string[];

/** Conecta um cliente a um servidor novo sobre `backing` (padrão: a base :memory: do teste). */
async function connect(backing: OpsStore = store): Promise<Client> {
  const server = createMcpServer({ store: backing, version: "test", log: (line) => logs.push(line) });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const c = new Client({ name: "server-test", version: "0" });
  await c.connect(clientSide);
  return c;
}

type CallResult = Awaited<ReturnType<Client["callTool"]>>;

async function call(name: string, args: Record<string, unknown> = {}, c: Client = client): Promise<CallResult> {
  return c.callTool({ name, arguments: args });
}

function text(result: CallResult): string {
  const [first] = result.content as Array<{ type: string; text: string }>;
  assert.equal(first?.type, "text");
  return first.text;
}

const CHECKOUT = { title: "Checkout lento", service: "checkout-api", severity: "high" };

beforeEach(async () => {
  logs = [];
  store = new SqliteOpsStore(":memory:", { now: NOW });
  client = await connect();
});

afterEach(async () => {
  await client.close();
  store.close();
});

describe("servidor e catálogo (US1)", () => {
  it("se identifica como opspilot com a versão recebida", () => {
    assert.deepEqual(client.getServerVersion(), { name: "opspilot", version: "test" });
  });

  it("lista exatamente as 3 ferramentas, nesta ordem, com a descrição MCP", async () => {
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map((t) => t.name),
      ["list_alerts", "open_incident", "resolve_incident"],
    );
    for (const t of tools) {
      assert.equal(t.description, describeTool(t.name as (typeof SHARED_TOOL_NAMES)[number], "mcp"));
      assert.ok(t.outputSchema, `${t.name} sem outputSchema`);
    }
  });

  it("inputSchema vem das definições compartilhadas", async () => {
    const byName = Object.fromEntries((await client.listTools()).tools.map((t) => [t.name, t.inputSchema]));
    const props = (name: string) => byName[name]!.properties as Record<string, Record<string, unknown>>;

    assert.deepEqual(props("list_alerts").status!.enum, ["firing", "resolved", "all"]);
    assert.equal(props("list_alerts").status!.default, "all");
    assert.ok(!byName.list_alerts!.required?.length, "list_alerts não tem campo obrigatório");

    assert.deepEqual([...(byName.open_incident!.required ?? [])].sort(), ["service", "severity", "title"]);
    assert.deepEqual(props("open_incident").severity!.enum, ["critical", "high", "medium", "low"]);

    assert.deepEqual(byName.resolve_incident!.required, ["id"]);
    assert.equal(props("resolve_incident").id!.pattern, "^INC-\\d{3,}$");

    for (const [name, schema] of Object.entries(byName)) {
      for (const [field, prop] of Object.entries(schema.properties ?? {})) {
        assert.ok((prop as { description?: string }).description, `${name}.${field} sem descrição`);
      }
    }
  });
});

describe("chamadas com sucesso (US1)", () => {
  it("list_alerts: sem argumentos devolve os 6 do seed; firing devolve 3", async () => {
    const all = await call("list_alerts");
    assert.equal(all.isError, undefined);
    assert.equal((all.structuredContent as { alerts: unknown[] }).alerts.length, 6);
    assert.equal(text(all), JSON.stringify(all.structuredContent));

    const firing = await call("list_alerts", { status: "firing" });
    const alerts = (firing.structuredContent as { alerts: Array<{ status: string }> }).alerts;
    assert.equal(alerts.length, 3);
    assert.ok(alerts.every((a) => a.status === "firing"));
  });

  it("open_incident: cria INC-001 aberto e grava na base", async () => {
    const result = await call("open_incident", CHECKOUT);
    assert.equal(result.isError, undefined);
    assert.deepEqual(result.structuredContent, {
      incident: {
        id: "INC-001",
        title: "Checkout lento",
        service: "checkout-api",
        severity: "high",
        status: "open",
        openedAt: NOW().toISOString(),
        resolvedAt: null,
        summary: null,
      },
    });
    assert.equal(text(result), JSON.stringify(result.structuredContent));
    assert.deepEqual(
      (await store.listIncidents("open")).map((i) => i.id),
      ["INC-001"],
    );
  });

  it("resolve_incident: encerra com resumo", async () => {
    await call("open_incident", CHECKOUT);
    const result = await call("resolve_incident", { id: "INC-001", summary: "cache aquecido" });
    assert.equal(result.isError, undefined);
    const { incident } = result.structuredContent as { incident: Record<string, unknown> };
    assert.equal(incident.status, "resolved");
    assert.equal(incident.resolvedAt, NOW().toISOString());
    assert.equal(incident.summary, "cache aquecido");
    assert.equal(text(result), JSON.stringify(result.structuredContent));
  });
});

describe("erros sem derrubar o servidor (US2)", () => {
  /** Depois de qualquer erro, uma chamada válida segue funcionando. */
  async function stillServes(c: Client = client): Promise<void> {
    const ok = await call("list_alerts", {}, c);
    assert.equal(ok.isError, undefined);
  }

  it("serviço inexistente → SERVICE_NOT_FOUND com a lista de serviços, marcado como erro", async () => {
    const result = await call("open_incident", { ...CHECKOUT, service: "pagamentos" });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent, undefined);
    const { error } = JSON.parse(text(result)) as { error: { code: string; message: string } };
    assert.equal(error.code, "SERVICE_NOT_FOUND");
    assert.match(error.message, /checkout-api/);
    await stillServes();
  });

  it("incidente inexistente → INCIDENT_NOT_FOUND", async () => {
    const result = await call("resolve_incident", { id: "INC-999" });
    assert.equal(result.isError, true);
    assert.equal(JSON.parse(text(result)).error.code, "INCIDENT_NOT_FOUND");
    await stillServes();
  });

  it("resolver duas vezes → INCIDENT_ALREADY_RESOLVED, e o incidente não muda", async () => {
    await call("open_incident", CHECKOUT);
    await call("resolve_incident", { id: "INC-001", summary: "primeira" });
    const before = await store.listIncidents("all");
    const again = await call("resolve_incident", { id: "INC-001", summary: "segunda" });
    assert.equal(again.isError, true);
    assert.equal(JSON.parse(text(again)).error.code, "INCIDENT_ALREADY_RESOLVED");
    assert.deepEqual(await store.listIncidents("all"), before);
    await stillServes();
  });

  it("entrada inválida é recusada antes de tocar a base", async () => {
    const result = await call("resolve_incident", { id: "123" });
    assert.equal(result.isError, true);
    assert.match(text(result), /Input validation error/);
    const badOpen = await call("open_incident", { ...CHECKOUT, severity: "sev2" });
    assert.equal(badOpen.isError, true);
    assert.deepEqual(await store.listIncidents("all"), []);
    await stillServes();
  });

  it("ferramenta não exposta (list_incidents) é desconhecida", async () => {
    const result = await call("list_incidents");
    assert.equal(result.isError, true);
    assert.match(text(result), /not found/);
    await stillServes();
  });

  it("falha inesperada vira isError com a mensagem e o detalhe vai para o log", async () => {
    const broken: OpsStore = {
      ...store,
      listServices: () => store.listServices(),
      listAlerts: async () => {
        throw new Error("disco cheio");
      },
      listIncidents: (f) => store.listIncidents(f),
      openIncident: (i) => store.openIncident(i),
      resolveIncident: (id, s) => store.resolveIncident(id, s),
      getRunbook: (s) => store.getRunbook(s),
      reset: () => store.reset(),
    };
    const c = await connect(broken);
    try {
      const result = await call("list_alerts", {}, c);
      assert.equal(result.isError, true);
      assert.equal(text(result), "erro inesperado em list_alerts: disco cheio");
      assert.ok(
        logs.some((l) => l.startsWith("opspilot MCP: list_alerts falhou:") && l.includes("disco cheio")),
        `log sem a falha: ${JSON.stringify(logs)}`,
      );
      const ok = await call("open_incident", CHECKOUT, c);
      assert.equal(ok.isError, undefined);
    } finally {
      await c.close();
    }
  });
});

describe("canal do protocolo (US3)", () => {
  it("nenhum módulo de src/mcp escreve no stdout (FR-006)", () => {
    const dir = new URL("./", import.meta.url);
    const sources = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    assert.ok(sources.includes("server.ts"));
    for (const file of sources) {
      const code = readFileSync(new URL(file, dir), "utf8");
      // Comentários podem citar as palavras; o código não pode usá-las.
      const withoutComments = code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      assert.doesNotMatch(withoutComments, /console\./, `${file} usa console.*`);
      assert.doesNotMatch(withoutComments, /process\.stdout/, `${file} usa process.stdout`);
    }
  });

  it("parseMcpArgs: sem argumentos passa; qualquer argumento é erro de uso", () => {
    assert.doesNotThrow(() => parseMcpArgs([]));
    for (const argv of [["--store", "memory"], ["x"], ["--help"]]) {
      assert.throws(
        () => parseMcpArgs(argv),
        (e: unknown) =>
          e instanceof McpUsageError && /uso: npm run mcp \(sem argumentos; base em OPSPILOT_DB\)/.test(e.message),
        `argv ${JSON.stringify(argv)}`,
      );
    }
  });
});
