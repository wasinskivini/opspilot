import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ApiFailure, CallResult, Failure } from "../api/client.ts";
import { checkMessage, INITIAL, reduce, type ApprovalItem, type ChatAction, type ChatState, type Decision } from "./state.ts";

const reply = (over: Partial<Extract<CallResult, { kind: "reply" }>> = {}): CallResult => ({
  kind: "reply",
  requestId: "r-1",
  conversationId: "c-1",
  answer: "Há 3 alertas.",
  partial: false,
  trace: [],
  ...over,
});
const down: CallResult = { kind: "failure", failure: { kind: "unreachable", url: "http://api" } };
const play = (...actions: ChatAction[]): ChatState => actions.reduce(reduce, INITIAL);
const send = (text: string, at = 1): ChatAction => ({ type: "send", text, at });
const settle = (result: CallResult, at = 2): ChatAction => ({ type: "settle", result, at });

describe("conversa", () => {
  it("enviar: a mensagem entra na hora, e a espera começa", () => {
    const state = play(send("oi", 100));
    assert.deepEqual([state.phase, state.waitingSince, state.conversationId], ["waiting", 100, null]);
    assert.deepEqual(state.items.map(({ kind, at }) => [kind, at]), [["user", 100]]);
  });

  it("200: a resposta entra depois da mensagem, com o conversationId", () => {
    const state = play(send("oi"), settle(reply({ partial: true })));
    assert.deepEqual([state.phase, state.waitingSince, state.conversationId], ["idle", null, "c-1"]);
    const [user, assistant] = state.items;
    assert.equal(user!.kind, "user");
    assert.ok(assistant!.kind === "assistant" && assistant.partial && assistant.requestId === "r-1");
  });

  it("falha: o erro guarda a mensagem enviada, e a conversa continua a mesma", () => {
    const state = play(send("oi"), settle(reply()), send("e agora?"), settle(down));
    assert.deepEqual([state.phase, state.conversationId], ["idle", "c-1"]);
    const last = state.items.at(-1)!;
    assert.ok(last.kind === "error");
    assert.deepEqual([last.retryText, last.decision, last.failure], ["e agora?", null, { kind: "unreachable", url: "http://api" }]);
  });

  it("conversa nova: tudo volta ao início", () => {
    const state = play(send("oi"), settle(reply()), { type: "reset" });
    assert.deepEqual([state.items, state.conversationId, state.phase], [[], null, "idle"]);
  });

  it("durante a espera, enviar e começar outra são ignorados: o estado é o mesmo objeto", () => {
    const waiting = play(send("oi"));
    assert.equal(reduce(waiting, send("de novo")), waiting);
    assert.equal(reduce(waiting, { type: "reset" }), waiting);
  });

  it("um resultado sem espera é ignorado, e uma mensagem inválida também", () => {
    assert.equal(reduce(INITIAL, settle(reply())), INITIAL);
    assert.equal(reduce(INITIAL, send("   ")), INITIAL);
  });

  it("cada item tem um id próprio, inclusive depois de uma conversa nova", () => {
    const before = play(send("a"), settle(reply()));
    const after = [{ type: "reset" } as const, send("b"), settle(reply())].reduce(reduce, before);
    const ids = [...before.items, ...after.items].map((i) => i.id);
    assert.equal(new Set(ids).size, 4);
  });
});

describe("checkMessage", () => {
  it("apara as pontas; vazia e acima de 4000 não passam", () => {
    assert.deepEqual(checkMessage("  oi \n"), { ok: true, text: "oi" });
    assert.deepEqual(checkMessage(" \n "), { ok: false, problem: "empty", length: 0 });
    assert.equal(checkMessage(` ${"x".repeat(4000)} `).ok, true);
    assert.deepEqual(checkMessage("x".repeat(4001)), { ok: false, problem: "too-long", length: 4001 });
  });
});

