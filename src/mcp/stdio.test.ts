// Servidor MCP como processo real (specs/006-mcp-server, US3/US4): o stdout carrega só JSON-RPC, o
// diagnóstico vai para o stderr e as falhas de inicialização saem com 2. Base :memory: ou temporária.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";
import { SqliteOpsStore } from "../store/sqlite-ops-store.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SERVER = fileURLToPath(new URL("./server.ts", import.meta.url));
const VERSION = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string }).version;
const TIMEOUT = 15_000;

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
  /** Respostas JSON-RPC por id. */
  responses: Map<number, Record<string, any>>;
}

interface RunOptions {
  env?: Record<string, string | undefined>;
  args?: string[];
  /** Mensagens enviadas ao servidor; o stdin só fecha depois de chegarem as respostas de todos os ids. */
  messages?: Array<Record<string, unknown>>;
}

function baseEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, OPSPILOT_DB: ":memory:" };
  delete env.NODE_TEST_CONTEXT; // o filho não é um teste
  return env;
}

function runServer({ env = baseEnv(), args = [], messages = [] }: RunOptions = {}): Promise<Run> {
  const child = spawn(process.execPath, ["--import", "tsx", SERVER, ...args], {
    cwd: ROOT,
    env: env as NodeJS.ProcessEnv,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const expected = new Set(messages.filter((m) => "id" in m).map((m) => m.id as number));
  const responses = new Map<number, Record<string, any>>();
  let stdout = "";
  let stderr = "";
  let buffered = "";

  child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
  child.stdout.on("data", (d: Buffer) => {
    stdout += d.toString();
    buffered += d.toString();
    let nl: number;
    while ((nl = buffered.indexOf("\n")) >= 0) {
      const line = buffered.slice(0, nl);
      buffered = buffered.slice(nl + 1);
      try {
        const msg = JSON.parse(line) as Record<string, any>;
        if (typeof msg.id === "number") responses.set(msg.id, msg);
      } catch {
        // a checagem de pureza é feita no fim, sobre o stdout inteiro
      }
      if ([...expected].every((id) => responses.has(id))) child.stdin.end();
    }
  });
  child.stdin.on("error", () => {}); // o processo pode sair antes de ler (falha de inicialização)

  for (const m of messages) child.stdin.write(`${JSON.stringify(m)}\n`);
  if (expected.size === 0) child.stdin.end();

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`servidor não terminou em ${TIMEOUT} ms.\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, TIMEOUT - 1000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, responses });
    });
  });
}

/** FR-008: toda linha não vazia do stdout é uma mensagem JSON-RPC 2.0. */
function assertPureStdout(stdout: string): void {
  for (const line of stdout.split("\n").filter((l) => l.trim() !== "")) {
    let msg: { jsonrpc?: unknown };
    try {
      msg = JSON.parse(line) as { jsonrpc?: unknown };
    } catch {
      assert.fail(`linha do stdout não é JSON: ${JSON.stringify(line)}`);
    }
    assert.equal(msg.jsonrpc, "2.0", `linha do stdout não é JSON-RPC 2.0: ${line}`);
  }
}

const initialize = (id = 1) => ({
  jsonrpc: "2.0",
  id,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "stdio-test", version: "0" } },
});
const initialized = { jsonrpc: "2.0", method: "notifications/initialized" };
const callTool = (id: number, name: string, args: Record<string, unknown>) => ({
  jsonrpc: "2.0",
  id,
  method: "tools/call",
  params: { name, arguments: args },
});
const CHECKOUT = { title: "Checkout lento", service: "checkout-api", severity: "high" };

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "opspilot-mcp-"));
  tempDirs.push(dir);
  return dir;
}
after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe("processo real: canal do protocolo limpo (US3)", { timeout: TIMEOUT * 2 }, () => {
  it("sessão completa: stdout só JSON-RPC, diagnóstico no stderr, exit 0", { timeout: TIMEOUT }, async () => {
    const run = await runServer({
      messages: [
        initialize(1),
        initialized,
        { jsonrpc: "2.0", id: 2, method: "tools/list" },
        callTool(3, "list_alerts", {}),
        callTool(4, "open_incident", { ...CHECKOUT, service: "pagamentos" }),
      ],
    });

    assertPureStdout(run.stdout);
    assert.deepEqual(run.responses.get(1)?.result.serverInfo, { name: "opspilot", version: VERSION });
    assert.deepEqual(
      run.responses.get(2)?.result.tools.map((t: { name: string }) => t.name),
      ["list_alerts", "open_incident", "resolve_incident"],
    );
    assert.equal(run.responses.get(3)?.result.structuredContent.alerts.length, 6);
    assert.equal(run.responses.get(4)?.result.isError, true);
    assert.match(run.stderr, /opspilot MCP pronto \(stdio, store: sqlite \(:memory:\)\)/);
    assert.equal(run.code, 0, `stderr: ${run.stderr}`);
  });

  it("base inválida: exit 2, stdout vazio, motivo no stderr", { timeout: TIMEOUT }, async () => {
    const file = join(tempDir(), "nao-sqlite.db");
    writeFileSync(file, "isto não é uma base SQLite\n".repeat(20));
    const run = await runServer({ env: { ...baseEnv(), OPSPILOT_DB: file } });
    assert.equal(run.code, 2);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /não é uma base SQLite/);
  });

  it("argumento extra: exit 2, stdout vazio, uso no stderr", { timeout: TIMEOUT }, async () => {
    const run = await runServer({ args: ["--store", "memory"] });
    assert.equal(run.code, 2);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /uso: npm run mcp/);
  });
});

describe("processo real: rodar sem configuração extra (US4)", { timeout: TIMEOUT * 3 }, () => {
  it("sobe sem OPENROUTER_API_KEY nem OPENROUTER_MODEL (FR-004)", { timeout: TIMEOUT }, async () => {
    const env = baseEnv();
    delete env.OPENROUTER_API_KEY;
    delete env.OPENROUTER_MODEL;
    const run = await runServer({ env, messages: [initialize(1)] });
    assertPureStdout(run.stdout);
    assert.equal(run.responses.get(1)?.result.serverInfo.name, "opspilot");
    assert.equal(run.code, 0, `stderr: ${run.stderr}`);
  });

  it("usa a base de OPSPILOT_DB e os dados persistem entre reinícios (FR-009, SC-006)", { timeout: TIMEOUT * 2 }, async () => {
    const path = join(tempDir(), "opspilot.db");
    const env = { ...baseEnv(), OPSPILOT_DB: path };

    const first = await runServer({ env, messages: [initialize(1), initialized, callTool(2, "open_incident", CHECKOUT)] });
    assert.equal(first.responses.get(2)?.result.structuredContent.incident.id, "INC-001");
    assert.equal(first.code, 0, `stderr: ${first.stderr}`);

    const reader = new SqliteOpsStore(path);
    try {
      assert.deepEqual(
        (await reader.listIncidents("open")).map((i) => i.id),
        ["INC-001"],
      );
    } finally {
      reader.close();
    }

    const second = await runServer({
      env,
      messages: [initialize(1), initialized, callTool(2, "resolve_incident", { id: "INC-001", summary: "ok" })],
    });
    assertPureStdout(second.stdout);
    assert.equal(second.responses.get(2)?.result.structuredContent.incident.status, "resolved");
    assert.equal(second.code, 0, `stderr: ${second.stderr}`);
  });
});
