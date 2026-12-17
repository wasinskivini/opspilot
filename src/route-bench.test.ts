// Route-bench (feature 013): specs/013-unified-graph/contracts/route-bench.md. Modelo falso, sem pausas.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BaseMessage } from "@langchain/core/messages";
import { ScriptedModel, structured } from "./agents/testing/scripted-model.ts";
import { buildContext, DEFAULT_CONTEXT_BUDGET } from "./context/context-builder.ts";
import { ROUTES } from "./graph/routes.ts";
import { formatReport, measure, MESSAGES, score } from "./route-bench.ts";

/** A mensagem atual, tirada do texto montado que o roteador recebe. */
const messageOf = (messages: BaseMessage[]) => {
  const text = String(messages.at(-1)!.content);
  return MESSAGES.find(({ message }) => text === buildContext({ summary: null, messages: [], facts: [], message }, DEFAULT_CONTEXT_BUDGET).text);
};

/** Um roteador falso que escolhe com `pick`, ou falha se `pick` devolver um erro. */
const model = (pick: (expected: string, i: number) => string | Error) => {
  let i = 0;
  return new ScriptedModel(
    [
      (messages) => {
        const item = messageOf(messages);
        assert.ok(item, "o roteador recebeu um texto que não é o de nenhuma mensagem de referência");
        const chosen = pick(item.expected, i++);
        return chosen instanceof Error ? chosen : structured("route", { route: chosen, reason: `parece ${chosen}` });
      },
    ],
    { repeatLast: true },
  );
};
const silent = { log: () => {} };

describe("route-bench: mensagens de referência", () => {
  it("10 mensagens: 4 react, 3 plan-and-execute e 3 reflection, todas diferentes", () => {
    assert.equal(MESSAGES.length, 10);
    const count = (route: string) => MESSAGES.filter((m) => m.expected === route).length;
    assert.deepEqual([count("react"), count("plan-and-execute"), count("reflection")], [4, 3, 3]);
    assert.ok(MESSAGES.every((m) => Object.hasOwn(ROUTES, m.expected)));
    assert.equal(new Set(MESSAGES.map((m) => m.message)).size, 10);
  });
});

describe("route-bench: medição", () => {
  it("todas certas: 10/10, uma chamada por mensagem, com o texto montado pelo buildContext", async () => {
    const perfect = model((expected) => expected);
    const results = await measure(perfect, silent);
    assert.equal(perfect.callCount, 10);
    assert.deepEqual(perfect.received.map((m) => messageOf(m)?.message), MESSAGES.map((m) => m.message));
    assert.deepEqual(score(results), { hits: 10, total: 10, goal: 8, failures: 0, ok: true });
    assert.deepEqual(results.map((r) => r.decision.route), MESSAGES.map((m) => m.expected));
  });

  it("abaixo da meta: sempre react acerta só as 4 do react", async () => {
    const results = await measure(model(() => "react"), silent);
    assert.deepEqual(score(results), { hits: 4, total: 10, goal: 8, failures: 0, ok: false });
  });

  it("falha do roteador: conta à parte e não vale como acerto, mesmo caindo no react esperado", async () => {
    const lines: string[] = [];
    // falha nas duas primeiras (react esperado): a rota padrão é react, mas não é acerto
    const results = await measure(model((expected, i) => (i < 2 ? new Error("fora do ar") : expected)), { log: (l) => lines.push(l) });
    assert.deepEqual(score(results), { hits: 8, total: 10, goal: 8, failures: 2, ok: true });
    assert.deepEqual(results.slice(0, 2).map((r) => [r.decision.route, r.decision.source, r.hit]), [
      ["react", "fallback", false],
      ["react", "fallback", false],
    ]);
    assert.deepEqual(lines, ["[ops-pilot] roteador: falhou (Error)", "[ops-pilot] roteador: falhou (Error)"]);
  });

  it("o relatório traz cada mensagem e o quadro final do contrato", async () => {
    const results = await measure(model((expected, i) => (i === 0 ? new Error("x") : expected)), silent);
    const report = formatReport(results);
    assert.ok(report.includes("medida               resultado  meta  falhas  situação"));
    assert.ok(report.includes("rotas corretas       9/10       8     1       ok"));
    for (const { message } of MESSAGES) assert.ok(report.includes(message), message);
    assert.match(report, /FALHOU \(Error\)/);
    assert.match(report, /parece plan-and-execute/);
  });
});