describe("aprovação", () => {
  const pending = (approvalId = "a-1", conversationId: string | null = null): CallResult => ({
    kind: "pending",
    requestId: "r-1",
    conversationId,
    approvalId,
    action: "open_incident",
    args: { service: "checkout-api" },
  });
  const decide = (id: number, decision: Decision, at = 3): ChatAction => ({ type: "decide", id, decision, at });
  const cards = (state: ChatState) => state.items.filter((i): i is ApprovalItem => i.kind === "approval");
  const refusal = (status: number, over: Partial<ApiFailure> = {}): Failure => ({ kind: "api", status, code: "X", message: "m", ...over });
  const failure = (f: Failure): CallResult => ({ kind: "failure", failure: f });
  const asked = play(send("abra"), settle(pending()));
  const id = cards(asked)[0]!.id;

  it("202: o cartão entra pendente, e a fase espera a decisão", () => {
    assert.deepEqual([asked.phase, asked.waitingSince, asked.conversationId], ["approval", null, null]);
    const { status, decision, decidedAt, failure: refused, action, args } = cards(asked)[0]!;
    assert.deepEqual([status, decision, decidedAt, refused], ["pending", null, null, null]);
    assert.deepEqual([action, args], ["open_incident", { service: "checkout-api" }]);
  });

  it("um 202 sem conversationId não apaga o da conversa em andamento", () => {
    const state = play(send("oi"), settle(reply()), send("abra"), settle(pending()));
    assert.equal(state.conversationId, "c-1");
  });

  it("com o cartão pendente, uma mensagem é ignorada", () => {
    assert.equal(reduce(asked, send("outra")), asked);
  });

  for (const [decision, sending, done] of [["approve", "approving", "approved"], ["deny", "denying", "denied"]] as const) {
    it(`${decision}: ${sending}, com a hora do acionamento; o 200 leva a ${done}`, () => {
      const deciding = reduce(asked, decide(id, decision, 30));
      assert.deepEqual([deciding.phase, deciding.waitingSince], ["waiting", 30]);
      assert.deepEqual([cards(deciding)[0]!.status, cards(deciding)[0]!.decision, cards(deciding)[0]!.decidedAt], [sending, decision, 30]);
      const after = reduce(deciding, settle(reply(), 90));
      assert.deepEqual([after.phase, after.conversationId, after.items.at(-1)!.kind], ["idle", "c-1", "assistant"]);
      assert.deepEqual([cards(after)[0]!.status, cards(after)[0]!.decision, cards(after)[0]!.decidedAt], [done, decision, 30]);
    });

    it(`${decision} recusada com 400, 404 ou 409: indisponível, com o motivo, e nenhum erro à parte`, () => {
      for (const status of [400, 404, 409]) {
        const after = [decide(id, decision, 30), settle(failure(refusal(status)))].reduce(reduce, asked);
        const card = cards(after)[0]!;
        assert.deepEqual([card.status, card.decision, card.decidedAt, after.phase], ["unavailable", decision, 30, "idle"]);
        assert.deepEqual(card.failure, refusal(status));
        assert.equal(after.items.length, asked.items.length);
      }
    });

    it(`${decision} sem resposta, com 5xx ou fora do formato: sem confirmação, e um erro com a mesma decisão`, () => {
      for (const f of [{ kind: "unreachable", url: "u" }, refusal(504), refusal(500), refusal(503), { kind: "unexpected", status: 200, url: "u" }] as Failure[]) {
        const after = [decide(id, decision, 30), settle(failure(f))].reduce(reduce, asked);
        const card = cards(after)[0]!;
        assert.deepEqual([card.status, card.decision, card.decidedAt, card.failure, after.phase], ["unconfirmed", decision, 30, null, "idle"]);
        const last = after.items.at(-1)!;
        assert.ok(last.kind === "error");
        assert.deepEqual([last.decision, last.retryText, last.failure], [decision, null, f]);
      }
    });
  }

  it("uma segunda decisão é ignorada, igual ou contrária, durante o envio e depois dele", () => {
    const deciding = reduce(asked, decide(id, "approve"));
    const done = reduce(deciding, settle(reply()));
    const lost = reduce(deciding, settle(down));
    for (const state of [deciding, done, lost]) {
      for (const decision of ["approve", "deny"] as const) assert.equal(reduce(state, decide(id, decision)), state);
    }
  });

  it("um 202 depois de aprovar: outro cartão, abaixo, e o primeiro fica aprovado", () => {
    const after = [decide(id, "approve"), settle(pending("a-2", "c-1"))].reduce(reduce, asked);
    assert.deepEqual(cards(after).map((c) => [c.approvalId, c.status]), [["a-1", "approved"], ["a-2", "pending"]]);
    assert.deepEqual([after.phase, after.conversationId], ["approval", "c-1"]);
    const second = reduce(after, decide(cards(after)[1]!.id, "deny"));
    assert.deepEqual(cards(second).map((c) => c.status), ["approved", "denying"]);
  });

  it("uma mensagem que falha depois de um cartão decidido não mexe nele", () => {
    const after = [decide(id, "approve"), settle(reply()), send("e agora?"), settle(down)].reduce(reduce, asked);
    assert.equal(cards(after)[0]!.status, "approved");
    const last = after.items.at(-1)!;
    assert.ok(last.kind === "error" && last.retryText === "e agora?" && last.decision === null);
  });

  it("conversa nova com o cartão pendente: volta ao início, sem decidir", () => {
    const after = reduce(asked, { type: "reset" });
    assert.deepEqual([after.phase, after.items], ["idle", []]);
  });
});
