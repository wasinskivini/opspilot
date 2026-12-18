// Os acontecimentos do log e os metadados do trace (015, contracts/logging.md). O que importa: nenhum texto sai.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { codePositions, traceMetadata, type LogEvent } from "./events.ts";
import { createLogger } from "./logger.ts";

const MARK = "MARCA-7319";

describe("traceMetadata", () => {
  const cases: Array<[string, { node: string; type: string } & Record<string, unknown>, Record<string, unknown>]> = [
    ["route", { node: "roteador", type: "route", route: "react", reason: MARK, source: "fallback", failure: "TIMEOUT" }, { route: "react", source: "fallback", failure: "TIMEOUT" }],
    ["fallback", { node: "react", type: "fallback", from: "p/a", to: "p/b", failure: "HTTP 503", attempts: 2 }, { from: "p/a", to: "p/b", failure: "HTTP 503", attempts: 2 }],
    ["summarize", { node: "contexto", type: "summarize", messages: 8, summary: MARK, promptTokens: 90 }, { messages: 8, promptTokens: 90, chars: MARK.length }],
    ["plan", { node: "react", type: "plan", steps: [MARK, MARK] }, { steps: 2 }],
    ["action", { node: "react", type: "action", tool: "list_alerts", args: { q: MARK } }, { tool: "list_alerts", chars: JSON.stringify({ q: MARK }).length }],
    ["observation com resultado", { node: "react", type: "observation", tool: "list_alerts", result: [MARK] }, { tool: "list_alerts", failed: false, chars: MARK.length + 4 }],
    ["observation sem resultado", { node: "react", type: "observation", tool: "list_alerts" }, { tool: "list_alerts", failed: false, chars: 0 }],
    ["observation com erro", { node: "react", type: "observation", tool: "list_alerts", error: MARK }, { tool: "list_alerts", failed: true, chars: MARK.length }],
    ["critique do replanner", { node: "react", type: "critique", text: MARK, decision: "ajustar", remainingSteps: [MARK] }, { verdict: undefined, decision: "ajustar", remainingSteps: 1, chars: MARK.length }],
    ["critique da reflexão", { node: "react", type: "critique", text: "", verdict: "aprovada", remainingSteps: [] }, { verdict: "aprovada", decision: undefined, remainingSteps: 0, chars: 0 }],
    ["thought", { node: "react", type: "thought", text: MARK }, { chars: MARK.length }],
    ["answer", { node: "resposta", type: "answer", text: MARK }, { chars: MARK.length }],
    ["handoff", { node: "team", type: "handoff", turn: 2, to: "executor", brief: MARK }, { turn: 2, to: "executor", failure: undefined, chars: MARK.length }],
    ["handoff com falha", { node: "team", type: "handoff", turn: 3, to: "fim", brief: "", failure: "parse" }, { turn: 3, to: "fim", failure: "parse", chars: 0 }],
  ];
  for (const [label, event, fields] of cases) {
    it(`${label}: só metadados`, () => {
      const logged = traceMetadata(event, 3);
      assert.deepEqual(logged, { event: "trace", seq: 3, node: event.node, type: event.type, ...fields });
      assert.doesNotMatch(JSON.stringify(logged), new RegExp(MARK));
    });
  }

  it("um tipo desconhecido não leva nenhum campo além de seq, node e type", () => {
    const logged = traceMetadata({ node: "react", type: "novo", texto: MARK }, 0);
    assert.deepEqual(logged, { event: "trace", seq: 0, node: "react", type: "novo" });
  });

  it("nome de ferramenta inventado pelo modelo vira desconhecida", () => {
    const toolOf = (tool: string, type = "action") => {
      const logged = traceMetadata({ node: "react", type, tool, args: {} }, 0);
      return "tool" in logged ? logged.tool : null;
    };
    for (const name of ["list_alerts", "a-b_C9", "x".repeat(64)]) assert.equal(toolOf(name), name);
    for (const name of [`senha ${MARK}`, "", "x".repeat(65), "a\nb", "ação", "list_alerts\n"]) {
      assert.equal(toolOf(name), "desconhecida", name);
      assert.equal(toolOf(name, "observation"), "desconhecida", name);
    }
  });
});

describe("codePositions", () => {
  it("até 5 posições do código, sem a mensagem", () => {
    const at = codePositions(new Error(`senha=${MARK}`));
    assert.ok(at.length > 0 && at.length <= 5);
    assert.match(at[0]!, /events\.test\.ts:\d+:\d+/);
    assert.doesNotMatch(at.join("\n"), new RegExp(MARK));
  });

  it("mensagem de várias linhas que imita um stack não passa", () => {
    const fake = `falhou\n    at ${MARK} (arquivo.ts:1:1)\n    at ${MARK} (arquivo.ts:2:2)`;
    const at = codePositions(new Error(fake));
    assert.ok(at.length > 0);
    assert.doesNotMatch(at.join("\n"), new RegExp(MARK));

    // Trocada depois de criada, o stack ainda traz a mensagem antiga: sem como separá-la, nada sai.
    const changed = new Error(fake);
    assert.ok(changed.stack); // montado no primeiro acesso
    changed.message = "outra";
    assert.deepEqual(codePositions(changed), []);
  });

  it("ZodError e o que não é Error não lançam nem levam texto", () => {
    const parsed = z.object({ a: z.literal(MARK) }).safeParse({ a: 1 });
    assert.doesNotMatch(codePositions(parsed.error).join("\n"), new RegExp(MARK));
    for (const value of [MARK, null, undefined, 42, { stack: `x\n    at ${MARK}` }]) assert.deepEqual(codePositions(value), []);
    const bare = new Error("x");
    delete bare.stack;
    assert.deepEqual(codePositions(bare), []);
  });
});

describe("acontecimentos do A2A (021)", () => {
  const lines = (entries: LogEvent[]) => {
    const written: Array<Record<string, unknown>> = [];
    const log = createLogger({ write: (line) => written.push(JSON.parse(line)), now: () => new Date(0) });
    entries.forEach(log);
    return written.map(({ ts: _ts, ...rest }) => rest);
  };

  it("levam só os campos previstos, com o nível de cada um", () => {
    assert.deepEqual(
      lines([
        { event: "a2a.refused", reason: "unauthenticated" },
        { event: "a2a.refused", reason: "rate_limited", client: "deploy" },
        { event: "a2a.replayed", client: "deploy" },
        { event: "a2a.insecure_host", host: "0.0.0.0" },
        { event: "request.start", client: "deploy" },
        { event: "request.end", status: 200, outcome: "completed", durationMs: 1, recorded: true, client: "deploy" },
      ]),
      [
        { level: "warn", event: "a2a.refused", reason: "unauthenticated" },
        { level: "warn", event: "a2a.refused", reason: "rate_limited", client: "deploy" },
        { level: "info", event: "a2a.replayed", client: "deploy" },
        { level: "warn", event: "a2a.insecure_host", host: "0.0.0.0" },
        { level: "info", event: "request.start", client: "deploy" },
        { level: "info", event: "request.end", status: 200, outcome: "completed", durationMs: 1, recorded: true, client: "deploy" },
      ],
    );
  });
});
