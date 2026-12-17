import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ERROR_SCENARIOS, createFakeApi } from "../testing/fake-api.ts";
import { createClient, TIMEOUT_MS } from "./client.ts";

const URL_BASE = "http://api.test:3000";

function setup(over: Partial<Parameters<typeof createClient>[0]> = {}) {
  const api = createFakeApi();
  return { api, client: createClient({ baseUrl: URL_BASE, fetch: api.fetch, ...over }) };
}
const json = (status: number, body: unknown) => async () =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

describe("sendMessage", () => {
  it("manda só a mensagem; com conversa, também o conversationId", async () => {
    const { api, client } = setup();
    await client.sendMessage("oi", null);
    await client.sendMessage("e agora?", "conversa-1");
    assert.deepEqual(api.received.map((r) => [r.method, r.url, r.body]), [
      ["POST", `${URL_BASE}/chat`, { message: "oi" }],
      ["POST", `${URL_BASE}/chat`, { message: "e agora?", conversationId: "conversa-1" }],
    ]);
  });

  it("200: reply, com o trace; parcial quando parou por limite ou erro", async () => {
    const { client } = setup();
    const full = await client.sendMessage("raciocínio completo", null);
    assert.ok(full.kind === "reply");
    assert.equal(full.partial, false);
    assert.ok(full.trace.length >= 9);
    const partial = await client.sendMessage("resposta parcial", null);
    assert.ok(partial.kind === "reply" && partial.partial);
  });

  it("cada erro da API: uma falha com o código, o requestId e os detalhes, numa única chamada", async () => {
    for (const { code, status } of ERROR_SCENARIOS) {
      const { api, client } = setup();
      const result = await client.sendMessage(`erro ${code}`, null);
      assert.ok(result.kind === "failure" && result.failure.kind === "api", code);
      assert.deepEqual([result.failure.code, result.failure.status], [code, status]);
      assert.ok(result.failure.requestId);
      if (code === "MODEL_UNAVAILABLE") assert.deepEqual(result.failure.toolsExecuted, ["list_alerts", "open_incident"]);
      if (code === "TIMEOUT") assert.equal(result.failure.timeoutSeconds, 180);
      if (code === "INVALID_BODY") assert.equal(result.failure.issues?.[0]?.path, "message");
      assert.equal(api.received.length, 1, "nunca repete (FR-004)");
    }
  });

  it("sem resposta: unreachable, com a URL, sem repetir", async () => {
    const { api, client } = setup();
    assert.deepEqual(await client.sendMessage("conexão perdida", null), {
      kind: "failure",
      failure: { kind: "unreachable", url: URL_BASE },
    });
    assert.equal(api.received.length, 1);
  });

  it("passou do prazo da tela, mais longo que o da API: unreachable", async () => {
    assert.ok(TIMEOUT_MS > 180_000);
    const clock = new AbortController();
    const asked: number[] = [];
    const client = createClient({
      baseUrl: URL_BASE,
      fetch: () => new Promise(() => {}),
      timeout: (ms) => (asked.push(ms), clock.signal),
    });
    const pending = client.sendMessage("oi", null);
    clock.abort();
    assert.deepEqual(await pending, { kind: "failure", failure: { kind: "unreachable", url: URL_BASE } });
    assert.deepEqual(asked, [TIMEOUT_MS]);
  });

  it("outra coisa no endereço: unexpected, nunca uma exceção", async () => {
    for (const [status, body] of [[200, "<html>"], [200, {}], [204, ""], [502, "Bad gateway"], [500, { erro: 1 }], [302, {}]] as const) {
      const fetch = status === 204 ? async () => new Response(null, { status }) : json(status, body);
      const { client } = setup({ fetch });
      assert.deepEqual(await client.sendMessage("oi", null), {
        kind: "failure",
        failure: { kind: "unexpected", status, url: URL_BASE },
      });
    }
  });
});

