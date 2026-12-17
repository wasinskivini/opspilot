// Contagem de tokens (feature 010): specs/010-context-metrics/contracts/context.md.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AIMessage } from "@langchain/core/messages";
import type { LLMResult } from "@langchain/core/outputs";
import { CONTEXT_SOURCES, ContextBreakdown, estimateTokens, readMessageTokens, readPromptTokens } from "./tokens.ts";

/** O que o LangChain entrega no fim de uma chamada, com o `usage_metadata` dado. */
const output = (usage?: unknown): LLMResult => {
  const message = new AIMessage("oi");
  if (usage !== undefined) message.usage_metadata = usage as NonNullable<AIMessage["usage_metadata"]>;
  return { generations: [[{ text: "oi", message } as LLMResult["generations"][number][number]]] };
};

describe("readPromptTokens", () => {
  it("lê os tokens de entrada informados pelo provedor", () => {
    assert.equal(readPromptTokens(output({ input_tokens: 1200, output_tokens: 5, total_tokens: 1205 })), 1200);
  });

  it("uso ausente ou sem sentido: null, sem lançar", () => {
    assert.equal(readPromptTokens(output()), null);
    for (const input_tokens of [undefined, null, 0, -1, 1.5, "1200", Number.NaN]) {
      assert.equal(readPromptTokens(output({ input_tokens })), null, String(input_tokens));
    }
  });

  it("saída sem mensagem: null, sem lançar", () => {
    for (const generations of [[], [[]], [[{ text: "oi" }]]]) {
      assert.equal(readPromptTokens({ generations }), null);
    }
  });
});

describe("readMessageTokens", () => {
  const message = (input_tokens: unknown) => ({ usage_metadata: { input_tokens } });

  it("lê o uso de uma mensagem do modelo", () => {
    const answered = new AIMessage("oi");
    assert.equal(readMessageTokens(answered), null);
    answered.usage_metadata = { input_tokens: 812, output_tokens: 1, total_tokens: 813 };
    assert.equal(readMessageTokens(answered), 812);
  });

  it("uso sem sentido, ou valor que não é mensagem: null, sem lançar", () => {
    for (const value of [undefined, null, 0, -1, 1.5, "812"]) assert.equal(readMessageTokens(message(value)), null);
    for (const value of [undefined, null, "oi", 812, {}]) assert.equal(readMessageTokens(value), null);
  });
});

describe("estimateTokens", () => {
  it("1 token a cada 4 caracteres, arredondado para cima", () => {
    for (const [text, tokens] of [["", 0], ["a", 1], ["abcd", 1], ["abcde", 2], ["x".repeat(4000), 1000]] as const) {
      assert.equal(estimateTokens(text), tokens);
    }
  });

  it("acentos contam como um caractere; um emoji, como dois", () => {
    assert.equal(estimateTokens("ação"), 1);
    assert.equal(estimateTokens("😀😀"), 1);
    assert.equal(estimateTokens("😀😀😀"), 2);
  });
});

describe("ContextBreakdown", () => {
  const zeros = Object.fromEntries(CONTEXT_SOURCES.map((source) => [source, 0]));

  it("tem exatamente as seis fontes, em inteiros não negativos", () => {
    assert.deepEqual([...CONTEXT_SOURCES], ["instructions", "tools", "history", "memories", "message", "execution"]);
    assert.deepEqual(ContextBreakdown.parse(zeros), zeros);
    for (const source of CONTEXT_SOURCES) {
      for (const value of [undefined, -1, 1.5, null]) {
        assert.ok(!ContextBreakdown.safeParse({ ...zeros, [source]: value }).success, `${source}: ${value}`);
      }
    }
    assert.ok(!ContextBreakdown.safeParse({ ...zeros, total: 0 }).success);
  });
});
