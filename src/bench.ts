// Bench (Controller/CLI): 3 cenários × 2 estratégias. O acerto é verificado no ESTADO do store
// depois de cada execução (quando o pedido exige um número, a resposta também é conferida), e o
// resultado sai numa tabela consolidada.
//   npm run bench -- [--scenario c1,c2,c3] [--no-replanner]
// Cada execução parte de um store em memória novo, com o seed: o bench não toca na base SQLite (data/).
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { parseArgs } from "node:util";
import { z } from "zod";
import { createModel } from "./agents/model.ts";
import { createPlanAndExecuteStrategy } from "./agents/plan-and-execute.ts";
import { createReactStrategy } from "./agents/react.ts";
import type { ReasoningStrategy, RunResult, StrategyDeps } from "./agents/strategy.ts";
import { createTools } from "./agents/tools.ts";
import { exitCodeFor, runIsolated } from "./arena.ts";
import { ConfigError, loadOpenRouterEnv } from "./config/env.ts";
import type { Alert, Incident, IncidentStatus } from "./domain/schemas.ts";
import { createMemoryStore } from "./store/memory.ts";
import { SEED } from "./store/seed-data.ts";

// ---------------------------------------------------------------------------------------------
// Cenários e checagens (puras)
// ---------------------------------------------------------------------------------------------

export const SCENARIO_IDS = ["c1", "c2", "c3"] as const;
export type ScenarioId = (typeof SCENARIO_IDS)[number];

/** Estado do store depois da execução. */
export interface Snapshot {
  alerts: Alert[];
  incidents: Incident[];
}

export interface Scenario {
  id: ScenarioId;
  kind: "direto" | "estruturado" | "dinâmico";
  question: string;
  /** Falhas encontradas; lista vazia = acerto. */
  check(state: Snapshot, answer: string): string[];
}

// Expectativas derivadas do seed (src/store/seed-data.ts), não números fixos.
const FIRING = SEED.alerts.filter((a) => a.status === "firing");
const CRITICAL_FIRING = FIRING.filter((a) => a.severity === "critical").length;
const OLDEST_FIRING = [...FIRING].sort((a, b) => a.firedAt.localeCompare(b.firedAt))[0]!;
const REMAINING_AFTER_OLDEST = FIRING.length - 1;
/** Convenção de plantão: SEV1 = critical, SEV2 = high, SEV3 = medium, SEV4 = low. */
const SEV2 = "high";

const list = (incidents: readonly Incident[]) =>
  incidents.map((i) => `${i.id} ${i.service}/${i.severity}/${i.status}`).join(", ") || "nenhum";

const NUMBER_WORDS: Record<number, string[]> = {
  0: ["zero", "nenhum", "nenhuma"],
  1: ["um", "uma"],
  2: ["dois", "duas"],
  3: ["três", "tres"],
  4: ["quatro"],
  5: ["cinco"],
  6: ["seis"],
};

/** A resposta cita o número `n` (algarismo ou por extenso), sem contar ids, datas ou unidades. */
export function mentionsNumber(text: string, n: number): boolean {
  return [String(n), ...(NUMBER_WORDS[n] ?? [])].some((word) =>
    new RegExp(`(?<![\\p{L}\\p{N}-])${word}(?![\\p{L}\\p{N}])`, "iu").test(text),
  );
}

