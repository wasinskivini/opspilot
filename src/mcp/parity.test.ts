// Paridade agente × MCP (specs/006-mcp-server, US2/SC-003): para as mesmas entradas e o mesmo estado da
// base, as duas bordas aceitam e recusam o mesmo, com o mesmo código de erro e o mesmo texto.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createTools } from "../agents/tools.ts";
import { openIncidentOp, resolveIncidentOp } from "../agents/ops-tool-defs.ts";
import { SqliteOpsStore } from "../store/sqlite-ops-store.ts";
import { createMcpServer } from "./server.ts";

const NOW = () => new Date("2026-12-09T09:00:00.000Z");

type Setup = (store: SqliteOpsStore) => Promise<void>;

interface Case {
  label: string;
  tool: "list_alerts" | "open_incident" | "resolve_incident";
  args: Record<string, unknown>;
  setup?: Setup;
  /** Classificação esperada: ok | invalid | código do erro de domínio. */
  expected: string;
}

const CHECKOUT = { title: "Checkout lento", service: "checkout-api", severity: "high" } as const;

const openOne: Setup = async (store) => {
  await openIncidentOp(store, CHECKOUT);
};
const openAndResolve: Setup = async (store) => {
  await openIncidentOp(store, CHECKOUT);
  await resolveIncidentOp(store, { id: "INC-001" });
};

const CASES: Case[] = [
  { label: "list_alerts sem argumentos", tool: "list_alerts", args: {}, expected: "ok" },
  { label: "list_alerts firing", tool: "list_alerts", args: { status: "firing" }, expected: "ok" },
  { label: "list_alerts status fora do domínio", tool: "list_alerts", args: { status: "open" }, expected: "invalid" },
  { label: "open_incident válido", tool: "open_incident", args: CHECKOUT, expected: "ok" },
  { label: "open_incident severity sev2", tool: "open_incident", args: { ...CHECKOUT, severity: "sev2" }, expected: "invalid" },
  { label: "open_incident título vazio", tool: "open_incident", args: { ...CHECKOUT, title: "" }, expected: "invalid" },
  { label: "open_incident título de 201", tool: "open_incident", args: { ...CHECKOUT, title: "x".repeat(201) }, expected: "invalid" },
  { label: "open_incident título de 200", tool: "open_incident", args: { ...CHECKOUT, title: "x".repeat(200) }, expected: "ok" },
  { label: "open_incident serviço inexistente", tool: "open_incident", args: { ...CHECKOUT, service: "pagamentos" }, expected: "SERVICE_NOT_FOUND" },
  { label: "open_incident serviço de 65", tool: "open_incident", args: { ...CHECKOUT, service: "a".repeat(65) }, expected: "invalid" },
  { label: "open_incident sem severity", tool: "open_incident", args: { title: "x", service: "checkout-api" }, expected: "invalid" },
  { label: "open_incident sem nada", tool: "open_incident", args: {}, expected: "invalid" },
  { label: "resolve_incident id fora do formato", tool: "resolve_incident", args: { id: "123" }, expected: "invalid" },
  { label: "resolve_incident inexistente", tool: "resolve_incident", args: { id: "INC-999" }, expected: "INCIDENT_NOT_FOUND" },
  { label: "resolve_incident válido", tool: "resolve_incident", args: { id: "INC-001", summary: "ok" }, setup: openOne, expected: "ok" },
  { label: "resolve_incident já resolvido", tool: "resolve_incident", args: { id: "INC-001" }, setup: openAndResolve, expected: "INCIDENT_ALREADY_RESOLVED" },
  { label: "resolve_incident summary vazio", tool: "resolve_incident", args: { id: "INC-001", summary: "" }, setup: openOne, expected: "invalid" },
];

interface Outcome {
  kind: string;
  /** Texto devolvido quando a chamada passou da validação (sucesso ou erro de domínio). */
  text?: string;
}

function classifyText(text: string): Outcome {
  const parsed = JSON.parse(text) as { error?: { code: string } };
  return { kind: parsed.error ? parsed.error.code : "ok", text };
}

async function viaAgent(c: Case): Promise<Outcome> {
  const store = new SqliteOpsStore(":memory:", { now: NOW });
  try {
    await c.setup?.(store);
    const tool = createTools(store).find((t) => t.name === c.tool)!;
    let out: unknown;
    try {
      out = await tool.invoke(c.args);
    } catch {
      return { kind: "invalid" };
    }
    return classifyText(out as string);
  } finally {
    store.close();
  }
}

async function viaMcp(c: Case): Promise<Outcome> {
  const store = new SqliteOpsStore(":memory:", { now: NOW });
  const client = new Client({ name: "parity", version: "0" });
  try {
    await c.setup?.(store);
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    await createMcpServer({ store, version: "test", log: () => {} }).connect(serverSide);
    await client.connect(clientSide);
    const result = await client.callTool({ name: c.tool, arguments: c.args });
    const [first] = result.content as Array<{ text: string }>;
    if (result.isError && first!.text.includes("Input validation error")) return { kind: "invalid" };
    return classifyText(first!.text);
  } finally {
    await client.close();
    store.close();
  }
}

describe("paridade agente × MCP", () => {
  for (const c of CASES) {
    it(c.label, async () => {
      const [agent, mcp] = [await viaAgent(c), await viaMcp(c)];
      assert.equal(agent.kind, c.expected, `agente: ${JSON.stringify(agent)}`);
      assert.equal(mcp.kind, c.expected, `MCP: ${JSON.stringify(mcp)}`);
      assert.equal(mcp.text, agent.text, "o texto devolvido deve ser o mesmo nas duas bordas");
    });
  }
});
