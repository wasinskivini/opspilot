// Resiliência do modelo (014, contracts/model-resilience.md): classificação, sessão por pedido e o `fetch` que repete e troca
// de modelo. Sem rede: `fetch`, espera e log falsos.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, it } from "node:test";
import {
  ATTEMPT_TIMEOUT_MS,
  classifyAttempt,
  createModelSessions,
  MODEL_ATTEMPTS,
  resilientFetch,
  RETRY_WAIT_MS,
  STANDALONE_STAGE,
  type ModelSession,
} from "./model-resilience.ts";
import { textMessage } from "./testing/fake-openai.ts";
import { fakeProvider, type ProviderAnswer } from "./testing/fake-provider.ts";
import { textLog } from "../obs/logger.ts";

const PRIMARY = "p/principal";
const RESERVE = "p/reserva";

describe("classifyAttempt", () => {
  it("2xx serve; 408, 429 e 5xx repetem; os demais status trocam de modelo", () => {
    for (const status of [200, 201]) assert.deepEqual(classifyAttempt({ status }), { outcome: "ok" });
    for (const status of [408, 429, 500, 502, 503, 504]) {
      assert.deepEqual(classifyAttempt({ status }), { outcome: "retry", failure: `HTTP ${status}` });
    }
    for (const status of [304, 400, 401, 402, 403, 404, 422]) {
      assert.deepEqual(classifyAttempt({ status }), { outcome: "switch", failure: `HTTP ${status}` });
    }
  });

  it("erro de rede repete, só com o tipo; prazo troca de modelo", () => {
    assert.deepEqual(classifyAttempt({ error: new TypeError("fetch failed para senha=hunter2") }), { outcome: "retry", failure: "TypeError" });
    assert.deepEqual(classifyAttempt({ timedOut: true }), { outcome: "switch", failure: "TIMEOUT" });
  });

  it("constantes do contrato", () => {
    assert.deepEqual([MODEL_ATTEMPTS, RETRY_WAIT_MS, ATTEMPT_TIMEOUT_MS], [2, 500, 60_000]);
  });
});

describe("createModelSessions", () => {
  it("a sessão de um pedido começa no principal, no contexto, sem troca nem resposta", async () => {
    await createModelSessions({ primary: PRIMARY, reserve: RESERVE }).run(async (session) => {
      assert.deepEqual(
        { ...session },
        { primary: PRIMARY, reserve: RESERVE, stage: "contexto", active: "primary", switched: null, lastModel: null, tried: [] },
      );
    });
  });

  it("current devolve a sessão do pedido, inclusive depois de esperas", async () => {
    const sessions = createModelSessions({ primary: PRIMARY });
    await sessions.run(async (session) => {
      await sleep(1);
      assert.equal(sessions.current(), session);
      await Promise.all([1, 2].map(async () => assert.equal(sessions.current(), session)));
    });
  });

  it("pedidos simultâneos não se misturam", async () => {
    const sessions = createModelSessions({ primary: PRIMARY, reserve: RESERVE });
    const seen = await Promise.all(
      ["a", "b"].map((stage, i) =>
        sessions.run(async (session) => {
          session.stage = stage;
          await sleep(5 - i * 4);
          return [sessions.current() === session, sessions.current().stage];
        }),
      ),
    );
    assert.deepEqual(seen, [[true, "a"], [true, "b"]]);
  });

  it("fora de um pedido, cada chamada tem uma sessão nova, com etapa própria", async () => {
    const sessions = createModelSessions({ primary: PRIMARY });
    await sessions.run(async () => {});
    const first = sessions.current();
    assert.notEqual(first, sessions.current());
    assert.equal(first.stage, STANDALONE_STAGE);
    assert.equal(STANDALONE_STAGE, "chamada avulsa");
  });

  it("run devolve o resultado e repassa o erro", async () => {
    const sessions = createModelSessions({ primary: PRIMARY });
    assert.equal(await sessions.run(async () => 7), 7);
    const error = new Error("x");
    await assert.rejects(sessions.run(async () => { throw error; }), (e) => e === error);
  });
});

const OK: ProviderAnswer = { message: textMessage("ok") };
/** O roteiro de cada modelo; o último passo se repete. */
type Script = Record<string, ProviderAnswer[]>;

function setup(script: Script, { reserve = RESERVE as string | null, timeoutMs = 1000 } = {}) {
  const provider = fakeProvider((model, _body, nth) => {
    const steps = script[model] ?? assert.fail(`modelo inesperado: ${model}`);
    return steps[Math.min(nth, steps.length) - 1]!;
  });
  const waits: number[] = [];
  const lines: string[] = [];
  const sessions = createModelSessions({ primary: PRIMARY, ...(reserve === null ? {} : { reserve }) });
  const send = resilientFetch({
    sessions,
    fetch: provider.fetch,
    sleep: async (ms) => void waits.push(ms),
    timeoutMs,
    log: textLog((line) => void lines.push(line)),
  });
  const body = JSON.stringify({ model: PRIMARY, temperature: 0, messages: [{ role: "user", content: "olá" }] });
  const call = (signal?: AbortSignal) => send("http://x/v1/chat/completions", { method: "POST", body, ...(signal ? { signal } : {}) });
  /** Roda as chamadas num pedido só e devolve a sessão no fim. */
  const inRequest = (run: (session: ModelSession) => Promise<void>) =>
    sessions.run(async (session) => {
      await run(session);
      return session;
    });
  return { provider, waits, lines, sessions, call, inRequest, body };
}

