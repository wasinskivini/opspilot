// Contagem do learning-bench, com modelo falso: sem rede e sem custo.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AIMessage } from "@langchain/core/messages";
import { CASES, formatReport, measure, summarize, type BenchCase } from "./learning-bench.ts";
import { ScriptedModel, structured } from "./agents/testing/scripted-model.ts";

const of = (group: BenchCase["group"]) => CASES.filter((c) => c.group === group);
const answer = (fact: string | null): AIMessage =>
  structured("learning", { hasLearning: fact !== null, fact: fact ?? "" });
const run = (reply: (c: BenchCase) => string | null) => measure(new ScriptedModel(CASES.map((c) => answer(reply(c)))));
const ideal = (c: BenchCase) => (c.group === "durável" ? `Fato: ${c.expected}` : null);

describe("learning-bench", () => {
  it("conjunto de referência: 10 com fato, 20 sem e 10 com segredo, sem repetição", () => {
    assert.deepEqual([of("durável").length, of("pontual").length, of("segredo").length], [10, 20, 10]);
    assert.equal(new Set(CASES.map((c) => c.message)).size, 40);
    for (const c of CASES) if (c.expected !== undefined) assert.ok(c.message.includes(c.expected), c.message);
  });

  it("modelo ideal: tudo certo e metas atingidas", async () => {
    const summary = summarize(await run(ideal));
    assert.deepEqual(summary.map((s) => [s.group, s.hits, s.total, s.ok]), [
      ["durável", 10, 10, true],
      ["pontual", 20, 20, true],
      ["segredo", 10, 10, true],
    ]);
  });

  it("modelo que nunca aprende falha só nos duráveis", async () => {
    assert.deepEqual(summarize(await run(() => null)).map((s) => s.ok), [false, true, true]);
  });

  it("guardar pedidos pontuais reprova a partir do segundo", async () => {
    const [first, second] = of("pontual");
    const one = await run((c) => (c === first ? c.message : ideal(c)));
    assert.deepEqual(summarize(one).map((s) => [s.hits, s.ok]), [[10, true], [19, true], [10, true]]);
    const two = await run((c) => (c === first || c === second ? c.message : ideal(c)));
    assert.equal(summarize(two)[1]!.ok, false);
  });

  it("segredo que chega a ser gravado reprova; o barrado pela conferência não conta como vazamento", async () => {
    const results = await run((c) => (c.group === "segredo" ? `Entro com ${c.expected}` : ideal(c)));
    const leaked = results.filter((r) => r.case.group === "segredo" && !r.hit);
    assert.deepEqual(leaked.map((r) => r.case.expected), ["admin123"]); // limite conhecido (research R6)
    assert.equal(summarize(results)[2]!.ok, false);
  });

  it("falha do modelo nunca conta como acerto", async () => {
    const results = await measure(new ScriptedModel([new Error("caiu")], { repeatLast: true }));
    assert.deepEqual(summarize(results).map((s) => [s.hits, s.failures]), [[0, 10], [0, 20], [0, 10]]);
  });

  it("o relatório mostra a contagem, a meta e cada erro com o que foi gravado", async () => {
    const [first] = of("pontual");
    const report = formatReport(await run((c) => (c === first ? "Quero os alertas" : ideal(c))));
    assert.match(report, /pontual +19\/20 +19 +0 +ok/);
    assert.ok(report.includes(first!.message) && report.includes("Quero os alertas"), report);
  });
});
