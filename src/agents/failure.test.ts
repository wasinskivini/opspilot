// Tipo de uma falha para o log (features 009 e 011): nunca a mensagem do erro.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConversationNotFoundError, ExecutionTimeoutError } from "../domain/errors.ts";
import { failureType } from "./failure.ts";

describe("failureType", () => {
  it("erro de domínio: o código", () => {
    assert.equal(failureType(new ExecutionTimeoutError(50)), "TIMEOUT");
    assert.equal(failureType(new ConversationNotFoundError("abc")), "CONVERSATION_NOT_FOUND");
  });

  it("erro do provedor: nome e status; os demais, só o nome; nunca a mensagem", () => {
    assert.equal(failureType(Object.assign(new Error("pedido ruim: segredo"), { status: 429 })), "Error 429");
    assert.equal(failureType(Object.assign(new Error("segredo"), { status: "429" })), "Error");
    assert.equal(failureType(new TypeError("segredo")), "TypeError");
  });

  it("valor que não é erro: o tipo", () => {
    assert.equal(failureType("segredo"), "string");
    assert.equal(failureType(undefined), "undefined");
  });
});
