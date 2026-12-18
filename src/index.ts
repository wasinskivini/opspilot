// Ponto de entrada do servidor HTTP (raiz de composição): npm run dev -- [--store sqlite|memory]
// Valida flags, ambiente e base ANTES de escutar (FR-020); depois monta modelo, ferramentas e app.
// Contratos: specs/003-chat-http-endpoint/contracts/http-chat.md ("Servidor") e o delta de
// specs/004-sqlite-ops-store/contracts/cli.md (base SQLite, OPSPILOT_DB).
import type { Server } from "node:http";
import { parseArgs } from "node:util";
import { z } from "zod";
import { failureType } from "./agents/failure.ts";
import { createLearner, type Learner } from "./agents/learning.ts";
import { createModels } from "./agents/model.ts";
import { createSummarizer, summaryCap } from "./agents/summary.ts";
import { createTools } from "./agents/tools.ts";
import { STORE_KINDS, type StoreKind } from "./arena.ts";
import { readFileSync } from "node:fs";
import {
  ConfigError,
  loadA2aEnv,
  loadContextEnv,
  loadCorsEnv,
  loadOpenRouterEnv,
  loadServerEnv,
  loadStoreEnv,
  type A2aConfig,
} from "./config/env.ts";
import { createRouter } from "./graph/router.ts";
import { ROUTES } from "./graph/routes.ts";
import { createApp, listen } from "./http/server.ts";
import { embed as localEmbed, type Embed } from "./memory/embeddings.ts";
import { SqliteMemoryStore, type MemoryStore } from "./memory/memory-store.ts";
import { codePositions } from "./obs/events.ts";
import { createLogger } from "./obs/logger.ts";
import type { ConversationStore } from "./store/conversation-store.ts";
import { createMemoryStore } from "./store/memory.ts";
import { displayPath } from "./store/paths.ts";
import { SqliteConversationStore } from "./store/sqlite-conversation-store.ts";
import { SqliteOpsStore } from "./store/sqlite-ops-store.ts";
import type { RequestStore } from "./store/request-store.ts";
import { SqliteRequestStore } from "./store/sqlite-request-store.ts";
import { StoreUnavailableError, type OpsStore } from "./store/ops-store.ts";

// ---------------------------------------------------------------------------------------------
// Flags (validadas com zod antes de qualquer outra coisa)
// ---------------------------------------------------------------------------------------------

const USAGE = "uso: npm run dev -- [--store sqlite|memory]";

export class ServerUsageError extends Error {
  constructor(problem: string) {
    super(`${problem}\n${USAGE}`);
    this.name = "ServerUsageError";
  }
}

const FLAGS = { store: { type: "string" } } as const;

const ServerFlags = z.object({ store: z.enum(STORE_KINDS).default("sqlite") });

export interface ServerArgs {
  store: StoreKind;
}

const invalidStore = (raw: string | undefined) =>
  `--store: valor inválido "${raw ?? ""}". Válidos: ${STORE_KINDS.join(", ")}`;

export function parseServerArgs(argv: string[]): ServerArgs {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: FLAGS, allowPositionals: true, strict: true });
  } catch (e) {
    const code = (e as { code?: string }).code;
    const flag = /'(--?[\w-]+)/.exec((e as Error).message)?.[1] ?? "";
    if (code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") {
      throw new ServerUsageError(`flag desconhecida "${flag}". Válidas: --store`);
    }
    if (code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") throw new ServerUsageError(invalidStore(undefined));
    throw e;
  }

  const [extra] = parsed.positionals;
  if (extra !== undefined) throw new ServerUsageError(`argumento inesperado "${extra}"`);

  const flags = ServerFlags.safeParse(parsed.values);
  if (!flags.success) throw new ServerUsageError(invalidStore(parsed.values.store));
  return { store: flags.data.store };
}

// ---------------------------------------------------------------------------------------------
// Base: aberta uma vez, sem voltar ao seed (diferente da arena)
// ---------------------------------------------------------------------------------------------

interface OpenedStores {
  store: OpsStore;
  /** Conversas do /chat (feature 007): na mesma base, com conexão própria. */
  conversations: ConversationStore;
  /** Fatos sobre cada pessoa (feature 008): na mesma base, com conexão própria. */
  memories: MemoryStore;
  /** Registro dos pedidos e do trace (feature 015): na mesma base, com conexão própria. */
  requests: RequestStore;
  /** Onde estão os dados, para a linha de inicialização. */
  label: string;
  close(): void;
}

/**
 * Abre as operações, as conversas, as memórias e os pedidos. `memory` descarta tudo ao fechar e ignora `dbPath`.
 * Base inacessível ou incompatível falha aqui, antes de escutar, sem deixar conexão aberta. Base nova
 * recebe o seed. O modelo de proximidade só é carregado no primeiro uso de `embed`.
 * @throws StoreUnavailableError
 */