describe("resilientFetch: tentativas e troca (US1)", () => {
  it("principal responde: um pedido, com o corpo como veio", async () => {
    const t = setup({ [PRIMARY]: [OK] });
    const session = await t.inRequest(async () => {
      const response = await t.call();
      assert.equal(response.status, 200);
      assert.equal(((await response.json()) as { choices: unknown[] }).choices.length, 1);
    });
    assert.deepEqual(t.provider.bodies, [t.body]);
    assert.deepEqual(t.waits, []);
    assert.deepEqual([session.active, session.switched, session.lastModel, session.tried], ["primary", null, PRIMARY, [PRIMARY]]);
  });

  it("falha passageira: repete uma vez, depois de 500 ms, sem a reserva", async () => {
    for (const failure of [503, 429, 408, new TypeError("fetch failed")]) {
      const t = setup({ [PRIMARY]: [failure, OK] });
      const session = await t.inRequest(async () => assert.equal((await t.call()).status, 200));
      assert.deepEqual(t.provider.models, [PRIMARY, PRIMARY]);
      assert.deepEqual(t.waits, [500]);
      assert.deepEqual([session.active, session.switched], ["primary", null]);
    }
  });

  it("duas falhas passageiras: a reserva, com o mesmo corpo salvo o modelo", async () => {
    const t = setup({ [PRIMARY]: [500, 503], [RESERVE]: [OK] });
    const session = await t.inRequest(async (s) => {
      s.stage = "react";
      assert.equal((await t.call()).status, 200);
    });
    assert.deepEqual(t.provider.models, [PRIMARY, PRIMARY, RESERVE]);
    assert.deepEqual(JSON.parse(t.provider.bodies[2]!), { ...JSON.parse(t.body), model: RESERVE });
    assert.deepEqual(session.switched, { node: "react", from: PRIMARY, to: RESERVE, failure: "HTTP 503", attempts: 2 });
    assert.deepEqual([session.active, session.lastModel, session.tried], ["reserve", RESERVE, [PRIMARY, RESERVE]]);
  });

  it("falha que não passa ou prazo da tentativa: direto para a reserva", async () => {
    for (const [failure, type] of [[404, "HTTP 404"], [401, "HTTP 401"], ["hang", "TIMEOUT"], ["hang-body", "TIMEOUT"]] as const) {
      const t = setup({ [PRIMARY]: [failure], [RESERVE]: [OK] }, { timeoutMs: 20 });
      const session = await t.inRequest(async () => assert.equal((await t.call()).status, 200));
      assert.deepEqual(t.provider.models, [PRIMARY, RESERVE], type);
      assert.deepEqual(t.waits, []);
      assert.deepEqual([session.switched!.failure, session.switched!.attempts], [type, 1]);
    }
  });

  it("depois da troca, o resto do pedido vai direto para a reserva; o pedido seguinte, para o principal", async () => {
    const t = setup({ [PRIMARY]: [503], [RESERVE]: [OK] });
    await t.inRequest(async (s) => {
      await t.call();
      const switched = s.switched;
      await t.call();
      await t.call();
      assert.equal(s.switched, switched);
    });
    assert.deepEqual(t.provider.models, [PRIMARY, PRIMARY, RESERVE, RESERVE, RESERVE]);
    await t.inRequest(async () => void (await t.call()));
    assert.deepEqual(t.provider.models.slice(5), [PRIMARY, PRIMARY, RESERVE]);
  });

  it("a reserva também tem duas tentativas", async () => {
    const t = setup({ [PRIMARY]: [404], [RESERVE]: [503, OK] });
    const session = await t.inRequest(async () => assert.equal((await t.call()).status, 200));
    assert.deepEqual(t.provider.models, [PRIMARY, RESERVE, RESERVE]);
    assert.deepEqual(t.waits, [500]);
    assert.equal(session.active, "reserve");
  });

  it("os dois falham: devolve o último erro, esgota, e as chamadas seguintes nem saem", async () => {
    const t = setup({ [PRIMARY]: [503], [RESERVE]: [502] });
    const session = await t.inRequest(async () => {
      assert.equal((await t.call()).status, 502);
      await assert.rejects(t.call(), /nenhum modelo/i);
    });
    assert.deepEqual(t.provider.models, [PRIMARY, PRIMARY, RESERVE, RESERVE]);
    assert.deepEqual([session.active, session.lastModel, session.tried], ["none", null, [PRIMARY, RESERVE]]);
  });

  it("sem resposta nenhuma (rede ou prazo), lança o erro", async () => {
    const network = new TypeError("fetch failed");
    const t = setup({ [PRIMARY]: [network] }, { reserve: null });
    await t.inRequest(async () => assert.rejects(t.call(), (e) => e === network));
    const slow = setup({ [PRIMARY]: ["hang"] }, { reserve: null, timeoutMs: 20 });
    await slow.inRequest(async () => assert.rejects(slow.call(), { name: "TimeoutError" }));
  });

  it("sem reserva: esgota depois do principal, sem troca", async () => {
    const t = setup({ [PRIMARY]: [503] }, { reserve: null });
    const session = await t.inRequest(async () => assert.equal((await t.call()).status, 503));
    assert.deepEqual(t.provider.models, [PRIMARY, PRIMARY]);
    assert.deepEqual([session.active, session.switched, session.tried], ["none", null, [PRIMARY]]);
  });

  it("fora de um pedido, cada chamada recomeça pelo principal", async () => {
    const t = setup({ [PRIMARY]: [503], [RESERVE]: [OK] });
    await t.call();
    await t.call();
    assert.deepEqual(t.provider.models, [PRIMARY, PRIMARY, RESERVE, PRIMARY, PRIMARY, RESERVE]);
  });
});

