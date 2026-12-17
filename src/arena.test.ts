import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ArenaUsageError,
  createArenaStrategy,
  DEFAULT_QUESTION,
  exitCodeFor,
  formatSummary,
  parseArenaArgs,
  runIsolated,
  STRATEGY_NAMES,
} from "./arena.ts";
import { STRATEGIES } from "./agents/index.ts";
import type { RunResult } from "./agents/strategy.ts";
import { ScriptedModel } from "./agents/testing/scripted-model.ts";
import { createTools } from "./agents/tools.ts";
import { createMemoryStore } from "./store/memory.ts";

function usageError(argv: string[]): ArenaUsageError {
  try {
    parseArenaArgs(argv);
  } catch (e) {
    assert.ok(e instanceof ArenaUsageError, "deve lançar ArenaUsageError");
    return e;
  }
  assert.fail("deveria ter lançado ArenaUsageError");
}

describe("parseArenaArgs: opções inválidas listam os valores válidos", () => {
  it("estratégia desconhecida", () => {
    const e = usageError(["--strategies", "react,foo"]);
    assert.match(e.message, /--strategies/);
    assert.match(e.message, /foo/);
    assert.match(e.message, /react, plan-and-execute/);
  });

  it("--strategies vazio", () => {
    assert.match(usageError(["--strategies", ""]).message, /react, plan-and-execute/);
  });

  it("--max-iterations não positivo ou não inteiro", () => {
    for (const value of ["0", "-1", "abc", "1.5"]) {
      assert.match(usageError(["--max-iterations", value]).message, /--max-iterations: deve ser um inteiro ≥ 1/);
    }
  });

  it("--store inválido", () => {
    assert.match(usageError(["--store", "redis"]).message, /Válidos: sqlite, memory/);
    for (const store of ["json", "mysql"]) {
      assert.match(usageError(["--store", store]).message, /Válidos: sqlite, memory$/m);
    }
  });

  it("flag desconhecida lista as flags válidas", () => {
    assert.match(usageError(["--foo"]).message, /--strategies, --max-iterations, --store/);
  });

  it("vários erros aparecem juntos", () => {
    const e = usageError(["--strategies", "foo", "--max-iterations", "0"]);
    assert.match(e.message, /--strategies/);
    assert.match(e.message, /--max-iterations/);
  });
});

const run = (stoppedBy: RunResult["stoppedBy"], llmCalls: number, latencyMs: number) => ({
  metrics: { llmCalls, latencyMs },
  stoppedBy,
});

describe("formatSummary", () => {
  it("monta a tabela comparativa do contrato", () => {
    assert.equal(
      formatSummary([
        { name: "react", result: run("answer", 2, 1830) },
        { name: "plan-and-execute", result: run("answer", 5, 4120.6) },
      ]),
      [
        "strategy          llmCalls  latencyMs  stoppedBy",
        "react                    2       1830  answer",
        "plan-and-execute         5       4121  answer",
      ].join("\n"),
    );
  });
});

describe("arena com reflexão (US3)", () => {
  const ALL = ["react", "plan-and-execute", "reflect:react", "reflect:plan-and-execute"];
  const sp = (n: number) => " ".repeat(n);

  it("registra as quatro estratégias, nessa ordem, e o padrão roda todas", () => {
    assert.deepEqual(STRATEGY_NAMES, ALL);
    assert.deepEqual(parseArenaArgs([]).strategies, ALL);
  });

  it("reflect:foo lista as quatro válidas", () => {
    assert.match(usageError(["--strategies", "reflect:foo"]).message, new RegExp(ALL.join(", ")));
  });

  it("resumo ganha approved e regenerations quando há estratégia refletida", () => {
    assert.equal(
      formatSummary([
        { name: "react", result: run("answer", 2, 1830) },
        { name: "reflect:react", result: { ...run("answer", 3, 2410), reflection: { approved: true, regenerations: 0 } } },
      ]),
      [
        `strategy${sp(7)}llmCalls  latencyMs  stoppedBy  approved  regenerations`,
        `react${sp(17)}2${sp(7)}1830  answer${sp(12)}-${sp(14)}-`,
        `reflect:react${sp(9)}3${sp(7)}2410  answer${sp(10)}yes${sp(14)}0`,
      ].join("\n"),
    );
  });

  it("stoppedBy longo alinha as colunas e não avaliada aparece como -", () => {
    assert.equal(
      formatSummary([
        {
          name: "reflect:react",
          result: { ...run("iteration-limit", 1, 5), reflection: { approved: null, regenerations: 0 } },
        },
      ]),
      [
        `strategy${sp(7)}llmCalls  latencyMs  stoppedBy${sp(6)}  approved  regenerations`,
        `reflect:react${sp(9)}1${sp(10)}5  iteration-limit${sp(9)}-${sp(14)}0`,
      ].join("\n"),
    );
  });
});