export function openStores(kind: StoreKind, dbPath: string, embed: Embed = localEmbed): OpenedStores {
  const path = kind === "memory" ? ":memory:" : dbPath;
  const open: Array<{ close(): void }> = [];
  const track = <T extends { close(): void }>(store: T): T => {
    open.unshift(store); // fecha na ordem inversa da abertura
    return store;
  };
  const close = () => {
    for (const store of open) store.close();
  };
  try {
    const ops = kind === "memory" ? undefined : track(new SqliteOpsStore(path));
    const conversations = track(new SqliteConversationStore(path));
    const memories = track(new SqliteMemoryStore(path, { embed }));
    const requests = track(new SqliteRequestStore(path));
    return {
      store: ops ?? createMemoryStore(),
      conversations,
      memories,
      requests,
      label: ops ? `sqlite (${displayPath(ops.path)})` : "memory (seed, descartável)",
      close,
    };
  } catch (e) {
    close();
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------
// Encerramento
// ---------------------------------------------------------------------------------------------

/**
 * Para o servidor, espera os aprendizados em curso (até `drainMs`, padrão do refletor) e só então fecha a
 * base: um aprendizado nunca grava com ela fechada (009, research R5). Derrubar as conexões interrompe as
 * execuções em curso (003, FR-011).
 */
export async function shutdown({
  server,
  learner,
  close,
  drainMs,
}: {
  server: Server;
  learner: Learner;
  close: () => void;
  drainMs?: number;
}): Promise<void> {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
  await learner.drain(drainMs);
  close();
}

// ---------------------------------------------------------------------------------------------
// A2A (021)
// ---------------------------------------------------------------------------------------------

/** A versão do ops-pilot, publicada no cartão do A2A. */
const PACKAGE_VERSION = z
  .object({ version: z.string().min(1) })
  .parse(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))).version;

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

/** Fora do loopback, as chaves trafegariam sem cifra (FR-019). */
export const isLoopback = (host: string): boolean => LOOPBACK.has(host);

/** O trecho da linha de subida sobre o A2A, sem nomes nem chaves. */
export function a2aSummary({ clients }: A2aConfig): string {
  if (clients.length === 0) return "A2A desabilitado";
  const reads = clients.filter((c) => c.permission === "read").length;
  const plural = clients.length === 1 ? "cliente" : "clientes";
  return `A2A: ${clients.length} ${plural} (${reads} leitura, ${clients.length - reads} escrita)`;
}

// ---------------------------------------------------------------------------------------------
// Execução
// ---------------------------------------------------------------------------------------------

/** Devolve o exit code quando não sobe; `undefined` quando fica no ar. */
async function main(argv: string[]): Promise<number | undefined> {
  let opened: OpenedStores;
  let config;
  let address;
  let budget;
  let origins;
  let a2a;
  try {
    const args = parseServerArgs(argv);
    config = loadOpenRouterEnv(process.env);
    address = loadServerEnv(process.env);
    budget = loadContextEnv(process.env);
    origins = loadCorsEnv(process.env);
    a2a = loadA2aEnv(process.env, address);
    opened = openStores(args.store, args.store === "memory" ? ":memory:" : loadStoreEnv(process.env).dbPath);
  } catch (e) {
    if (e instanceof ServerUsageError || e instanceof ConfigError || e instanceof StoreUnavailableError) {
      console.error(e.message);
      return 2;
    }
    throw e;
  }

  // 015: um log só, em JSON, para o servidor e para tudo o que ele usa.
  const log = createLogger();
  // 014: as sessões acompanham o modelo, para o grafo saber de cada pedido se ele trocou para a reserva ou ficou sem modelo.
  const { model, sessions } = createModels(config, { reserve: config.fallback, log });
  const learner = createLearner({ model, memories: opened.memories, log });
  const summarizer = createSummarizer({
    model,
    conversations: opened.conversations,
    maxTokens: summaryCap(budget.summary),
    log,
  });
  const app = createApp({
    deps: { model, tools: createTools(opened.store) },
    sessions,
    conversations: opened.conversations,
    memories: opened.memories,
    requests: opened.requests,
    learner,
    summarizer,
    // 013: o roteador escolhe a estratégia de cada pedido sem `strategy`, com o mesmo modelo.
    router: createRouter({ model, routes: ROUTES, log }),
    budget,
    origins,
    log,
    a2a: { config: a2a, version: PACKAGE_VERSION },
  });
  let server: Server;
  try {
    server = await listen(app, address);
  } catch (e) {
    console.error(`Não foi possível escutar em ${address.host}:${address.port}: ${(e as Error).message}`);
    opened.close();
    return 2;
  }
  // Antes da linha de subida: quem lê o terminal vê o aviso junto dela.
  if (a2a.clients.length > 0 && !isLoopback(address.host)) log({ event: "a2a.insecure_host", host: address.host });
  console.log(`OpsPilot ouvindo em http://${address.host}:${address.port} (store: ${opened.label}; ${a2aSummary(a2a)})`);

  // `process.exit`: um download de modelo travado não segura o processo. O encerramento tem limite, então um
  // sinal repetido é ignorado (pelo npm, um Ctrl+C pode chegar duas vezes).
  let stopping = false;
  const onSignal = () => {
    if (stopping) return;
    stopping = true;
    void shutdown({ server, learner, close: () => opened.close() }).then(
      () => process.exit(0),
      (error: unknown) => {
        log({ event: "server.shutdown_failed", failure: failureType(error), at: codePositions(error) });
        process.exit(1);
      },
    );
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  return undefined;
}

if (import.meta.main) {
  const code = await main(process.argv.slice(2));
  if (code !== undefined) process.exitCode = code;
}