describe("aprovação", () => {
  const ask = async (message: string) => {
    const { api, client } = setup();
    const result = await client.sendMessage(message, null);
    assert.ok(result.kind === "pending");
    return { api, client, result };
  };

  it("202: pending, com a ação, os argumentos exatos e a conversa, que pode ainda não existir", async () => {
    const { client, result } = await ask("abra um incidente");
    assert.equal(result.conversationId, null);
    assert.ok(result.requestId && result.approvalId);
    assert.equal(result.action, "open_incident");
    assert.deepEqual(result.args, { title: "Checkout lento", service: "checkout-api", severity: "critical" });
    const next = await client.sendMessage("abra um incidente", "c-1");
    assert.ok(next.kind === "pending" && next.conversationId === "c-1");
  });

  it("um 202 fora do contrato não vira cartão", async () => {
    const { client } = setup({ fetch: json(202, { requestId: "r", conversationId: null, pending: { approvalId: "a", action: "x" } }) });
    const result = await client.sendMessage("oi", null);
    assert.ok(result.kind === "failure" && result.failure.kind === "unexpected" && result.failure.status === 202);
  });

  it("decide manda só a decisão, com o id codificado na URL", async () => {
    const { api, client } = setup();
    await client.decide("a/b?c", "deny");
    assert.deepEqual(api.received, [{ method: "POST", url: `${URL_BASE}/approvals/a%2Fb%3Fc`, body: { decision: "deny" } }]);
  });

  it("200 é a resposta; 202, outra aprovação", async () => {
    const one = await ask("abra um incidente");
    const done = await one.client.decide(one.result.approvalId, "approve");
    assert.ok(done.kind === "reply" && /executada/.test(done.answer));
    const two = await ask("duas ações");
    const again = await two.client.decide(two.result.approvalId, "approve");
    assert.ok(again.kind === "pending" && again.action === "resolve_incident" && again.approvalId !== two.result.approvalId);
  });

  it("400, 404, 409 (com a decisão que valeu), 504 e sem resposta: falha, sem repetir", async () => {
    const cases = [
      ["decisão recusada", 400, "INVALID_BODY"],
      ["aprovação expirada", 404, "APPROVAL_NOT_FOUND"],
      ["já decidida", 409, "APPROVAL_ALREADY_DECIDED"],
      ["prazo ao decidir", 504, "TIMEOUT"],
    ] as const;
    for (const [message, status, code] of cases) {
      const { api, client, result } = await ask(message);
      const decided = await client.decide(result.approvalId, "approve");
      assert.ok(decided.kind === "failure" && decided.failure.kind === "api", message);
      assert.deepEqual([decided.failure.status, decided.failure.code], [status, code]);
      assert.equal(decided.failure.decision, code === "APPROVAL_ALREADY_DECIDED" ? "deny" : undefined);
      assert.equal(api.received.length, 2);
    }
    const { api, client, result } = await ask("conexão perdida ao decidir");
    const lost = await client.decide(result.approvalId, "approve");
    assert.ok(lost.kind === "failure" && lost.failure.kind === "unreachable");
    assert.equal(api.received.length, 2);
  });
});

describe("loadRequest", () => {
  const fail = async (message: string) => {
    const { api, client } = setup();
    const result = await client.sendMessage(message, null);
    assert.ok(result.kind === "failure" && result.failure.kind === "api");
    return { api, client, id: result.failure.requestId! };
  };

  it("o trace do registro, numa chamada GET sem corpo", async () => {
    const { api, client, id } = await fail("erro TIMEOUT");
    const found = await client.loadRequest(id);
    assert.ok(found.kind === "trace" && found.trace.length > 0);
    assert.deepEqual(api.received.slice(1), [{ method: "GET", url: `${URL_BASE}/requests/${id}`, body: undefined }]);
  });

  it("sem registro: a falha, com o código", async () => {
    const { client, id } = await fail("erro TIMEOUT sem registro");
    const missing = await client.loadRequest(id);
    assert.ok(missing.kind === "failure" && missing.failure.kind === "api" && missing.failure.code === "REQUEST_NOT_FOUND");
  });

  it("fora do formato: unexpected", async () => {
    const { client } = setup({ fetch: json(200, { requestId: "r" }) });
    const result = await client.loadRequest("r");
    assert.ok(result.kind === "failure" && result.failure.kind === "unexpected");
  });
});
