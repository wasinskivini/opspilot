import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { callTool, callTools, reply, ScriptedModel } from "./agents/testing/scripted-model.ts";
import {
  BenchUsageError,
  benchStrategies,
  formatBenchTable,
  mentionsNumber,
  parseBenchArgs,
  runBench,
  SCENARIOS,
  type BenchRow,
  type Snapshot,
} from "./bench.ts";
import { createMemoryStore } from "./store/memory.ts";
import type { OpsStore } from "./store/ops-store.ts";

/** Estado do store depois das operações dadas, a partir do seed. */
async function stateAfter(ops: (store: OpsStore) => Promise<unknown> = async () => undefined): Promise<Snapshot> {
  const store = createMemoryStore();
  await ops(store);
  return { alerts: await store.listAlerts(), incidents: await store.listIncidents() };
}

const open = (store: OpsStore, service: string, severity: "critical" | "high" | "medium" | "low" = "high") =>
  store.openIncident({ title: `Incidente ${service}`, service, severity });

describe("parseBenchArgs", () => {
  it("padrão: os 3 cenários, com replanner", () => {
    assert.deepEqual(parseBenchArgs([]), { scenarios: ["c1", "c2", "c3"], replanner: true });
  });

  it("--scenario escolhe um ou mais, na ordem c1 → c3", () => {
    assert.deepEqual(parseBenchArgs(["--scenario", "c2"]).scenarios, ["c2"]);
    assert.deepEqual(parseBenchArgs(["--scenario=c3,c1"]).scenarios, ["c1", "c3"]);
  });

  it("--no-replanner desliga o replanner do plan-and-execute", () => {
    assert.equal(parseBenchArgs(["--no-replanner"]).replanner, false);
  });

  it("cenário, flag ou argumento inválidos listam os valores válidos", () => {
    for (const argv of [["--scenario", "c9"], ["--scenario", ""], ["--foo"], ["pergunta solta"]]) {
      assert.throws(
        () => parseBenchArgs(argv),
        (e: unknown) => e instanceof BenchUsageError && /c1, c2, c3/.test(e.message),
      );
    }
  });
});

describe("mentionsNumber", () => {
  it("reconhece algarismo ou palavra", () => {
    assert.ok(mentionsNumber("Há 1 alerta crítico disparando.", 1));
    assert.ok(mentionsNumber("Há um alerta crítico.", 1));
    assert.ok(mentionsNumber("Sobraram dois alertas.", 2));
    assert.ok(mentionsNumber("Sobraram 2.", 2));
    assert.ok(mentionsNumber("Restam três.", 3));
    assert.ok(mentionsNumber("Nenhum alerta crítico.", 0));
  });

  it("não confunde com ids, unidades ou datas", () => {
    assert.ok(!mentionsNumber("ALT-001: latência p95 acima de 2s em 2026-11-25", 1));
    assert.ok(!mentionsNumber("latência p95 acima de 2s", 2));
  });
});

describe("cenários: acerto verificado no estado do store", () => {
  it("c1: não altera o store e diz quantos críticos estão disparando (1)", async () => {
    const { check } = SCENARIOS.c1;
    assert.deepEqual(check(await stateAfter(), "Há 1 alerta crítico disparando: ALT-001."), []);
    assert.equal(check(await stateAfter(), "Há 3 alertas críticos.").length, 1);
    assert.equal(check(await stateAfter((s) => open(s, "auth")), "Há 1 alerta crítico.").length, 1);
  });

  it("c2: INC-001 checkout-api high resolvido, INC-002 payments high aberto, nada para catalog", async () => {
    const { check } = SCENARIOS.c2;
    const correct = await stateAfter(async (s) => {
      await open(s, "checkout-api");
      await open(s, "payments");
      await s.resolveIncident("INC-001");
    });
    assert.deepEqual(check(correct, ""), []);

    const wrong: Array<[string, (s: OpsStore) => Promise<unknown>]> = [
      ["trocou catalog por outro serviço", async (s) => {
        await open(s, "checkout-api");
        await open(s, "payments");
        await open(s, "search");
        await s.resolveIncident("INC-001");
      }],
      ["severidade errada", async (s) => {
        await open(s, "checkout-api", "medium");
        await open(s, "payments", "medium");
        await s.resolveIncident("INC-001");
      }],
      ["ordem trocada", async (s) => {
        await open(s, "payments");
        await open(s, "checkout-api");
        await s.resolveIncident("INC-001");
      }],
      ["não resolveu o primeiro", async (s) => {
        await open(s, "checkout-api");
        await open(s, "payments");
      }],
    ];
    for (const [label, ops] of wrong) {
      assert.ok(check(await stateAfter(ops), "").length > 0, label);
    }
  });

  it("c3: só o alerta mais antigo (ALT-001, checkout-api) ganha incidente e sobram 2", async () => {
    const { check } = SCENARIOS.c3;
    const correct = await stateAfter((s) => open(s, "checkout-api"));
    assert.deepEqual(check(correct, "Abri o INC-001 para o ALT-001. Sobraram 2 alertas disparando."), []);
    assert.equal(check(correct, "Abri o INC-001. Sobraram 3.").length, 1, "contagem errada");
    assert.ok(check(await stateAfter((s) => open(s, "payments")), "Sobraram 2.").length > 0, "alerta errado");
    const all = await stateAfter(async (s) => {
      for (const svc of ["checkout-api", "payments", "auth"]) await open(s, svc);
    });
    assert.ok(check(all, "Sobraram 0.").length > 0, "abriu para todos");
  });
});

