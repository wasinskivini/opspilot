import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { ExecutionTimeoutError } from "../domain/errors.ts";
import { CHAT_TIMEOUT_MS, runWithDeadline } from "./deadline.ts";

/** Execução que só termina quando o sinal é abortado (ou nunca). */
const forever = (): Promise<never> => new Promise(() => undefined);

describe("runWithDeadline", () => {
  it("o prazo padrão do chat é 180 s", () => {
    assert.equal(CHAT_TIMEOUT_MS, 180_000);
  });

  it("execução que termina antes do prazo resolve com o valor e nunca aborta o sinal", async () => {
    let seen: AbortSignal | undefined;
    const value = await runWithDeadline(
      async (signal) => {
        seen = signal;
        return 42;
      },
      { timeoutMs: 30 },
    );
    assert.equal(value, 42);
    await sleep(60); // passado o prazo: se o timer não fosse limpo, o sinal seria abortado
    assert.equal(seen!.aborted, false);
  });

  it("execução mais lenta que o prazo rejeita com ExecutionTimeoutError e aborta o sinal", async () => {
    let seen: AbortSignal | undefined;
    await assert.rejects(
      runWithDeadline(
        (signal) => {
          seen = signal;
          return forever();
        },
        { timeoutMs: 20 },
      ),
      (e) => e instanceof ExecutionTimeoutError && e.timeoutMs === 20,
    );
    assert.equal(seen!.aborted, true);
    assert.ok(seen!.reason instanceof ExecutionTimeoutError);
  });

  it("sinal externo abortado antes do prazo aborta a execução e rejeita com o motivo dele", async () => {
    const external = new AbortController();
    const reason = new Error("cliente desconectou");
    let seen: AbortSignal | undefined;
    const pending = runWithDeadline(
      (signal) => {
        seen = signal;
        return forever();
      },
      { timeoutMs: 10_000, signal: external.signal },
    );
    external.abort(reason);
    await assert.rejects(pending, (e) => e === reason);
    assert.equal(seen!.aborted, true);
    // O timer de 10 s foi limpo: o processo de teste não fica preso esperando por ele.
  });

  it("sinal externo já abortado: rejeita sem executar", async () => {
    const external = new AbortController();
    external.abort(new Error("já foi"));
    let ran = false;
    await assert.rejects(
      runWithDeadline(
        async () => {
          ran = true;
        },
        { timeoutMs: 1000, signal: external.signal },
      ),
      /já foi/,
    );
    assert.equal(ran, false);
  });

  it("execução que falha propaga o próprio erro", async () => {
    await assert.rejects(
      runWithDeadline(async () => Promise.reject(new Error("falhou")), { timeoutMs: 1000 }),
      /falhou/,
    );
  });
});
