// Servidor MCP do OpsPilot (borda/Controller): npm run mcp. Contrato:
// specs/006-mcp-server/contracts/mcp-server.md. Expõe list_alerts, open_incident e resolve_incident
// sobre o mesmo OpsStore do agente, montadas das definições compartilhadas (src/agents/ops-tool-defs.ts).
//
// REGRA CRÍTICA: no transporte stdio o stdout é o canal do protocolo. Nada neste módulo escreve nele;
// todo diagnóstico passa por `log`, que vai para o stderr (verificado em server.test.ts e stdio.test.ts).
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  describeTool,
  IncidentOutput,
  ListAlertsInput,
  listAlertsOp,
  ListAlertsOutput,
  OpenIncidentInput,
  openIncidentOp,
  type OpResult,
  opText,
  ResolveIncidentInput,
  resolveIncidentOp,
} from "../agents/ops-tool-defs.ts";
import { ConfigError, loadStoreEnv } from "../config/env.ts";
import { StoreUnavailableError, type OpsStore } from "../store/ops-store.ts";
import { displayPath } from "../store/paths.ts";
import { SqliteOpsStore } from "../store/sqlite-ops-store.ts";

export const MCP_SERVER_NAME = "opspilot";

/** Uma linha de diagnóstico. Na composição real, vai para o stderr. */
export type Log = (line: string) => void;

export interface McpServerDeps {
  store: OpsStore;
  version: string;
  log: Log;
}

// ---------------------------------------------------------------------------------------------
// Servidor (sem efeitos: não abre base, não lê ambiente, não conecta transporte)
// ---------------------------------------------------------------------------------------------

interface ToolResult {
  [key: string]: unknown;
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

/** Sucesso: o mesmo JSON do agente + structuredContent. Erro de domínio: o mesmo `{ error }` + isError. */
export function toMcpResult(result: OpResult<Record<string, unknown>>): ToolResult {
  const content = [{ type: "text" as const, text: opText(result) }];
  return result.ok ? { content, structuredContent: result.data } : { content, isError: true };
}

/**
 * Falha inesperada (não é erro de domínio nem de validação): detalhe no log, `isError` para o cliente e
 * o servidor segue no ar (FR-017).
 */
function guard<A>(name: string, log: Log, handler: (args: A) => Promise<ToolResult>): (args: A) => Promise<ToolResult> {
  return async (args) => {
    try {
      return await handler(args);
    } catch (error) {
      const e = error instanceof Error ? error : new Error(String(error));
      log(`${MCP_SERVER_NAME} MCP: ${name} falhou: ${e.stack ?? e.message}`);
      return { content: [{ type: "text", text: `erro inesperado em ${name}: ${e.message}` }], isError: true };
    }
  };
}

export function createMcpServer({ store, version, log }: McpServerDeps): McpServer {
  const server = new McpServer({ name: MCP_SERVER_NAME, version });

  server.registerTool(
    "list_alerts",
    {
      description: describeTool("list_alerts", "mcp"),
      inputSchema: ListAlertsInput,
      outputSchema: ListAlertsOutput,
    },
    guard("list_alerts", log, async (input: ListAlertsInput) => toMcpResult(await listAlertsOp(store, input))),
  );

  server.registerTool(
    "open_incident",
    {
      description: describeTool("open_incident", "mcp"),
      inputSchema: OpenIncidentInput,
      outputSchema: IncidentOutput,
    },
    guard("open_incident", log, async (input: OpenIncidentInput) => toMcpResult(await openIncidentOp(store, input))),
  );

  server.registerTool(
    "resolve_incident",
    {
      description: describeTool("resolve_incident", "mcp"),
      inputSchema: ResolveIncidentInput,
      outputSchema: IncidentOutput,
    },
    guard("resolve_incident", log, async (input: ResolveIncidentInput) =>
      toMcpResult(await resolveIncidentOp(store, input)),
    ),
  );

  return server;
}

// ---------------------------------------------------------------------------------------------
// Execução (efeitos isolados aqui)
// ---------------------------------------------------------------------------------------------

const USAGE = "uso: npm run mcp (sem argumentos; base em OPSPILOT_DB)";

export class McpUsageError extends Error {
  constructor(problem: string) {
    super(`${problem}\n${USAGE}`);
    this.name = "McpUsageError";
  }
}

/** O servidor não aceita argumentos: a base vem de OPSPILOT_DB. @throws McpUsageError */
export function parseMcpArgs(argv: string[]): void {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: {}, strict: true, allowPositionals: true });
  } catch (e) {
    const flag = /'(--?[\w-]+)/.exec((e as Error).message)?.[1] ?? argv[0] ?? "";
    throw new McpUsageError(`argumento inesperado "${flag}"`);
  }
  const positionals = z.array(z.string()).max(0).safeParse(parsed.positionals);
  if (!positionals.success) throw new McpUsageError(`argumento inesperado "${parsed.positionals[0]}"`);
}

const PackageJson = z.object({ version: z.string().min(1) });

/** Versão do projeto, lida do package.json (o rootDir do tsconfig impede importá-lo). */
export function readVersion(): string {
  const raw = readFileSync(new URL("../../package.json", import.meta.url), "utf8");
  return PackageJson.parse(JSON.parse(raw)).version;
}

const stderrLog: Log = (line) => {
  process.stderr.write(`${line}\n`);
};

/** Devolve o exit code quando não sobe; `undefined` quando fica no ar. */
async function main(argv: string[], log: Log): Promise<number | undefined> {
  // Ordem: argumentos → ambiente → base. Nada é escrito no stdout antes (nem depois) do transporte.
  let store: SqliteOpsStore;
  try {
    parseMcpArgs(argv);
    store = new SqliteOpsStore(loadStoreEnv(process.env).dbPath);
  } catch (e) {
    if (e instanceof McpUsageError || e instanceof ConfigError || e instanceof StoreUnavailableError) {
      log(e.message);
      return 2;
    }
    throw e;
  }

  const server = createMcpServer({ store, version: readVersion(), log });

  // Fecha a base uma vez só: cliente fechou o stdin (o transporte não avisa) ou sinal de término.
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await server.close();
    store.close();
  };
  process.stdin.once("end", () => void shutdown());
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());

  await server.connect(new StdioServerTransport());
  log(`${MCP_SERVER_NAME} MCP pronto (stdio, store: sqlite (${displayPath(store.path)}))`);
  return undefined;
}

if (import.meta.main) {
  const code = await main(process.argv.slice(2), stderrLog);
  if (code !== undefined) process.exitCode = code;
}