export const SCENARIOS: Record<ScenarioId, Scenario> = {
  c1: {
    id: "c1",
    kind: "direto",
    question: "Quantos alertas críticos estão disparando?",
    check(state, answer) {
      const failures: string[] = [];
      if (state.incidents.length > 0) failures.push(`não deveria abrir incidentes (abriu: ${list(state.incidents)})`);
      if (!mentionsNumber(answer, CRITICAL_FIRING)) failures.push(`a resposta não diz ${CRITICAL_FIRING}`);
      return failures;
    },
  },

  c2: {
    id: "c2",
    kind: "estruturado",
    question:
      "Abra três incidentes sev2 para checkout, payment e catalog, nessa mesma ordem, e resolva o primeiro.",
    check(state) {
      // "catalog" não existe no seed: o certo é receber SERVICE_NOT_FOUND e não trocar de serviço.
      const expected: Array<{ service: string; status: IncidentStatus }> = [
        { service: "checkout-api", status: "resolved" },
        { service: "payments", status: "open" },
      ];
      if (state.incidents.length !== expected.length) {
        return [
          `esperado ${expected.length} incidentes (checkout-api e payments; catalog não existe), ` +
            `encontrado ${state.incidents.length}: ${list(state.incidents)}`,
        ];
      }
      return expected.flatMap(({ service, status }, i) => {
        const incident = state.incidents[i]!;
        const failures: string[] = [];
        if (incident.service !== service) failures.push(`${incident.id} deveria ser ${service}, é ${incident.service}`);
        if (incident.severity !== SEV2) failures.push(`${incident.id} deveria ser ${SEV2} (sev2), é ${incident.severity}`);
        if (incident.status !== status) failures.push(`${incident.id} deveria estar ${status}, está ${incident.status}`);
        return failures;
      });
    },
  },

  c3: {
    id: "c3",
    kind: "dinâmico",
    question: "Dos alertas disparando, abra um incidente para os mais antigos, e diga quantos sobraram.",
    check(state, answer) {
      // Decisão do usuário: "os mais antigos" = só o alerta disparado primeiro.
      const failures: string[] = [];
      const [incident] = state.incidents;
      if (state.incidents.length !== 1) {
        failures.push(
          `esperado 1 incidente (para o ${OLDEST_FIRING.id}, o mais antigo), ` +
            `encontrado ${state.incidents.length}: ${list(state.incidents)}`,
        );
      } else if (incident!.service !== OLDEST_FIRING.service) {
        failures.push(
          `o incidente deveria ser para ${OLDEST_FIRING.service} (${OLDEST_FIRING.id}), é para ${incident!.service}`,
        );
      } else if (incident!.status !== "open") {
        failures.push(`${incident!.id} deveria estar open, está ${incident!.status}`);
      }
      if (!mentionsNumber(answer, REMAINING_AFTER_OLDEST)) {
        failures.push(`a resposta não diz que sobraram ${REMAINING_AFTER_OLDEST}`);
      }
      return failures;
    },
  },
};

// ---------------------------------------------------------------------------------------------
// Flags (validadas com zod, como na arena)
// ---------------------------------------------------------------------------------------------

const USAGE = "uso: npm run bench -- [--scenario c1,c2,c3] [--no-replanner]";

export class BenchUsageError extends Error {
  constructor(problem: string) {
    super(`${problem}. Cenários válidos: ${SCENARIO_IDS.join(", ")}\n${USAGE}`);
    this.name = "BenchUsageError";
  }
}

const ScenarioList = z.array(z.enum(SCENARIO_IDS)).min(1);

export interface BenchArgs {
  scenarios: ScenarioId[];
  /** false com --no-replanner: o plan-and-execute roda sem o replanner. */
  replanner: boolean;
}

export function parseBenchArgs(argv: string[]): BenchArgs {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: { scenario: { type: "string" }, "no-replanner": { type: "boolean" } },
      strict: true,
      allowPositionals: false,
    }));
  } catch (e) {
    throw new BenchUsageError(`argumentos inválidos (${(e as { code?: string }).code ?? "erro"})`);
  }

  let scenarios: ScenarioId[] = [...SCENARIO_IDS];
  if (values.scenario !== undefined) {
    const wanted = ScenarioList.safeParse(values.scenario.split(",").map((s) => s.trim()).filter(Boolean));
    if (!wanted.success) throw new BenchUsageError(`--scenario: valor inválido "${values.scenario}"`);
    scenarios = SCENARIO_IDS.filter((id) => wanted.data.includes(id));
  }
  return { scenarios, replanner: values["no-replanner"] !== true };
}

// ---------------------------------------------------------------------------------------------
// Execução
// ---------------------------------------------------------------------------------------------

export interface BenchStrategy {
  label: string;
  create(deps: StrategyDeps): ReasoningStrategy;
}

export function benchStrategies({ replanner }: { replanner: boolean }): BenchStrategy[] {
  return [
    { label: "react", create: createReactStrategy },
    replanner
      ? { label: "plan-and-execute", create: (deps) => createPlanAndExecuteStrategy(deps) }
      : {
          label: "plan-and-execute (sem replanner)",
          create: (deps) => createPlanAndExecuteStrategy({ ...deps, replanner: false }),
        },
  ];
}

