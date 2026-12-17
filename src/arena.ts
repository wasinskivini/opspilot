// Arena (Controller/CLI): roda estratégias sobre a mesma pergunta e imprime traces, métricas e
// um resumo comparativo. Contratos: specs/001-reasoning-core/contracts/cli.md e o delta de
// specs/004-sqlite-ops-store/contracts/cli.md (--store sqlite|memory).
import { parseArgs } from "node:util";
import { z } from "zod";
import { createModel } from "./agents/model.ts";
import { resolveStrategy, STRATEGIES, type CatalogStrategyName } from "./agents/index.ts";
import {
  errorMessage,
  finishRun,
  type ReasoningStrategy,
  type RunResult,
  type StrategyDeps,
} from "./agents/strategy.ts";
import { createTools } from "./agents/tools.ts";
import { approvedLabel, formatMetrics, formatTrace } from "./agents/trace.ts";
import { ConfigError, loadOpenRouterEnv, loadStoreEnv } from "./config/env.ts";
import { createMemoryStore } from "./store/memory.ts";
import { displayPath } from "./store/paths.ts";
import { SqliteOpsStore } from "./store/sqlite-ops-store.ts";
import { StoreUnavailableError, type OpsStore } from "./store/ops-store.ts";

export const DEFAULT_QUESTION = "Quais alertas estão disparando agora?";

// Nomes da arena derivados do catálogo único (feature 003): cada estratégia `n` e depois `reflect:n`.
const REFLECT_PREFIX = "reflect:";
const CATALOG_NAMES = Object.keys(STRATEGIES) as CatalogStrategyName[];

export type StrategyName = CatalogStrategyName | `reflect:${CatalogStrategyName}`;
export const STRATEGY_NAMES: StrategyName[] = [
  ...CATALOG_NAMES,
  ...CATALOG_NAMES.map((n) => `${REFLECT_PREFIX}${n}` as const),
];

/** Cria a estratégia de um nome da arena: `n` direto do catálogo; `reflect:n` com a reflexão. */
export function createArenaStrategy(name: StrategyName, deps: StrategyDeps): ReasoningStrategy {
  const reflect = name.startsWith(REFLECT_PREFIX);
  const base = reflect ? name.slice(REFLECT_PREFIX.length) : name;
  return resolveStrategy(STRATEGIES, base, { reflect }, deps);
}

export const STORE_KINDS = ["sqlite", "memory"] as const;
export type StoreKind = (typeof STORE_KINDS)[number];

export interface ArenaArgs {
  strategies: StrategyName[];
  maxIterations: number;
  store: StoreKind;
  question: string;
}

// ---------------------------------------------------------------------------------------------
// Flags (validadas com zod antes de qualquer chamada ao modelo: FR-024)
// ---------------------------------------------------------------------------------------------

const USAGE =
  "uso: npm run arena -- [--strategies react,plan-and-execute] [--max-iterations N] " +
  '[--store sqlite|memory] ["pergunta"]';

export class ArenaUsageError extends Error {
  constructor(problems: string[]) {
    super(`${problems.join("\n")}\n${USAGE}`);
    this.name = "ArenaUsageError";
  }
}

const FLAGS = {
  strategies: { type: "string" },
  "max-iterations": { type: "string" },
  store: { type: "string" },
} as const;
type Flag = keyof typeof FLAGS;

const ArenaFlags = z.object({
  strategies: z
    .string()
    .optional()
    .transform((v) =>
      v === undefined ? [...STRATEGY_NAMES] : [...new Set(v.split(",").map((s) => s.trim()).filter(Boolean))],
    )
    .pipe(z.array(z.enum(STRATEGY_NAMES as [StrategyName, ...StrategyName[]])).min(1)),
  "max-iterations": z.coerce.number().int().min(1).default(10),
  store: z.enum(STORE_KINDS).default("sqlite"),
});

const FLAG_PROBLEMS: Record<Flag, (raw: string | undefined) => string> = {
  strategies: (raw) =>
    `--strategies: valor inválido "${raw ?? ""}". Válidas: ${STRATEGY_NAMES.join(", ")}`,
  "max-iterations": (raw) => `--max-iterations: deve ser um inteiro ≥ 1 (recebido: "${raw ?? ""}")`,
  store: (raw) => `--store: valor inválido "${raw ?? ""}". Válidos: ${STORE_KINDS.join(", ")}`,
};

const flagList = () => Object.keys(FLAGS).map((f) => `--${f}`).join(", ");

export function parseArenaArgs(argv: string[]): ArenaArgs {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: FLAGS, allowPositionals: true, strict: true });
  } catch (e) {
    const code = (e as { code?: string }).code;
    const flag = /'(--?[\w-]+)/.exec((e as Error).message)?.[1] ?? "";
    if (code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") {
      throw new ArenaUsageError([`flag desconhecida "${flag}". Válidas: ${flagList()}`]);
    }
    if (code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") {
      // Valor ausente, ou ambíguo para o parseArgs (ex.: "--max-iterations -1").
      const name = flag.replace(/^--/, "");
      const raw = argv[argv.indexOf(flag) + 1];
      throw new ArenaUsageError([
        name in FLAG_PROBLEMS ? FLAG_PROBLEMS[name as Flag](raw) : `flag "${flag}" sem valor`,
      ]);
    }
    throw e;
  }

  const { values, positionals } = parsed;
  const flags = ArenaFlags.safeParse(values);
  if (!flags.success) {
    const invalid = [...new Set(flags.error.issues.map((i) => i.path[0] as Flag))];
    throw new ArenaUsageError(invalid.map((flag) => FLAG_PROBLEMS[flag](values[flag])));
  }

  return {
    strategies: flags.data.strategies,
    maxIterations: flags.data["max-iterations"],
    store: flags.data.store,
    question: positionals.join(" ").trim() || DEFAULT_QUESTION,
  };
}

