import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ExecutionTimeoutError, ModelUnavailableError } from "../../domain/errors.ts";
import { attributeNodes } from "../../graph/trace.ts";
import { ClientClosedError } from "../errors.ts";
import { completedRecord, failedRecord } from "../request-record.ts";
import { ChatResponse } from "../schemas.ts";
import { completedTask, failedTask, FAILURE_TEXT, taskFromRecord } from "./task.ts";

const ID = "11111111-1111-4111-8111-111111111111";
const FINISHED = new Date("2026-12-18T14:03:11.204Z");
const RECEIVED = { id: ID, startedAt: "2026-12-18T14:03:10.000Z", message: "alertas?", origin: { client: "deploy", messageId: "m-1" } };
const ANSWER = "Há **1** alerta: ALT-001.";

const body = ChatResponse.parse({
  requestId: ID,
  conversationId: "c1",
  strategy: "react",
  answer: ANSWER,
  stoppedBy: "answer",
  trace: attributeNodes({
    summarize: null,
    decision: { route: "react", reason: "consulta", source: "router" },
    events: [
      { type: "answer", text: "rascunho" },
      { type: "answer", text: ANSWER },
    ],
  }),
  metrics: {
    llmCalls: 3,
    latencyMs: 20,
    historyMessages: 0,
    promptTokens: null,
    contextBreakdown: { instructions: 1, tools: 2, history: 0, memories: 0, message: 5, execution: 6 },
    contextCuts: { messages: 0, memories: 0, summary: false },
    modelUsed: "p/a",
  },
});

describe("completedTask (data-model.md Task)", () => {
  it("id, contexto, estado, artefato em Markdown e metadados", () => {
    assert.deepEqual(completedTask(body, FINISHED), {
      id: ID,
      contextId: "c1",
      status: { state: "TASK_STATE_COMPLETED", timestamp: "2026-12-18T14:03:11.204Z" },
      artifacts: [{ artifactId: "resposta", name: "resposta", parts: [{ text: ANSWER, mediaType: "text/markdown" }] }],
      metadata: { strategy: "react", stoppedBy: "answer", llmCalls: 3, modelUsed: "p/a" },
    });
  });

  it("o GetTask devolve a mesma tarefa, salvo o instante", () => {
    const record = completedRecord(RECEIVED, 1204, body);
    const { status: a, ...fromRecord } = taskFromRecord(record);
    const { status: b, ...fromBody } = completedTask(body, FINISHED);
    assert.deepEqual(fromRecord, fromBody);
    assert.equal(a.state, b.state);
    assert.equal(a.timestamp, "2026-12-18T14:03:11.204Z");
  });
});

describe("failedTask", () => {
  it("503: os modelos e as ferramentas executadas, com o texto fixo", () => {
    const task = failedTask(ID, "c1", new ModelUnavailableError(["p/a", "p/b"], ["list_alerts"]), FINISHED);
    assert.equal(task.status.state, "TASK_STATE_FAILED");
    assert.deepEqual(task.status.message, { messageId: `${ID}:status`, role: "ROLE_AGENT", parts: [{ text: FAILURE_TEXT.MODEL_UNAVAILABLE }] });
    assert.deepEqual(task.metadata, { error: { code: "MODEL_UNAVAILABLE", models: ["p/a", "p/b"], toolsExecuted: ["list_alerts"] } });
    assert.equal(task.artifacts, undefined);
  });

  it("504 e 500, sem a mensagem interna; sem conversa, sem contextId", () => {
    const timeout = failedTask(ID, null, new ExecutionTimeoutError(180_000), FINISHED);
    assert.deepEqual(timeout.metadata, { error: { code: "TIMEOUT", timeoutSeconds: 180 } });
    assert.equal("contextId" in timeout, false);
    const internal = failedTask(ID, "c1", new Error("senha=hunter2"), FINISHED);
    assert.deepEqual(internal.metadata, { error: { code: "INTERNAL" } });
    assert.doesNotMatch(JSON.stringify(internal), /hunter2/);
  });
});

describe("taskFromRecord", () => {
  it("falha registrada: o código, sem os detalhes que o registro não guarda", () => {
    const record = failedRecord(RECEIVED, 50, new ModelUnavailableError(["p/a"], []), { conversationId: "c1" })!;
    const task = taskFromRecord(record);
    assert.equal(task.status.state, "TASK_STATE_FAILED");
    assert.deepEqual(task.metadata, { error: { code: "MODEL_UNAVAILABLE" } });
    assert.equal(task.contextId, "c1");
  });

  it("cliente saiu: falha com CLIENT_CLOSED, porque o que rodou continua valendo", () => {
    const record = failedRecord(RECEIVED, 50, new ClientClosedError(), {})!;
    const task = taskFromRecord(record);
    assert.equal(task.status.state, "TASK_STATE_FAILED");
    assert.deepEqual(task.metadata, { error: { code: "CLIENT_CLOSED" } });
    assert.equal(task.status.message?.parts[0]?.text, FAILURE_TEXT.CLIENT_CLOSED);
  });
});
