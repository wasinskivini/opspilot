import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { admit, EMPTY_ADMISSION, release, WINDOW_MS, type Admission } from "./admission.ts";

const T0 = Date.parse("2026-12-18T12:00:00.000Z");

/** Admite e libera `n` tarefas do cliente, uma a cada minuto a partir de `start`. */
function fill(state: Admission, client: string, n: number, start: number, limit: number): Admission {
  for (let i = 0; i < n; i += 1) {
    const result = admit(state, client, start + i * 60_000, limit);
    assert.equal(result.ok, true);
    if (result.ok) state = release(result.state, client);
  }
  return state;
}

describe("admissão do A2A (data-model, Admissão)", () => {
  test("uma tarefa por vez: a segunda do mesmo cliente é busy, e o release libera", () => {
    const first = admit(EMPTY_ADMISSION, "deploy", T0, 30);
    assert.equal(first.ok, true);
    if (!first.ok) return;
    assert.deepEqual(admit(first.state, "deploy", T0 + 1, 30), { ok: false, reason: "busy" });
    const freed = release(first.state, "deploy");
    assert.equal(admit(freed, "deploy", T0 + 2, 30).ok, true);
  });

  test("é puro: admitir não muda o estado recebido", () => {
    const result = admit(EMPTY_ADMISSION, "deploy", T0, 30);
    assert.equal(EMPTY_ADMISSION.inFlight.size, 0);
    assert.equal(EMPTY_ADMISSION.recent.size, 0);
    assert.ok(result.ok);
    assert.equal(result.state.inFlight.has("deploy"), true);
    assert.deepEqual(result.state.recent.get("deploy"), [T0]);
  });

  test("o limite na janela de 60 min, com retryAfterSeconds pela admissão mais antiga", () => {
    const state = fill(EMPTY_ADMISSION, "deploy", 3, T0, 3);
    // A mais antiga foi em T0; 10 min depois da terceira (T0 + 2 min), faltam 60 - 12 = 48 min.
    const now = T0 + 12 * 60_000;
    assert.deepEqual(admit(state, "deploy", now, 3), {
      ok: false,
      reason: "rate_limited",
      retryAfterSeconds: 48 * 60,
    });
  });

  test("retryAfterSeconds arredonda para cima e nunca é 0", () => {
    const state = fill(EMPTY_ADMISSION, "deploy", 1, T0, 1);
    const result = admit(state, "deploy", T0 + WINDOW_MS - 1, 1);
    assert.deepEqual(result, { ok: false, reason: "rate_limited", retryAfterSeconds: 1 });
  });

  test("a janela se libera com o tempo e descarta as admissões antigas", () => {
    const state = fill(EMPTY_ADMISSION, "deploy", 3, T0, 3);
    const later = admit(state, "deploy", T0 + WINDOW_MS, 3);
    assert.ok(later.ok);
    // A de T0 saiu da janela; ficam as de T0+1min, T0+2min e a nova.
    assert.deepEqual(later.state.recent.get("deploy"), [T0 + 60_000, T0 + 120_000, T0 + WINDOW_MS]);
  });

  test("ocupado vem antes do limite", () => {
    const first = admit(EMPTY_ADMISSION, "deploy", T0, 1);
    assert.ok(first.ok);
    assert.deepEqual(admit(first.state, "deploy", T0 + 1, 1), { ok: false, reason: "busy" });
  });

  test("clientes são independentes: a tarefa e o limite de um não afetam o outro", () => {
    let state = fill(EMPTY_ADMISSION, "deploy", 2, T0, 2);
    assert.equal(admit(state, "deploy", T0 + 5 * 60_000, 2).ok, false);
    const other = admit(state, "orquestrador", T0 + 5 * 60_000, 2);
    assert.ok(other.ok);
    state = other.state;
    assert.equal(admit(state, "deploy", T0 + 6 * 60_000, 2).ok, false);
    assert.deepEqual(admit(state, "orquestrador", T0 + 6 * 60_000, 2), { ok: false, reason: "busy" });
  });

  test("o limite é o recebido (A2aConfig.tasksPerHour)", () => {
    const state = fill(EMPTY_ADMISSION, "deploy", 5, T0, 30);
    assert.equal(admit(state, "deploy", T0 + 10 * 60_000, 30).ok, true);
    assert.equal(admit(state, "deploy", T0 + 10 * 60_000, 5).ok, false);
  });

  test("release de um cliente sem tarefa não muda nada", () => {
    assert.deepEqual(release(EMPTY_ADMISSION, "deploy").inFlight.size, 0);
  });
});