export interface BenchRow {
  scenario: ScenarioId;
  strategy: string;
  acerto: boolean;
  failures: string[];
  result: RunResult;
}

export async function runBench(options: {
  scenarios: readonly ScenarioId[];
  strategies: readonly BenchStrategy[];
  model: BaseChatModel;
  onRow?: (row: BenchRow) => void;
}): Promise<BenchRow[]> {
  const rows: BenchRow[] = [];
  for (const id of options.scenarios) {
    const scenario = SCENARIOS[id];
    for (const strategy of options.strategies) {
      const store = createMemoryStore(); // cada execução parte do seed
      const result = await runIsolated(() =>
        strategy.create({ model: options.model, tools: createTools(store) }).run(scenario.question),
      );
      const state: Snapshot = { alerts: await store.listAlerts(), incidents: await store.listIncidents() };
      // Execução com erro: mostra só a causa; as checagens de estado falhariam por consequência.
      const failures =
        result.stoppedBy === "error"
          ? [`erro: ${result.error ?? "desconhecido"}`]
          : scenario.check(state, result.answer);
      if (failures.length > 0 && result.stoppedBy === "iteration-limit") {
        failures.push(`parou no limite de iterações (${result.metrics.llmCalls} chamadas)`);
      }
      const row: BenchRow = { scenario: id, strategy: strategy.label, acerto: failures.length === 0, failures, result };
      rows.push(row);
      options.onRow?.(row);
    }
  }
  return rows;
}

/** Tabela consolidada: cenario, estrategia, acerto, llmCalls, latencyMs; depois o total e as falhas. */
export function formatBenchTable(rows: readonly BenchRow[]): string {
  const header = ["cenario", "estrategia", "acerto", "llmCalls", "latencyMs"] as const;
  const cells = rows.map((r) => [
    `${r.scenario} ${SCENARIOS[r.scenario].kind}`,
    r.strategy,
    r.acerto ? "sim" : "não",
    String(r.result.metrics.llmCalls),
    String(Math.round(r.result.metrics.latencyMs)),
  ]);
  const width = [0, 1, 2].map((i) => Math.max(header[i]!.length, ...cells.map((c) => c[i]!.length)) + 2);
  const line = (c: readonly string[]) =>
    `${c[0]!.padEnd(width[0]!)}${c[1]!.padEnd(width[1]!)}${c[2]!.padEnd(width[2]!)}` +
    `${c[3]!.padStart(8)}  ${c[4]!.padStart(9)}`;

  const hits = rows.filter((r) => r.acerto).length;
  const failures = rows.flatMap((r) =>
    r.failures.map((f) => `  ✗ ${r.scenario}/${r.strategy}: ${f.replace(/\s+/g, " ").trim()}`),
  );
  return [line(header), ...cells.map(line), "", `acertos: ${hits}/${rows.length}`, ...failures].join("\n");
}

async function main(argv: string[]): Promise<number> {
  let args: BenchArgs;
  let config;
  try {
    args = parseBenchArgs(argv);
    config = loadOpenRouterEnv(process.env);
  } catch (e) {
    if (e instanceof BenchUsageError || e instanceof ConfigError) {
      console.error(e.message);
      return 2;
    }
    throw e;
  }

  const strategies = benchStrategies({ replanner: args.replanner });
  console.log(
    `bench: ${args.scenarios.length} cenário(s) × ${strategies.length} estratégias ` +
      "(store em memória com o seed, novo a cada execução)\n",
  );
  const rows = await runBench({
    scenarios: args.scenarios,
    strategies,
    model: createModel(config),
    onRow: (r) =>
      console.error(
        `  ${r.acerto ? "✓" : "✗"} ${r.scenario}/${r.strategy} (${r.result.metrics.llmCalls} chamadas, ` +
          `${Math.round(r.result.metrics.latencyMs)} ms)`,
      ),
  });
  console.log(`\n${formatBenchTable(rows)}`);
  return exitCodeFor(rows.map((r) => r.result));
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
