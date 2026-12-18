// Estatísticas dos pedidos (016, contracts/http.md). Puro.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { RequestFacts } from "../store/request-store.ts";
import { isFree, percentile, requestStats, windowStart } from "./request-stats.ts";

const fact = (over: Partial<RequestFacts> = {}): RequestFacts => ({
  route: "react",
  client: null,
  model: "p/a:free",
  switchedFrom: null,
  outcome: "completed",
  durationMs: 100,
  promptTokens: 10,
  ...over,
});

describe("windowStart", () => {
  const now = new Date("2026-12-15T12:00:00.000Z");
  for (const [since, from] of [
    ["30m", "2026-12-15T11:30:00.000Z"],
    ["24h", "2026-12-14T12:00:00.000Z"],
    ["7d", "2026-12-08T12:00:00.000Z"],
  ] as const) {
    it(since, () => assert.equal(windowStart(since, now), from));
  }
});

describe("isFree", () => {
  it("final :free, e o roteador gratuito do OpenRouter", () => {
    for (const model of ["p/a:free", "openrouter/free"]) assert.equal(isFree(model), true, model);
    for (const model of ["p/a", "p/free", "p/a:freedom", ":free/p", "x/openrouter/free"]) assert.equal(isFree(model), false, model);
  });
});

describe("percentile: posição mais próxima", () => {
  it("valores conhecidos, em qualquer ordem, sem alterar a lista", () => {
    const list = [5, 1, 4, 2, 3];
    assert.deepEqual([percentile(list, 50), percentile(list, 95)], [3, 5]);
    assert.deepEqual(list, [5, 1, 4, 2, 3]);
    const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
    assert.deepEqual([percentile(hundred, 50), percentile(hundred, 95)], [50, 95]);
    assert.equal(percentile([100, 9], 50), 9); // ordem numérica, e não de texto
    assert.equal(percentile([7], 95), 7);
    assert.equal(percentile([], 50), null);
  });
});

const EMPTY = {
  total: 0,
  errors: 0,
  promptTokens: 0,
  costUsd: 0,
  durationMs: { p50: null, p95: null },
  unknown: { promptTokens: 0, costUsd: 0 },
};

describe("requestStats", () => {
  it("sem pedidos: zeros, tempos null e nenhum grupo", () => {
    assert.deepEqual(requestStats([]), {
      total: 0,
      errors: 0,
      promptTokens: 0,
      costUsd: 0,
      durationMs: { p50: null, p95: null },
      unknown: { promptTokens: 0, costUsd: 0 },
      byRoute: [],
      byModel: [],
      byChannel: [
        { channel: "chat", ...EMPTY },
        { channel: "a2a", ...EMPTY },
      ],
      byClient: [],
    });
  });

  it("total, por rota e por modelo, do maior grupo para o menor e depois pelo nome", () => {
    const stats = requestStats([
      fact({ durationMs: 100 }),
      fact({ durationMs: 300, promptTokens: 30 }),
      fact({ route: "reflection", durationMs: 200, model: "openrouter/free" }),
      fact({ route: "plan-and-execute", outcome: "failed", durationMs: 900, model: "openrouter/free" }),
    ]);
    assert.deepEqual([stats.total, stats.errors, stats.promptTokens, stats.costUsd], [4, 1, 60, 0]);
    assert.deepEqual(stats.durationMs, { p50: 200, p95: 900 });
    assert.deepEqual(stats.byRoute.map((g) => [g.route, g.total, g.errors, g.promptTokens]), [
      ["react", 2, 0, 40],
      ["plan-and-execute", 1, 1, 10],
      ["reflection", 1, 0, 10],
    ]);
    assert.deepEqual(stats.byModel.map((g) => [g.model, g.total, g.errors, g.durationMs.p95]), [
      ["openrouter/free", 2, 1, 900],
      ["p/a:free", 2, 0, 300],
    ]);
  });

  it("quem saiu conta no total, mas não é erro nem entra nos tempos", () => {
    const stats = requestStats([fact({ durationMs: 10 }), fact({ outcome: "client_closed", durationMs: 9000 })]);
    assert.deepEqual([stats.total, stats.errors, stats.durationMs], [2, 0, { p50: 10, p95: 10 }]);
    assert.deepEqual(requestStats([fact({ outcome: "client_closed" })]).durationMs, { p50: null, p95: null });
  });

  it("custo de modelo pago é desconhecido, nunca zero", () => {
    const paid = requestStats([fact({ model: "p/a" })]);
    assert.deepEqual([paid.costUsd, paid.unknown.costUsd, paid.promptTokens], [null, 1, 10]);
    const mixed = requestStats([fact(), fact({ model: "p/a" })]);
    assert.deepEqual([mixed.costUsd, mixed.unknown.costUsd], [0, 1]);
    assert.deepEqual(mixed.byModel.map((g) => [g.model, g.costUsd]), [["p/a", null], ["p/a:free", 0]]);
  });

  it("com troca de modelo, o custo só é zero se os dois forem gratuitos", () => {
    const cost = (model: string, switchedFrom: string) => requestStats([fact({ model, switchedFrom })]).costUsd;
    assert.equal(cost("p/b:free", "p/a"), null);
    assert.equal(cost("p/b", "p/a:free"), null);
    assert.equal(cost("p/b:free", "openrouter/free"), 0);
  });

  it("sem resultado da estratégia: modelo e rota null, tokens e custo desconhecidos", () => {
    const stats = requestStats([fact({ route: null, model: null, promptTokens: null, outcome: "failed" })]);
    assert.deepEqual([stats.promptTokens, stats.costUsd, stats.unknown], [null, null, { promptTokens: 1, costUsd: 1 }]);
    assert.deepEqual([stats.byRoute[0]!.route, stats.byModel[0]!.model], [null, null]);
  });

  it("por canal (021): sempre chat e a2a, nesta ordem, mesmo com total 0", () => {
    const onlyChat = requestStats([fact(), fact()]);
    assert.deepEqual(onlyChat.byChannel.map((g) => [g.channel, g.total]), [["chat", 2], ["a2a", 0]]);
    const mixed = requestStats([
      fact({ client: "deploy", outcome: "failed" }),
      fact({ client: "orquestrador" }),
      fact({ client: "deploy" }),
      fact(),
    ]);
    assert.deepEqual(mixed.byChannel.map((g) => [g.channel, g.total, g.errors]), [["chat", 1, 0], ["a2a", 3, 1]]);
    const onlyA2a = requestStats([fact({ client: "deploy" })]);
    assert.deepEqual(onlyA2a.byChannel.map((g) => [g.channel, g.total]), [["chat", 0], ["a2a", 1]]);
  });

  it("por cliente (021): só os da janela, do maior total para o menor e, no empate, pelo nome", () => {
    const stats = requestStats([
      fact({ client: "zeta" }),
      fact({ client: "alfa" }),
      fact({ client: "deploy", promptTokens: 5 }),
      fact({ client: "deploy", outcome: "failed" }),
      fact(),
    ]);
    assert.deepEqual(stats.byClient.map((g) => [g.client, g.total, g.errors, g.promptTokens]), [
      ["deploy", 2, 1, 15],
      ["alfa", 1, 0, 10],
      ["zeta", 1, 0, 10],
    ]);
    assert.deepEqual(requestStats([fact()]).byClient, []);
  });
});
