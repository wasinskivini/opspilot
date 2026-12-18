import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OPS_RULES } from "../agents/prompts.ts";
import { ROLES } from "./roles.ts";
import { BRIEF_MAX, SupervisorDecision, supervisorPrompt } from "./supervisor.ts";

describe("SupervisorDecision (data-model.md SupervisorDecision)", () => {
  it("aceita os quatro destinos e apara o brief", () => {
    for (const next of ["analista", "planejador", "executor", "fim"]) {
      assert.deepEqual(SupervisorDecision.parse({ next, brief: "  levante os alertas  " }), { next, brief: "levante os alertas" });
    }
  });

  it("recusa outro destino e brief vazio ou só com espaços", () => {
    assert.ok(!SupervisorDecision.safeParse({ next: "redator", brief: "x" }).success);
    assert.ok(!SupervisorDecision.safeParse({ next: "analista", brief: "" }).success);
    assert.ok(!SupervisorDecision.safeParse({ next: "analista", brief: "   " }).success);
    assert.ok(!SupervisorDecision.safeParse({ next: "analista" }).success);
  });

  it(`corta o brief acima de ${BRIEF_MAX} caracteres, com …`, () => {
    const { brief } = SupervisorDecision.parse({ next: "fim", brief: "a".repeat(BRIEF_MAX + 50) });
    assert.equal(brief.length, BRIEF_MAX);
    assert.ok(brief.endsWith("…"));
    assert.equal(SupervisorDecision.parse({ next: "fim", brief: "a".repeat(BRIEF_MAX) }).brief.length, BRIEF_MAX);
  });
});

describe("supervisorPrompt", () => {
  const prompt = supervisorPrompt(ROLES, 8);

  it("cita os três papéis com o que cada um faz, e o encerramento", () => {
    for (const [name, { does }] of Object.entries(ROLES)) assert.ok(prompt.includes(`- ${name}: ${does}`), name);
    assert.match(prompt, /- fim: /);
  });

  it("traz a ordem fatos → plano → execução, a regra do executor sem plano e o teto", () => {
    assert.match(prompt, /fatos antes do plano, plano antes da execução/i);
    assert.match(prompt, /nunca chame o executor sem um plano com ações no quadro/i);
    assert.match(prompt, /no máximo 8 passagens/);
  });

  it("inclui as regras de operação", () => {
    assert.ok(prompt.includes(OPS_RULES));
  });
});
