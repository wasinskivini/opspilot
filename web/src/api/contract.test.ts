// A tela tem schemas próprios; aqui eles são comparados com os do servidor (017, research R3). É o único módulo que importa `src/`.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ChatTraceEvent } from "../../../src/graph/trace.ts";
import { ChatResponse, ErrorBody, RequestResponse } from "../../../src/http/schemas.ts";
import { ERROR_SCENARIOS, createFakeApi } from "../testing/fake-api.ts";
import { PLANNED_CODES, SERVER_CODES, TRACE_TYPES } from "./schemas.ts";

const sorted = (values: Iterable<string>) => [...values].sort();
const serverCodes: string[] = ErrorBody.shape.error.options.map((option) => option.shape.code.value);

describe("contrato com o servidor", () => {
  it("os tipos de evento do trace são os que a tela conhece", () => {
    assert.deepEqual(sorted(TRACE_TYPES), sorted(ChatTraceEvent.options.map((option) => option.shape.type.value)));
  });

  it("os códigos de erro são os que a tela conhece", () => {
    assert.deepEqual(sorted(SERVER_CODES), sorted(serverCodes));
  });

  it("os previstos para a feature de aprovação ainda não existem no servidor: quando existirem, passam para SERVER_CODES", () => {
    assert.deepEqual(sorted(PLANNED_CODES), ["APPROVAL_ALREADY_DECIDED", "APPROVAL_NOT_FOUND"]);
    for (const code of PLANNED_CODES) assert.ok(!serverCodes.includes(code), code);
  });
});

describe("a API falsa segue o contrato do servidor", () => {
  const ask = async (message: string) => {
    const response = await createFakeApi().fetch("http://api/chat", { method: "POST", body: JSON.stringify({ message }) });
    return { status: response.status, body: (await response.json()) as unknown };
  };

  it("respostas 200: completa, com todos os tipos de evento, e parcial", async () => {
    const full = await ask("raciocínio completo");
    const { trace } = ChatResponse.parse(full.body);
    assert.deepEqual(sorted(new Set(trace.map((e) => e.type))), sorted(TRACE_TYPES));
    assert.notEqual(ChatResponse.parse((await ask("resposta parcial")).body).stoppedBy, "answer");
  });

  it("as respostas da equipe (020): passagens válidas no servidor, com a recusa fora do plano e o teto", async () => {
    const team = ChatResponse.parse((await ask("equipe")).body);
    assert.equal(team.strategy, "team");
    assert.ok(team.trace.some((e) => e.type === "observation" && e.error?.startsWith("OUT_OF_PLAN")));
    assert.deepEqual(team.trace.filter((e) => e.type === "handoff").map((e) => e.to), ["analista", "planejador", "executor", "fim"]);
    const capped = ChatResponse.parse((await ask("equipe no teto")).body);
    assert.equal(capped.stoppedBy, "iteration-limit");
    assert.equal(capped.trace.filter((e) => e.type === "handoff").length, 8);
  });

  it("erros", async () => {
    assert.ok(ERROR_SCENARIOS.length > 0);
    for (const { code, status } of ERROR_SCENARIOS) {
      const reply = await ask(`erro ${code}`);
      assert.equal(reply.status, status, code);
      const parsed = ErrorBody.parse(reply.body);
      assert.equal(parsed.error.code, code);
      assert.ok(parsed.requestId);
    }
  });

  it("o registro de um pedido que falhou", async () => {
    const api = createFakeApi();
    const failed = await api.fetch("http://api/chat", { method: "POST", body: JSON.stringify({ message: "erro TIMEOUT" }) });
    const { requestId } = ErrorBody.parse(await failed.json());
    const found = RequestResponse.parse(await (await api.fetch(`http://api/requests/${requestId}`)).json());
    assert.deepEqual([found.requestId, found.errorCode], [requestId, "TIMEOUT"]);
    assert.ok(found.trace.length > 0);
    const missing = await api.fetch("http://api/requests/nada");
    assert.equal(ErrorBody.parse(await missing.json()).error.code, "REQUEST_NOT_FOUND");
  });
});
