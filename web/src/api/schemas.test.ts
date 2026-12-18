import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApiError, ChatReply, TraceItem } from "./schemas.ts";

const reply = (over: Record<string, unknown> = {}) => ({
  requestId: "r-1",
  conversationId: "c-1",
  answer: "Há 3 alertas.",
  stoppedBy: "answer",
  trace: [],
  ...over,
});

describe("ChatReply", () => {
  it("aceita campos a mais, que são ignorados", () => {
    assert.deepEqual(ChatReply.parse(reply({ metrics: { llmCalls: 2 }, novidade: 1 })), reply());
  });

  it("sem answer, ou sem conversationId, não é uma resposta do OpsPilot", () => {
    assert.equal(ChatReply.safeParse(reply({ answer: undefined })).success, false);
    assert.equal(ChatReply.safeParse(reply({ conversationId: undefined })).success, false);
  });

  it("um evento desconhecido, ou fora do formato, não derruba os demais nem muda a ordem", () => {
    const { trace } = ChatReply.parse(
      reply({
        trace: [
          { type: "thought", node: "react", text: "Vou listar." },
          { type: "votação", node: "react", para: "banco" },
          { type: "action", node: "react", tool: 42 },
          "texto solto",
          { type: "answer", node: "resposta", text: "Há 3 alertas." },
        ],
      }),
    );
    assert.deepEqual(trace.map((e) => e.type), ["thought", "unknown", "unknown", "unknown", "answer"]);
    assert.deepEqual(trace[1], {
      type: "unknown",
      name: "votação",
      node: "react",
      raw: { type: "votação", node: "react", para: "banco" },
    });
    assert.deepEqual(trace[2], { type: "unknown", name: "action", node: "react", raw: { type: "action", node: "react", tool: 42 } });
    assert.deepEqual(trace[3], { type: "unknown", name: "evento sem tipo", node: null, raw: "texto solto" });
  });
});

describe("TraceItem", () => {
  it("uma observação com erro, e uma sem resultado, são válidas", () => {
    assert.equal(TraceItem.parse({ type: "observation", node: "react", tool: "x", error: "caiu" }).type, "observation");
    assert.equal(TraceItem.parse({ type: "observation", node: "react", tool: "x" }).type, "observation");
  });
});

describe("ApiError", () => {
  it("aceita um código que a tela não conhece", () => {
    assert.equal(ApiError.parse({ error: { code: "NOVO", message: "Algo novo." } }).error.code, "NOVO");
  });

  it("um detalhe fora do formato é ignorado, e o erro continua legível", () => {
    const { error } = ApiError.parse({ requestId: "r", error: { code: "INVALID_BODY", message: "m", issues: "quebrado" } });
    assert.deepEqual([error.code, error.issues], ["INVALID_BODY", undefined]);
  });
});
