import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OPS_RULES } from "./prompts.ts";

describe("OPS_RULES", () => {
  it("manda apresentar alertas por urgência: firing, depois severidade, depois o mais recente", () => {
    const rule = OPS_RULES.split("\n").find((line) => line.includes("urgência"));
    assert.ok(rule, "falta a regra de ordem por urgência");
    const order = ["firing", "resolved", "critical", "high", "medium", "low", "firedAt"].map((term) => rule.indexOf(term));
    assert.ok(order.every((at) => at >= 0), `a regra precisa citar todos os termos: ${rule}`);
    assert.deepEqual([...order].sort((a, b) => a - b), order, "os termos aparecem na ordem de prioridade");
  });

  it("a ordem não pode custar itens da lista", () => {
    assert.match(OPS_RULES, /sem omitir nenhum/);
  });
});