// ---------------------------------------------------------------------------------------------
// Resumo, exit code e isolamento de falhas (funções puras/testáveis)
// ---------------------------------------------------------------------------------------------

type Outcome = Pick<RunResult, "metrics" | "stoppedBy" | "reflection">;

/**
 * Tabela comparativa (contracts/cli.md). As colunas `approved` e `regenerations` só aparecem
 * quando alguma estratégia refletida rodou; sem elas, a tabela é a mesma da feature 001.
 */
export function formatSummary(rows: ReadonlyArray<{ name: string; result: Outcome }>): string {
  const width = Math.max("strategy".length, ...rows.map((r) => r.name.length)) + 2;
  const reflected = rows.some((r) => r.result.reflection !== undefined);
  const stopWidth = Math.max("stoppedBy".length, ...rows.map((r) => r.result.stoppedBy.length));

  const line = (cells: { name: string; calls: string; latency: string; stoppedBy: string; approved: string; regen: string }) => {
    const head = `${cells.name.padEnd(width)}${cells.calls.padStart(8)}  ${cells.latency.padStart(9)}  `;
    if (!reflected) return head + cells.stoppedBy;
    return `${head}${cells.stoppedBy.padEnd(stopWidth)}  ${cells.approved.padStart(8)}  ${cells.regen.padStart(13)}`;
  };

  return [
    line({
      name: "strategy",
      calls: "llmCalls",
      latency: "latencyMs",
      stoppedBy: "stoppedBy",
      approved: "approved",
      regen: "regenerations",
    }),
    ...rows.map(({ name, result }) =>
      line({
        name,
        calls: String(result.metrics.llmCalls),
        latency: String(Math.round(result.metrics.latencyMs)),
        stoppedBy: result.stoppedBy,
        approved: result.reflection ? approvedLabel(result.reflection.approved) : "-",
        regen: result.reflection ? String(result.reflection.regenerations) : "-",
      }),
    ),
  ].join("\n");
}

/** 0: todas terminaram (answer ou iteration-limit); 1: alguma terminou com erro. */
export function exitCodeFor(results: ReadonlyArray<Pick<RunResult, "stoppedBy">>): number {
  return results.some((r) => r.stoppedBy === "error") ? 1 : 0;
}

/** Roda uma estratégia sem deixar um erro inesperado derrubar as outras (FR-025). */
export async function runIsolated(
  run: () => Promise<RunResult>,
  now: () => number = () => performance.now(),
): Promise<RunResult> {
  const started = now();
  try {
    return await run();
  } catch (e) {
    return finishRun({
      trace: [],
      answer: null,
      stoppedBy: "error",
      limit: "",
      llmCalls: 0,
      latencyMs: now() - started,
      error: errorMessage(e),
    });
  }
}

// ---------------------------------------------------------------------------------------------
// Execução
// ---------------------------------------------------------------------------------------------

interface StoreProvider {
  /** Onde estão os dados, para o cabeçalho da saída. */
  label: string;
  /** OpsStore no mesmo estado inicial para cada estratégia (FR-022). */
  fresh(): Promise<OpsStore>;
  close(): Promise<void>;
}

async function openStore(kind: StoreKind): Promise<StoreProvider> {
  if (kind === "memory") {
    return { label: "memory (seed, descartável)", fresh: async () => createMemoryStore(), close: async () => undefined };
  }
  // Cada estratégia parte do conteúdo que a base tinha no início da arena (snapshot). O que a
  // última estratégia gravar fica na base para as próximas execuções.
  const store = new SqliteOpsStore(loadStoreEnv(process.env).dbPath);
  const initial = store.snapshot();
  return {
    label: `sqlite (${displayPath(store.path)})`,
    fresh: async () => {
      store.restore(initial);
      return store;
    },
    close: async () => store.close(),
  };
}

async function main(argv: string[]): Promise<number> {
  // Flags, configuração e banco validados antes de qualquer chamada ao modelo (FR-007, FR-024).
  let args: ArenaArgs;
  let config;
  let stores: StoreProvider;
  try {
    args = parseArenaArgs(argv);
    config = loadOpenRouterEnv(process.env);
    stores = await openStore(args.store);
  } catch (e) {
    if (e instanceof ArenaUsageError || e instanceof ConfigError || e instanceof StoreUnavailableError) {
      console.error(e.message);
      return 2;
    }
    throw e;
  }

  const model = createModel(config);
  const results: Array<{ name: string; result: RunResult }> = [];
  console.log(`pergunta: ${args.question}\nstore: ${stores.label} | max-iterations: ${args.maxIterations}\n`);

  try {
    for (const name of args.strategies) {
      const result = await runIsolated(async () => {
        const tools = createTools(await stores.fresh());
        return createArenaStrategy(name, { model, tools }).run(args.question, { maxIterations: args.maxIterations });
      });
      console.log(`=== ${name} ===`);
      console.log(formatTrace(result.trace));
      if (result.error !== undefined) console.log(`erro    | ${result.error}`);
      console.log(formatMetrics(result));
      console.log();
      results.push({ name, result });
    }
  } finally {
    await stores.close();
  }

  console.log("=== resumo ===");
  console.log(formatSummary(results));
  return exitCodeFor(results.map((r) => r.result));
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
