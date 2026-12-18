import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DETAIL_MAX, partialFromBoard, renderBoard, type BoardView } from "./board.ts";

const EMPTY: BoardView = { facts: [], plan: null, results: [], handoffs: [] };
const INCIDENT = JSON.stringify({ incident: { id: "INC-004", service: "checkout-api" } });

const FULL: BoardView = {
  facts: ["ALT-001 firing no checkout-api (critical)."],
  plan: {
    actions: [{ action: "open_incident", target: "checkout-api", reason: "ALT-001 firing" }],
    rationale: "um alerta crítico sem incidente",
  },
  results: [
    { action: "open_incident", target: "checkout-api", outcome: "done", detail: INCIDENT },
    { action: "open_incident", target: "payments", outcome: "refused", detail: "a ação open_incident payments não está no plano" },
  ],
  handoffs: [
    { turn: 1, to: "analista", brief: "levante os alertas" },
    { turn: 2, to: "planejador", brief: "planeje" },
  ],
};

describe("renderBoard (data-model.md Board)", () => {
  it("quadro vazio: as quatro seções com (nenhum)", () => {
    assert.equal(
      renderBoard(EMPTY),
      ["Fatos:", "(nenhum)", "", "Plano:", "(nenhum)", "", "Resultados das ações:", "(nenhum)", "", "Passagens:", "(nenhum)"].join("\n"),
    );
  });

  it("quadro cheio: fatos, plano numerado com o motivo, resultados e passagens", () => {
    const text = renderBoard(FULL);
    assert.match(text, /Fatos:\n- ALT-001 firing no checkout-api \(critical\)\./);
    assert.match(text, /Plano:\n1\. open_incident checkout-api: ALT-001 firing\nJustificativa: um alerta crítico sem incidente/);
    assert.match(text, /Resultados das ações:\n- open_incident checkout-api → done: \{"incident"/);
    assert.match(text, /- open_incident payments → refused: a ação open_incident payments não está no plano/);
    assert.match(text, /Passagens:\n1\. analista: levante os alertas\n2\. planejador: planeje/);
  });

  it("plano vazio aparece como plano sem ações, não como ausência de plano", () => {
    assert.match(renderBoard({ ...EMPTY, plan: { actions: [], rationale: "nada a fazer" } }), /Plano:\n\(sem ações\)\nJustificativa: nada a fazer/);
  });

  it("recusa sem ação (executor sem plano)", () => {
    const text = renderBoard({ ...EMPTY, results: [{ action: null, target: null, outcome: "refused", detail: "não há plano no quadro" }] });
    assert.match(text, /- executor → refused: não há plano no quadro/);
  });

  it(`corta fatos e resultados em ${DETAIL_MAX} caracteres`, () => {
    const long = "x".repeat(DETAIL_MAX + 10);
    const text = renderBoard({
      ...EMPTY,
      facts: [long],
      results: [{ action: "resolve_incident", target: "INC-001", outcome: "done", detail: long }],
    });
    assert.ok(text.includes(`- ${"x".repeat(DETAIL_MAX)}…`));
    assert.ok(text.includes(`done: ${"x".repeat(DETAIL_MAX)}…`));
    assert.ok(!text.includes("x".repeat(DETAIL_MAX + 1)));
  });

  it("passagem com falha", () => {
    assert.match(
      renderBoard({ ...EMPTY, handoffs: [{ turn: 1, to: "fim", brief: "", failure: "OutputParserException" }] }),
      /1\. fim \(falha do supervisor: OutputParserException\)/,
    );
  });
});

describe("partialFromBoard (data-model.md \"RunResult da equipe\")", () => {
  const header = "Resposta parcial: limite de 8 passagens atingido.";

  it("com ações: as feitas com o id e as recusadas", () => {
    assert.equal(
      partialFromBoard(header, FULL),
      `${header} Ações: open_incident checkout-api: feita (INC-004); open_incident payments: recusada (a ação open_incident payments não está no plano).`,
    );
  });

  it("ação que falhou: o código do erro", () => {
    const failed = { action: "resolve_incident", target: "INC-001", outcome: "failed", detail: '{"error":{"code":"INCIDENT_NOT_FOUND","message":"x"}}' } as const;
    assert.equal(
      partialFromBoard("Resposta parcial: a equipe falhou (Error).", { ...EMPTY, results: [failed] }),
      "Resposta parcial: a equipe falhou (Error). Ações: resolve_incident INC-001: falhou (INCIDENT_NOT_FOUND).",
    );
  });

  it("sem ações: os fatos", () => {
    assert.equal(partialFromBoard(header, { ...EMPTY, facts: ["a", "b"] }), `${header} Fatos levantados: a b`);
  });

  it("sem nada: nenhuma ferramenta executada", () => {
    assert.equal(partialFromBoard(header, EMPTY), `${header} Nenhuma ferramenta foi executada.`);
  });
});
