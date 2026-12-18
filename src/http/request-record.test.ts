// Do pedido ao registro, e de volta ao corpo do GET (015, data-model.md "Desfechos"). Puro.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { RunResult } from "../agents/strategy.ts";
import { ConversationNotFoundError, ExecutionTimeoutError, ModelUnavailableError } from "../domain/errors.ts";
import type { ChatProgress, ChatResult } from "../graph/production-graph.ts";
import { attributeNodes, type RoutingResult } from "../graph/trace.ts";
import { RequestRecord } from "../store/request-store.ts";
import { ClientClosedError } from "./errors.ts";
import { completedRecord, failedRecord, toRequestResponse } from "./request-record.ts";
import { ChatResponse, RequestResponse } from "./schemas.ts";

const ID = "11111111-1111-4111-8111-111111111111";
const REQUEST = { id: ID, startedAt: "2026-12-15T18:40:02.113Z", message: "quais alertas?", userId: "ana" };
const DECISION: RoutingResult = { route: "react", reason: "consulta", source: "router", llmCalls: 1, latencyMs: 5 };
const METRICS: ChatResult["metrics"] = {
  llmCalls: 3,
  latencyMs: 20.5,
  historyMessages: 2,
  promptTokens: null,
  contextBreakdown: { instructions: 1, tools: 2, history: 3, memories: 4, message: 5, execution: 6 },
  contextCuts: { messages: 1, memories: 0, summary: false },
  modelUsed: "p/a",
};
const OUTCOME: RunResult = {
  answer: "há 1 alerta",
  trace: [
    { type: "action", tool: "list_alerts", args: {} },
    { type: "observation", tool: "list_alerts", error: "SERVICE_NOT_FOUND: x" },
    { type: "answer", text: "há 1 alerta" },
  ],
  metrics: { llmCalls: 2, latencyMs: 15.5 },
  stoppedBy: "answer",
};
const trace = attributeNodes({
  summarize: { type: "summarize", messages: 8, summary: "- decisão", promptTokens: 90 },
  decision: { route: "react", reason: "consulta", source: "router" },
  events: OUTCOME.trace,
});
const RESULT: ChatResult = { ...OUTCOME, conversationId: "c1", strategy: "react", trace, metrics: METRICS };
const nodes = (record: RequestRecord) => record.events.map((e) => `${e.node}:${e.type}`);

/** Todo registro precisa passar pelo store e pelo contrato do GET. */
function valid(record: RequestRecord | null): RequestRecord {
  assert.ok(record);
  assert.deepEqual(RequestRecord.parse(record), record);
  const body = toRequestResponse(record);
  assert.deepEqual(RequestResponse.parse(body), body);
  return record;
}

describe("completedRecord", () => {
  for (const [label, over] of [
    ["completa", {}],
    ["parcial", { stoppedBy: "iteration-limit" as const }],
  ] as const) {
    it(`resposta ${label}: trace e métricas idênticos, na ida e na volta`, () => {
      const response = ChatResponse.parse({ requestId: ID, ...RESULT, ...over });
      const record = valid(completedRecord(REQUEST, 25, response));
      assert.deepEqual(toRequestResponse(record), {
        requestId: ID,
        startedAt: REQUEST.startedAt,
        durationMs: 25,
        outcome: "completed",
        status: 200,
        errorCode: null,
        conversationId: "c1",
        userId: "ana",
        client: null,
        message: "quais alertas?",
        strategy: "react",
        stoppedBy: response.stoppedBy,
        metrics: response.metrics,
        trace: response.trace,
      });
    });
  }

  it("sem userId: null", () => {
    const { userId: _, ...anonymous } = REQUEST;
    assert.equal(valid(completedRecord(anonymous, 1, ChatResponse.parse({ requestId: ID, ...RESULT }))).userId, null);
  });

  it("pedido do /chat: client e messageId null (021)", () => {
    const record = valid(completedRecord(REQUEST, 1, ChatResponse.parse({ requestId: ID, ...RESULT })));
    assert.equal(record.client, null);
    assert.equal(record.messageId, null);
  });

  it("tarefa do A2A: a origem vai para o registro, e o messageId não sai no GET (021)", () => {
    const origin = { client: "deploy", messageId: "m-1" };
    const response = ChatResponse.parse({ requestId: ID, ...RESULT });
    const record = valid(completedRecord({ ...REQUEST, origin }, 1, response));
    assert.equal(record.client, "deploy");
    assert.equal(record.messageId, "m-1");
    assert.equal("messageId" in toRequestResponse(record), false);
    assert.equal(toRequestResponse(record).client, "deploy");
    const failed = valid(failedRecord({ ...REQUEST, origin }, 1, new ExecutionTimeoutError(50), {}));
    assert.equal(failed.client, "deploy");
  });
});

