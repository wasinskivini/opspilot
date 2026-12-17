// Corte de texto num teto de tokens estimados: specs/012-context-budget/contracts/context-builder.md ("Apoio").
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clipStart, clipText } from "./clip.ts";
import { estimateTokens } from "./tokens.ts";

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe("clipText", () => {
  const exact = `${"a".repeat(799)}.`;
  const cases: Array<[name: string, text: string, expected: string | RegExp, max?: number]> = [
    ["curto: sem mudança", "- INC-001 aberto", "- INC-001 aberto"],
    ["no limite: sem mudança", exact, exact],
    ["frase que termina no limite", `${exact} Outra.`, exact],
    ["versão não é fim de frase", `Deploy v1.2.3 feito. ${"b ".repeat(500)}`, "Deploy v1.2.3 feito."],
    ["tópicos: corta entre linhas", "- Decisão A\n- Fato B\n".repeat(60), /- (Decisão A|Fato B)$/],
    ["sem frase inteira: corta na palavra", "palavra ".repeat(200), /^(palavra )+palavra…$/],
    ["sem espaço", "x".repeat(2000), /^x+…$/],
    ["teto 20: só as frases que cabem", "Rollback decidido pela Marina. INC-001 aberto. Falta avisar o time de pagamentos.", "Rollback decidido pela Marina. INC-001 aberto.", 20],
    ["teto 1", "palavra longa", "pal…", 1],
    ["teto 0: nada", "- INC-001 aberto", "", 0],
    ["vazio", "", "", 0],
    ["emoji no ponto do corte não fica pela metade", "😀".repeat(5), "😀…", 1],
  ];
  for (const [name, text, expected, max = 200] of cases) {
    it(name, () => {
      const clipped = clipText(text, max);
      if (typeof expected === "string") assert.equal(clipped, expected);
      else assert.match(clipped, expected);
      assert.ok(estimateTokens(clipped) <= max, `${estimateTokens(clipped)} tokens`);
      assert.doesNotMatch(clipped, LONE_SURROGATE);
    });
  }
});

describe("clipStart", () => {
  it("fica o começo, com a marca, ocupando o teto", () => {
    assert.equal(clipStart("Há 3 alertas. O mais grave é o ALT-001", 5), "Há 3 alertas. O mai…");
    assert.equal(clipStart("cabe", 1), "cabe");
    assert.equal(clipStart("não cabe", 1), "não…");
    assert.equal(clipStart("qualquer", 0), "");
  });

  it("não deixa metade de um emoji", () => {
    for (const max of [1, 2, 3, 4]) {
      for (const text of ["😀".repeat(20), `a${"😀".repeat(20)}`]) {
        const clipped = clipStart(text, max);
        assert.doesNotMatch(clipped, LONE_SURROGATE);
        assert.ok(clipped.endsWith("…") && estimateTokens(clipped) <= max);
      }
    }
  });
});