describe("exitCodeFor", () => {
  it("0 quando todas terminam com answer ou iteration-limit", () => {
    assert.equal(exitCodeFor([run("answer", 1, 1), run("iteration-limit", 2, 2)]), 0);
  });

  it("1 quando alguma termina com erro", () => {
    assert.equal(exitCodeFor([run("answer", 1, 1), run("error", 1, 1)]), 1);
  });
});

describe("runIsolated", () => {
  it("erro inesperado vira resultado com stoppedBy error, sem lançar", async () => {
    const result = await runIsolated(async () => {
      throw new Error("bug na estratégia");
    });
    assert.equal(result.stoppedBy, "error");
    assert.equal(result.error, "bug na estratégia");
    assert.equal(result.trace.at(-1)?.type, "answer");
  });

  it("resultado normal passa direto", async () => {
    const ok: RunResult = {
      answer: "ok",
      trace: [{ type: "answer", text: "ok" }],
      metrics: { llmCalls: 1, latencyMs: 5 },
      stoppedBy: "answer",
    };
    assert.deepEqual(await runIsolated(async () => ok), ok);
  });
});

describe("parseArenaArgs", () => {
  it("padrões: todas as estratégias, 10 iterações e a pergunta de referência", () => {
    const args = parseArenaArgs([]);
    assert.deepEqual(args.strategies, [...STRATEGY_NAMES]);
    assert.equal(args.maxIterations, 10);
    assert.equal(args.question, DEFAULT_QUESTION);
    assert.equal(DEFAULT_QUESTION, "Quais alertas estão disparando agora?");
  });

  it("pergunta posicional, com ou sem aspas", () => {
    assert.equal(parseArenaArgs(["Quais incidentes estão abertos?"]).question, "Quais incidentes estão abertos?");
    assert.equal(parseArenaArgs(["Quais", "incidentes?"]).question, "Quais incidentes?");
  });

  it("--strategies react", () => {
    assert.deepEqual(parseArenaArgs(["--strategies", "react"]).strategies, ["react"]);
  });

  it("--strategies reflect:plan-and-execute", () => {
    assert.deepEqual(parseArenaArgs(["--strategies", "reflect:plan-and-execute"]).strategies, [
      "reflect:plan-and-execute",
    ]);
  });

  it("--strategies react,reflect:react", () => {
    assert.deepEqual(parseArenaArgs(["--strategies", "react,reflect:react"]).strategies, ["react", "reflect:react"]);
  });

  it("--max-iterations 3 (com espaço ou =)", () => {
    assert.equal(parseArenaArgs(["--max-iterations", "3"]).maxIterations, 3);
    assert.equal(parseArenaArgs(["--max-iterations=3"]).maxIterations, 3);
  });

  it("--store: sqlite por padrão, ou memory", () => {
    assert.equal(parseArenaArgs([]).store, "sqlite");
    assert.equal(parseArenaArgs(["--store", "sqlite"]).store, "sqlite");
    assert.equal(parseArenaArgs(["--store=memory"]).store, "memory");
  });
});

describe("arena sobre o catálogo único (feature 003, US4)", () => {
  const deps = () => ({ model: new ScriptedModel([]), tools: createTools(createMemoryStore()) });

  it("deriva os nomes do catálogo: cada estratégia e depois cada uma com reflect:", () => {
    const names = Object.keys(STRATEGIES);
    assert.deepEqual(STRATEGY_NAMES, [...names, ...names.map((n) => `reflect:${n}`)]);
  });

  it("cria cada nome aceito pela arena com o nome certo, sem chamar o modelo", () => {
    for (const name of STRATEGY_NAMES) {
      const d = deps();
      assert.equal(createArenaStrategy(name, d).name, name);
      assert.equal(d.model.callCount, 0);
    }
  });
});
