// As duas saídas do log (015, contracts/logging.md): JSON no servidor, texto na arena e nos benches.
import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import type { LogEvent } from "./events.ts";
import { createLogger, textLog } from "./logger.ts";
import { withRequestId } from "./request-context.ts";

const NOW = () => new Date("2026-12-15T18:40:04.523Z");

function capture() {
  const lines: string[] = [];
  return { lines, log: createLogger({ now: NOW, write: (line) => void lines.push(line) }) };
}

describe("createLogger", () => {
  it("uma linha JSON, com ts, level, event e requestId nessa ordem, e depois os campos", () => {
    const { lines, log } = capture();
    withRequestId("r1", () => log({ event: "model.fallback", from: "p/a", to: "p/b", failure: "HTTP 503", attempts: 2, stage: "react" }));
    assert.deepEqual(lines, [
      '{"ts":"2026-12-15T18:40:04.523Z","level":"warn","event":"model.fallback","requestId":"r1","from":"p/a","to":"p/b","failure":"HTTP 503","attempts":2,"stage":"react"}',
    ]);
  });

  it("fora de um pedido não há requestId; campo sem valor não aparece", () => {
    const { lines, log } = capture();
    log({ event: "request.end", status: 404, outcome: "rejected", code: "NOT_FOUND", durationMs: 1, conversationId: null, strategy: undefined, recorded: false });
    assert.deepEqual(JSON.parse(lines[0]!), {
      ts: "2026-12-15T18:40:04.523Z",
      level: "info",
      event: "request.end",
      status: 404,
      outcome: "rejected",
      code: "NOT_FOUND",
      durationMs: 1,
      recorded: false,
    });
  });

  it("texto com quebra de linha continua numa linha só", () => {
    const { lines, log } = capture();
    log({ event: "router.failed", failure: "Erro\nestranho\r\n x" });
    assert.equal(lines.length, 1);
    assert.doesNotMatch(lines[0]!, /[\n\r]/);
    assert.equal(JSON.parse(lines[0]!).failure, "Erro\nestranho\r\n x");
  });

  it("níveis: falha contornada é warn; o que chega a quem pediu, ou perde dado, é error", () => {
    const end = { event: "request.end", outcome: "failed", durationMs: 1, recorded: true } as const;
    const cases: Array<[LogEvent, string]> = [
      [{ event: "request.start" }, "info"],
      [{ event: "trace", seq: 0, node: "react", type: "plan", steps: 1 }, "info"],
      [{ ...end, outcome: "completed", status: 200 }, "info"],
      [{ ...end, outcome: "client_closed", status: null }, "info"],
      [{ ...end, outcome: "rejected", status: 422 }, "info"],
      [{ ...end, status: 500 }, "error"],
      [{ ...end, status: 504 }, "error"],
      [{ event: "request.save_failed", failure: "x" }, "error"],
      [{ event: "router.failed", failure: "x" }, "warn"],
      [{ event: "summary.failed", stage: "chamada", failure: "x" }, "warn"],
      [{ event: "summary.discarded", reason: "vazio" }, "warn"],
      [{ event: "recall.failed", failure: "x" }, "warn"],
      [{ event: "learning.saved", memoryId: "MEM-001", replaced: false }, "info"],
      [{ event: "learning.discarded", reason: "x" }, "warn"],
      [{ event: "learning.failed", stage: "análise", failure: "x" }, "warn"],
      [{ event: "model.unavailable", failure: "x", stage: "react" }, "error"],
      [{ event: "internal.error", failure: "x", at: [] }, "error"],
      [{ event: "server.shutdown_failed", failure: "x", at: [] }, "error"],
    ];
    for (const [event, level] of cases) {
      const { lines, log } = capture();
      log(event);
      assert.equal(JSON.parse(lines[0]!).level, level, event.event);
    }
  });

  it("escrita ou relógio que lançam não chegam a quem chamou (FR-020)", () => {
    const broken = () => {
      throw new Error("stream fechado");
    };
    createLogger({ write: broken })({ event: "request.start" });
    createLogger({ now: broken, write: () => {} })({ event: "request.start" });
  });

  it("o padrão é o stderr", () => {
    const spy = mock.method(console, "error", () => {});
    try {
      createLogger()({ event: "request.start" });
      assert.equal(JSON.parse(String(spy.mock.calls[0]!.arguments[0])).event, "request.start");
    } finally {
      spy.mock.restore();
    }
  });
});

describe("textLog: as linhas dos contratos anteriores (FR-022)", () => {
  const cases: Array<[LogEvent, string]> = [
    [{ event: "router.failed", failure: "TIMEOUT" }, "[ops-pilot] roteador: falhou (TIMEOUT)"],
    [{ event: "summary.failed", stage: "chamada", failure: "TIMEOUT" }, "[ops-pilot] resumo: falhou na chamada (TIMEOUT)"],
    [{ event: "summary.failed", stage: "gravação", failure: "TypeError" }, "[ops-pilot] resumo: falhou ao guardar (TypeError)"],
    [{ event: "summary.discarded", reason: "vazio" }, "[ops-pilot] resumo: descartado (vazio)"],
    [{ event: "recall.failed", failure: "TypeError" }, "[ops-pilot] pedido atendido sem memória: TypeError"],
    [{ event: "learning.saved", memoryId: "MEM-001", replaced: false }, "[ops-pilot] aprendizado: gravado MEM-001"],
    [{ event: "learning.saved", memoryId: "MEM-001", replaced: true }, "[ops-pilot] aprendizado: gravado MEM-001, no lugar do anterior"],
    [{ event: "learning.discarded", reason: "parece conter um segredo" }, "[ops-pilot] aprendizado: descartado (parece conter um segredo)"],
    [{ event: "learning.failed", stage: "análise", failure: "Error" }, "[ops-pilot] aprendizado: falhou na análise (Error)"],
    [{ event: "learning.failed", stage: "gravação", failure: "TIMEOUT" }, "[ops-pilot] aprendizado: falhou ao gravar (TIMEOUT)"],
    [
      { event: "model.fallback", from: "p/a", to: "p/b", failure: "HTTP 503", attempts: 2, stage: "react" },
      "[ops-pilot] modelo: p/a falhou (HTTP 503) em react; usando a reserva p/b",
    ],
    [{ event: "model.unavailable", failure: "HTTP 503", stage: "react" }, "[ops-pilot] modelo: nenhum modelo respondeu (HTTP 503) em react"],
    [{ event: "request.start" }, "[ops-pilot] request.start"],
  ];
  for (const [event, line] of cases) {
    it(line, () => {
      const lines: string[] = [];
      textLog((l) => void lines.push(l))(event);
      assert.deepEqual(lines, [line]);
    });
  }

  it("o padrão é o stderr", () => {
    const spy = mock.method(console, "error", () => {});
    try {
      textLog()({ event: "router.failed", failure: "Error" });
      assert.deepEqual(spy.mock.calls[0]!.arguments, ["[ops-pilot] roteador: falhou (Error)"]);
    } finally {
      spy.mock.restore();
    }
  });
});