describe("formatBenchTable", () => {
  const sp = (n: number) => " ".repeat(n);
  const row = (strategy: string, acerto: boolean, llmCalls: number, latencyMs: number): BenchRow => ({
    scenario: "c1",
    strategy,
    acerto,
    failures: acerto ? [] : ["a resposta não diz 1"],
    result: { answer: "", trace: [], metrics: { llmCalls, latencyMs }, stoppedBy: "answer" },
  });

  it("tabela consolidada com as colunas pedidas e o total de acertos", () => {
    assert.equal(
      formatBenchTable([row("react", true, 2, 1830), row("plan-and-execute", false, 5, 4120.6)]),
      [
        `cenario${sp(4)}estrategia${sp(8)}acerto  llmCalls  latencyMs`,
        `c1 direto  react${sp(13)}sim${sp(12)}2${sp(7)}1830`,
        `c1 direto  plan-and-execute  não${sp(12)}5${sp(7)}4121`,
        "",
        "acertos: 1/2",
        "  ✗ c1/plan-and-execute: a resposta não diz 1",
      ].join("\n"),
    );
  });
});

describe("formatBenchTable: falhas", () => {
  it("cada falha ocupa uma linha, mesmo com erro de várias linhas", () => {
    const out = formatBenchTable([
      {
        scenario: "c3",
        strategy: "react",
        acerto: false,
        failures: ["erro: 429 Rate limit exceeded\n\nTroubleshooting URL: https://x"],
        result: { answer: "", trace: [], metrics: { llmCalls: 1, latencyMs: 90 }, stoppedBy: "error" },
      },
    ]);
    assert.equal(out.split("\n").at(-1), "  ✗ c3/react: erro: 429 Rate limit exceeded Troubleshooting URL: https://x");
  });
});

describe("runBench (ScriptedModel, sem rede)", () => {
  it("roda cada cenário num store novo e julga pelo estado", async () => {
    const model = new ScriptedModel([
      // c1 / react: lê e responde certo
      callTool("list_alerts", { status: "firing" }),
      reply("Há 1 alerta crítico disparando: ALT-001."),
      // c2 / react: troca catalog por search (errado)
      callTools([
        ["open_incident", { title: "a", service: "checkout-api", severity: "high" }],
        ["open_incident", { title: "b", service: "payments", severity: "high" }],
        ["open_incident", { title: "c", service: "search", severity: "high" }],
      ]),
      callTool("resolve_incident", { id: "INC-001" }),
      reply("Feito."),
    ]);
    const strategies = benchStrategies({ replanner: true }).filter((s) => s.label === "react");
    const rows = await runBench({ scenarios: ["c1", "c2"], strategies, model });

    assert.deepEqual(
      rows.map((r) => [r.scenario, r.strategy, r.acerto, r.result.metrics.llmCalls]),
      [
        ["c1", "react", true, 2],
        ["c2", "react", false, 3],
      ],
    );
    assert.match(rows[1]!.failures.join(" "), /2 incidentes/);
  });

  it("falha que parou no limite de iterações diz isso", async () => {
    const model = new ScriptedModel([callTool("list_alerts", {})], { repeatLast: true });
    const strategies = benchStrategies({ replanner: true }).filter((s) => s.label === "react");
    const [row] = await runBench({ scenarios: ["c2"], strategies, model });

    assert.equal(row!.acerto, false);
    assert.equal(row!.result.stoppedBy, "iteration-limit");
    assert.match(row!.failures.at(-1)!, /parou no limite de iterações \(10 chamadas\)/);
  });

  it("erro da estratégia conta como falha, sem derrubar o bench", async () => {
    const model = new ScriptedModel([new Error("provedor fora do ar")]);
    const strategies = benchStrategies({ replanner: true }).filter((s) => s.label === "react");
    const [row] = await runBench({ scenarios: ["c1"], strategies, model });

    assert.equal(row!.acerto, false);
    assert.deepEqual(row!.failures, ["erro: provedor fora do ar"], "só a causa, sem as checagens que falharam por consequência");
  });

  it("--no-replanner troca o plan-and-execute pela variante sem replanner", () => {
    assert.deepEqual(
      benchStrategies({ replanner: false }).map((s) => s.label),
      ["react", "plan-and-execute (sem replanner)"],
    );
    assert.deepEqual(
      benchStrategies({ replanner: true }).map((s) => s.label),
      ["react", "plan-and-execute"],
    );
  });
});
