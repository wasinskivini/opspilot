import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MESSAGE_MAX } from "../schemas.ts";
import {
  A2aError,
  AgentCard,
  CODES,
  errorBody,
  JsonRpcRequest,
  readGetTask,
  readSendMessage,
  Task,
} from "./protocol.ts";

const message = (over: Record<string, unknown> = {}) => ({
  messageId: "m-1",
  role: "ROLE_USER",
  parts: [{ text: "Algum alerta no checkout?" }],
  ...over,
});

function codeOf(fn: () => unknown): number {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof A2aError, `deveria ser A2aError: ${String(error)}`);
    return error.code;
  }
  assert.fail("deveria ter lançado");
}

describe("JsonRpcRequest", () => {
  it("aceita o envelope 2.0 com id texto, número ou null", () => {
    for (const id of ["a", 1, null]) {
      assert.equal(JsonRpcRequest.safeParse({ jsonrpc: "2.0", id, method: "SendMessage", params: {} }).success, true);
    }
  });

  it("recusa versão errada, método vazio e id de outro tipo", () => {
    for (const body of [
      { jsonrpc: "1.0", id: 1, method: "SendMessage" },
      { jsonrpc: "2.0", id: 1, method: "" },
      { jsonrpc: "2.0", id: { x: 1 }, method: "SendMessage" },
      [],
      "texto",
    ]) {
      assert.equal(JsonRpcRequest.safeParse(body).success, false, JSON.stringify(body));
    }
  });
});

describe("readSendMessage (data-model.md, Mensagem recebida)", () => {
  it("junta as partes de texto e devolve messageId e contextId", () => {
    const read = readSendMessage({
      message: message({ parts: [{ text: " a " }, { text: "b", mediaType: "text/plain" }], contextId: "ctx" }),
      configuration: { acceptedOutputModes: ["text/markdown"], historyLength: 3, returnImmediately: false },
      metadata: { qualquer: 1 },
    });
    assert.deepEqual(read, { messageId: "m-1", text: "a \n\nb", contextId: "ctx" });
  });

  it("parâmetros fora do formato: -32602 com fieldViolations", () => {
    const invalid = [
      undefined,
      {},
      { message: message({ messageId: "" }) },
      { message: message({ messageId: "x".repeat(129) }) },
      { message: message({ role: "ROLE_AGENT" }) },
      { message: message({ parts: [] }) },
      { message: message({ parts: Array.from({ length: 21 }, () => ({ text: "a" })) }) },
      { message: message({ parts: [{}] }) },
      { message: message({ parts: [{ text: "   " }] }) },
      { message: message({ parts: [{ text: "a".repeat(MESSAGE_MAX + 1) }] }) },
    ];
    for (const params of invalid) assert.equal(codeOf(() => readSendMessage(params)), CODES.INVALID_PARAMS, JSON.stringify(params)?.slice(0, 80));
    try {
      readSendMessage({ message: message({ role: "ROLE_AGENT" }) });
    } catch (error) {
      const body = errorBody(1, error as A2aError);
      const [detail] = body.error.data as Array<{ "@type": string; fieldViolations: Array<{ field: string }> }>;
      assert.equal(detail!["@type"], "type.googleapis.com/google.rpc.BadRequest");
      assert.equal(detail!.fieldViolations[0]!.field, "message.role");
    }
  });

  it("o limite vale para o texto junto, com o mesmo teto do /chat", () => {
    const half = "a".repeat(MESSAGE_MAX / 2);
    assert.equal(codeOf(() => readSendMessage({ message: message({ parts: [{ text: half }, { text: half }] }) })), CODES.INVALID_PARAMS);
    assert.equal(readSendMessage({ message: message({ parts: [{ text: "a".repeat(MESSAGE_MAX) }] }) }).text.length, MESSAGE_MAX);
  });

  it("parte que não é texto: -32005, e não -32602", () => {
    for (const part of [{ raw: "AAAA" }, { url: "https://x/y.png" }, { data: { a: 1 } }, { text: "a", data: {} }]) {
      assert.equal(codeOf(() => readSendMessage({ message: message({ parts: [{ text: "ok" }, part] }) })), CODES.CONTENT_TYPE);
    }
  });

  it("saída que o ops-pilot não produz: -32005", () => {
    const params = { message: message(), configuration: { acceptedOutputModes: ["image/png"] } };
    assert.equal(codeOf(() => readSendMessage(params)), CODES.CONTENT_TYPE);
    for (const modes of [["text/plain"], ["text/markdown", "image/png"]]) {
      assert.doesNotThrow(() => readSendMessage({ message: message(), configuration: { acceptedOutputModes: modes } }));
    }
  });

  it("o que não é suportado: push -32003; returnImmediately e taskId -32004", () => {
    const push = { message: message(), configuration: { taskPushNotificationConfig: { url: "https://x" } } };
    assert.equal(codeOf(() => readSendMessage(push)), CODES.PUSH_NOT_SUPPORTED);
    assert.equal(codeOf(() => readSendMessage({ message: message(), configuration: { returnImmediately: true } })), CODES.UNSUPPORTED);
    assert.equal(codeOf(() => readSendMessage({ message: message({ taskId: "t-1" }) })), CODES.UNSUPPORTED);
  });
});

describe("readGetTask", () => {
  it("lê o id e ignora historyLength", () => {
    assert.deepEqual(readGetTask({ id: "abc", historyLength: 2 }), { id: "abc" });
  });

  it("sem id: -32602", () => {
    for (const params of [undefined, {}, { id: "" }, { id: 3 }]) assert.equal(codeOf(() => readGetTask(params)), CODES.INVALID_PARAMS);
  });
});

describe("erros", () => {
  it("os códigos do contrato", () => {
    assert.deepEqual(
      { ...CODES },
      {
        PARSE: -32700,
        INVALID_REQUEST: -32600,
        METHOD_NOT_FOUND: -32601,
        INVALID_PARAMS: -32602,
        INTERNAL: -32603,
        UNAUTHENTICATED: -32000,
        TASK_NOT_FOUND: -32001,
        NOT_CANCELABLE: -32002,
        PUSH_NOT_SUPPORTED: -32003,
        UNSUPPORTED: -32004,
        CONTENT_TYPE: -32005,
        EXTENDED_CARD: -32007,
        VERSION: -32009,
        BUSY: -31001,
        RATE_LIMITED: -31002,
      },
    );
  });

  it("o corpo segue o JSON-RPC, com data só quando há", () => {
    assert.deepEqual(errorBody(7, A2aError.methodNotFound()), {
      jsonrpc: "2.0",
      id: 7,
      error: { code: -32601, message: "Método não encontrado." },
    });
    const limited = A2aError.rateLimited(42);
    assert.equal(limited.http, 429);
    assert.deepEqual(errorBody(null, limited).error.data, { retryAfterSeconds: 42 });
    assert.equal(A2aError.unauthenticated().http, 401);
    assert.equal(A2aError.busy().http, 429);
  });
});

describe("schemas de saída", () => {
  it("Task aceita os dois estados usados e recusa os outros", () => {
    const base = { id: "t", status: { state: "TASK_STATE_COMPLETED", timestamp: new Date().toISOString() } };
    assert.equal(Task.safeParse(base).success, true);
    assert.equal(Task.safeParse({ ...base, status: { ...base.status, state: "TASK_STATE_FAILED" } }).success, true);
    assert.equal(Task.safeParse({ ...base, status: { ...base.status, state: "completed" } }).success, false);
  });

  it("AgentCard exige os campos obrigatórios da 1.0", () => {
    assert.equal(AgentCard.safeParse({ name: "x" }).success, false);
  });
});
