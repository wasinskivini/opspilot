import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { errorMessage, failureMessage, INTERRUPTED, RunOptions, RunResult } from "./strategy.ts";

const base = {
  answer: "ok",
  trace: [{ type: "answer", text: "ok" }],
  metrics: { llmCalls: 1, latencyMs: 5 },
  stoppedBy: "answer",
} as const;

describe("RunResult.reflection", () => {
  it("é opcional: resultados da 001 continuam válidos", () => {
    assert.equal(RunResult.parse(base).reflection, undefined);
  });

  it("aceita approved true/false/null e regenerations inteiro ≥ 0", () => {
    for (const reflection of [
      { approved: null, regenerations: 0 },
      { approved: true, regenerations: 2 },
      { approved: false, regenerations: 1 },
    ]) {
      assert.deepEqual(RunResult.parse({ ...base, reflection }).reflection, reflection);
    }
  });

  it("recusa regenerations negativo ou fracionário", () => {
    for (const regenerations of [-1, 1.5]) {
      assert.throws(() => RunResult.parse({ ...base, reflection: { approved: true, regenerations } }));
    }
  });
});

describe("RunOptions.signal (feature 003)", () => {
  it("aceita um AbortSignal", () => {
    const { signal } = new AbortController();
    assert.equal(RunOptions.parse({ signal }).signal, signal);
  });

  it("recusa o que não é AbortSignal", () => {
    assert.throws(() => RunOptions.parse({ signal: "x" }));
    assert.throws(() => RunOptions.parse({ signal: {} }));
  });

  it("sem opções, maxIterations continua 10 e não há sinal", () => {
    assert.deepEqual(RunOptions.parse({}), { maxIterations: 10 });
  });
});

describe("failureMessage", () => {
  it("com o sinal abortado, a falha é a interrupção", () => {
    const controller = new AbortController();
    controller.abort();
    assert.equal(INTERRUPTED, "execução interrompida");
    assert.equal(failureMessage(new Error("This operation was aborted"), controller.signal), INTERRUPTED);
  });

  it("sem sinal, ou com sinal ativo, é a mensagem do erro", () => {
    const error = new Error("provedor fora do ar");
    assert.equal(failureMessage(error, undefined), errorMessage(error));
    assert.equal(failureMessage(error, new AbortController().signal), "provedor fora do ar");
  });
});