describe("resilientFetch: abort (FR-013)", () => {
  const reason = new Error("prazo do pedido");

  it("antes: relança o motivo, sem tentativa", async () => {
    const t = setup({ [PRIMARY]: [OK] });
    const session = await t.inRequest(async () => assert.rejects(t.call(AbortSignal.abort(reason)), (e) => e === reason));
    assert.deepEqual([t.provider.models, session.tried, session.active], [[], [], "primary"]);
  });

  it("durante a tentativa: relança, sem repetir nem trocar", async () => {
    for (const stuck of ["hang", "hang-body"] as const) {
      const t = setup({ [PRIMARY]: [stuck], [RESERVE]: [OK] });
      const controller = new AbortController();
      const session = await t.inRequest(async () => {
        const pending = t.call(controller.signal);
        const started = performance.now();
        setTimeout(() => controller.abort(reason), 5);
        await assert.rejects(pending, (e) => e === reason);
        assert.ok(performance.now() - started < 500); // na hora, e não no prazo da tentativa (1 s)
      });
      assert.deepEqual([t.provider.models, session.active, session.switched], [[PRIMARY], "primary", null]);
      assert.deepEqual(t.lines, []);
    }
  });

  it("durante a última tentativa: não vira troca nem linha no log", async () => {
    const t = setup({ [PRIMARY]: [503, "hang"], [RESERVE]: [OK] });
    const controller = new AbortController();
    const session = await t.inRequest(async () => {
      const pending = t.call(controller.signal);
      setTimeout(() => controller.abort(reason), 10);
      await assert.rejects(pending, (e) => e === reason);
    });
    assert.deepEqual([t.provider.models, session.active, session.switched, t.lines], [[PRIMARY, PRIMARY], "primary", null, []]);
  });

  it("durante a espera, com a espera real: relança logo, sem outra tentativa", async () => {
    const provider = fakeProvider(() => 503);
    const sessions = createModelSessions({ primary: PRIMARY, reserve: RESERVE });
    const send = resilientFetch({ sessions, fetch: provider.fetch, log: () => assert.fail("não deveria registrar") });
    const controller = new AbortController();
    const started = performance.now();
    const pending = send("http://x", { body: JSON.stringify({ model: PRIMARY }), signal: controller.signal });
    setTimeout(() => controller.abort(reason), 20);
    await assert.rejects(pending, (e) => e === reason);
    assert.ok(performance.now() - started < 400);
    assert.deepEqual(provider.models, [PRIMARY]);
  });
});

describe("resilientFetch: log (US4)", () => {
  it("uma linha por troca e uma por esgotamento, com a etapa, e nenhuma nas chamadas seguintes", async () => {
    const t = setup({ [PRIMARY]: [503], [RESERVE]: [OK, "hang"] }, { timeoutMs: 20 });
    await t.inRequest(async (s) => {
      s.stage = "roteador";
      await t.call();
      s.stage = "react";
      await assert.rejects(t.call());
      await assert.rejects(t.call());
    });
    assert.deepEqual(t.lines, [
      `[ops-pilot] modelo: ${PRIMARY} falhou (HTTP 503) em roteador; usando a reserva ${RESERVE}`,
      "[ops-pilot] modelo: nenhum modelo respondeu (TIMEOUT) em react",
    ]);
  });

  it("falha passageira resolvida não registra; sem reserva, só o esgotamento; fora de um pedido, chamada avulsa", async () => {
    const quiet = setup({ [PRIMARY]: [503, OK] });
    await quiet.call();
    assert.deepEqual(quiet.lines, []);
    const alone = setup({ [PRIMARY]: [404] }, { reserve: null });
    await alone.call();
    assert.deepEqual(alone.lines, ["[ops-pilot] modelo: nenhum modelo respondeu (HTTP 404) em chamada avulsa"]);
  });
});