describe("failedRecord", () => {
  const progress: ChatProgress = { conversationId: "c1", decision: DECISION, outcome: OUTCOME, metrics: METRICS };
  const outcomes: Array<[string, unknown, Partial<RequestRecord>]> = [
    ["nenhum modelo", new ModelUnavailableError(["p/a"], []), { outcome: "failed", status: 503, errorCode: "MODEL_UNAVAILABLE" }],
    ["prazo", new ExecutionTimeoutError(50), { outcome: "failed", status: 504, errorCode: "TIMEOUT" }],
    ["erro interno", new Error("segredo"), { outcome: "failed", status: 500, errorCode: "INTERNAL" }],
    ["cliente saiu", new ClientClosedError(), { outcome: "client_closed", status: null, errorCode: null }],
  ];
  for (const [label, error, expected] of outcomes) {
    it(`${label}: o desfecho, o trace até ali sem nada em resposta, e as métricas`, () => {
      const record = valid(failedRecord(REQUEST, 30, error, progress));
      const { outcome, status, errorCode } = record;
      assert.deepEqual({ outcome, status, errorCode }, expected);
      assert.deepEqual(nodes(record), ["roteador:route", "react:action", "react:observation", "react:answer"]);
      assert.deepEqual([record.route, record.stoppedBy, record.metrics, record.conversationId], ["react", "answer", METRICS, "c1"]);
      assert.doesNotMatch(JSON.stringify(record), /segredo/);
    });
  }

  it("sem andamento: tudo null e nenhum evento, com a mensagem", () => {
    const record = valid(failedRecord(REQUEST, 30, new ExecutionTimeoutError(50), {}));
    assert.deepEqual([record.route, record.stoppedBy, record.metrics, record.conversationId, record.events], [null, null, null, null, []]);
    assert.equal(record.message, "quais alertas?");
  });

  it("parado na estratégia: a rota e a troca de modelo, sem métricas", () => {
    const fallback = { node: "react", from: "p/a", to: "p/b", failure: "HTTP 503", attempts: 2 };
    const record = valid(failedRecord(REQUEST, 30, new ExecutionTimeoutError(50), { decision: DECISION, summarize: null, fallback }));
    assert.deepEqual(nodes(record), ["roteador:route", "react:fallback"]);
    assert.deepEqual([record.route, record.metrics], ["react", null]);
  });

  it("o grafo terminou e a falha veio depois: o trace completo, com a resposta", () => {
    const record = valid(failedRecord(REQUEST, 30, new ClientClosedError(), { ...progress, result: RESULT }));
    assert.deepEqual(record.events, trace);
    assert.equal(nodes(record).at(-1), "resposta:answer");
    assert.equal(record.conversationId, "c1");
  });

  it("um pedido recusado não tem registro", () => {
    assert.equal(failedRecord(REQUEST, 1, new ConversationNotFoundError("x"), {}), null);
  });

  it("o que não cabe no contrato do GET fica de fora, sem impedir o registro", () => {
    const broken = { ...RESULT, metrics: { ...METRICS, historyMessages: 999 }, trace: [...trace, { node: "react", type: "novo" } as never] };
    const record = valid(failedRecord(REQUEST, 30, new Error("resposta fora do contrato"), { result: broken }));
    assert.deepEqual([record.metrics, record.stoppedBy], [null, null]);
    assert.deepEqual(record.events, trace);
  });
});
