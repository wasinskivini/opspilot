import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import {
  ConversationNotFoundError,
  ExecutionTimeoutError,
  ModelUnavailableError,
  RequestNotFoundError,
  UnknownStrategyError,
} from "../domain/errors.ts";
import { InvalidBodyError, InvalidQueryError, RouteNotFoundError, toHttpError, toIssues } from "./errors.ts";
import { ChatRequest, ErrorBody } from "./schemas.ts";

function issuesOf(body: unknown) {
  const parsed = ChatRequest.safeParse(body);
  assert.ok(!parsed.success, "o corpo deveria ser inválido");
  return toIssues(parsed.error);
}

/** Erro como o body-parser do Express produz (research.md R4). */
const bodyParserError = (type: string, status: number) =>
  Object.assign(new Error(`falha do body-parser: ${type}`), { type, status });

describe("toIssues", () => {
  it("une o caminho com ponto e usa a mensagem do schema", () => {
    assert.deepEqual(issuesOf({}), [{ path: "message", message: "obrigatória (texto)" }]);
    assert.deepEqual(issuesOf({ message: "   " }), [{ path: "message", message: "não pode ser vazia" }]);
  });

  it("um problema por campo", () => {
    const issues = issuesOf({ message: "oi", strategy: null, reflect: "sim" });
    assert.deepEqual(
      issues.map((i) => i.path),
      ["strategy", "reflect"],
    );
  });

  it("desdobra campos desconhecidos em uma issue por campo", () => {
    assert.deepEqual(issuesOf({ message: "oi", stratgy: "x", foo: 1 }), [
      { path: "stratgy", message: "campo desconhecido" },
      { path: "foo", message: "campo desconhecido" },
    ]);
  });

  it("corpo que não é objeto vira issue na raiz", () => {
    for (const body of [undefined, [], "oi", 42]) {
      assert.deepEqual(issuesOf(body), [
        { path: "", message: "o corpo deve ser um objeto JSON (Content-Type: application/json)" },
      ]);
    }
  });

  it("conversationId: texto não vazio (007)", () => {
    const notText = "deve ser texto (id devolvido por uma resposta anterior)";
    for (const [conversationId, message] of [
      [null, notText],
      [42, notText],
      ["", "não pode ser vazio"],
      ["  ", "não pode ser vazio"],
    ]) {
      assert.deepEqual(issuesOf({ message: "oi", conversationId }), [{ path: "conversationId", message }]);
    }
  });

  it("userId: texto de 1 a 128 caracteres (008)", () => {
    for (const [userId, message] of [
      [null, "deve ser texto"],
      [42, "deve ser texto"],
      ["", "não pode ser vazio"],
      ["  ", "não pode ser vazio"],
      ["x".repeat(129), "até 128 caracteres"],
    ]) {
      assert.deepEqual(issuesOf({ message: "oi", userId }), [{ path: "userId", message }]);
    }
    const longest = "x".repeat(128);
    assert.equal(ChatRequest.parse({ message: "oi", userId: ` ${longest} ` }).userId, longest);
  });

  it("caminhos aninhados são unidos com ponto", () => {
    const parsed = z.object({ a: z.object({ b: z.string() }) }).safeParse({ a: { b: 1 } });
    assert.ok(!parsed.success);
    assert.equal(toIssues(parsed.error)[0]!.path, "a.b");
  });
});

describe("toHttpError", () => {
  const cases: Array<[string, unknown, number, string]> = [
    ["corpo inválido", new InvalidBodyError([{ path: "message", message: "x" }]), 400, "INVALID_BODY"],
    ["consulta inválida", new InvalidQueryError([{ path: "since", message: "x" }]), 400, "INVALID_QUERY"],
    ["JSON malformado", bodyParserError("entity.parse.failed", 400), 400, "INVALID_BODY"],
    ["corpo grande demais", bodyParserError("entity.too.large", 413), 413, "PAYLOAD_TOO_LARGE"],
    ["estratégia desconhecida", new UnknownStrategyError("foo", ["react"]), 422, "UNKNOWN_STRATEGY"],
    ["tempo esgotado", new ExecutionTimeoutError(180_000), 504, "TIMEOUT"],
    ["nenhum modelo", new ModelUnavailableError(["p/a"], []), 503, "MODEL_UNAVAILABLE"],
    ["rota inexistente", new RouteNotFoundError("GET", "/chat"), 404, "NOT_FOUND"],
    ["conversa inexistente", new ConversationNotFoundError("abc"), 404, "CONVERSATION_NOT_FOUND"],
    ["pedido inexistente", new RequestNotFoundError(), 404, "REQUEST_NOT_FOUND"],
    ["URL malformada", Object.assign(new URIError("Failed to decode param '%E0'"), { status: 400 }), 404, "REQUEST_NOT_FOUND"],
    ["URIError que não veio da URL", new URIError("URI malformed"), 500, "INTERNAL"],
    ["erro qualquer", new Error("segredo interno"), 500, "INTERNAL"],
    ["valor que não é Error", "texto solto", 500, "INTERNAL"],
  ];

  for (const [label, error, status, code] of cases) {
    it(`${label} → ${status} ${code}, num corpo válido pelo contrato`, () => {
      const result = toHttpError(error);
      assert.equal(result.status, status);
      assert.equal(result.body.error.code, code);
      assert.deepEqual(ErrorBody.parse(result.body), result.body);
    });
  }

  it("400 traz as issues; JSON malformado vira issue na raiz", () => {
    const invalid = toHttpError(new InvalidBodyError([{ path: "message", message: "x" }])).body.error;
    assert.ok(invalid.code === "INVALID_BODY");
    assert.deepEqual(invalid.issues, [{ path: "message", message: "x" }]);

    const malformed = toHttpError(bodyParserError("entity.parse.failed", 400)).body.error;
    assert.ok(malformed.code === "INVALID_BODY");
    assert.deepEqual(malformed.issues, [{ path: "", message: "JSON malformado" }]);
  });

  it("422 traz o nome recebido e as válidas", () => {
    const error = toHttpError(new UnknownStrategyError("foo", ["react", "plan-and-execute"])).body.error;
    assert.ok(error.code === "UNKNOWN_STRATEGY");
    assert.equal(error.strategy, "foo");
    assert.deepEqual(error.validStrategies, ["react", "plan-and-execute"]);
  });

  it("504 traz o limite em segundos", () => {
    const error = toHttpError(new ExecutionTimeoutError(180_000)).body.error;
    assert.ok(error.code === "TIMEOUT");
    assert.equal(error.timeoutSeconds, 180);
    assert.match(error.message, /180 s/);
  });

  it("404 diz a rota e cita as que existem", () => {
    const error = toHttpError(new RouteNotFoundError("GET", "/chat")).body.error;
    assert.equal(error.message, "Rota GET /chat não existe. Use POST /chat, GET /requests/:id ou GET /stats.");
  });

  it("404 de conversa traz o id recebido e o que fazer (007)", () => {
    assert.deepEqual(toHttpError(new ConversationNotFoundError("abc")).body, {
      error: {
        code: "CONVERSATION_NOT_FOUND",
        message: "Conversa 'abc' não existe. Envie sem conversationId para começar outra.",
        conversationId: "abc",
      },
    });
  });

  it("404 de pedido não repete o id: inexistente e malformado dão o mesmo corpo (015)", () => {
    const expected = { error: { code: "REQUEST_NOT_FOUND", message: "Pedido não encontrado." } };
    assert.deepEqual(toHttpError(new RequestNotFoundError()).body, expected);
    const malformed = Object.assign(new URIError("Failed to decode param '%E0'"), { status: 400 });
    assert.deepEqual(toHttpError(malformed).body, expected);
  });

  it("requestId acompanha o erro, e é dispensável (015)", () => {
    const { body } = toHttpError(new ExecutionTimeoutError(1000));
    assert.deepEqual(ErrorBody.parse({ requestId: "r1", ...body }), { requestId: "r1", ...body });
    assert.ok(!("requestId" in body));
    assert.ok(!ErrorBody.safeParse({ requestId: "", ...body }).success);
  });

  it("500 não vaza mensagem nem pilha do erro original", () => {
    const original = new Error("senha=hunter2 em db.ts:42");
    const body = JSON.stringify(toHttpError(original).body);
    assert.doesNotMatch(body, /hunter2|db\.ts|at /);
    assert.equal(toHttpError(original).body.error.message, "Erro interno. Tente de novo.");
  });

  it("ZodError da validação da resposta é 500, não 400", () => {
    const parsed = z.object({ answer: z.string() }).safeParse({});
    assert.ok(!parsed.success);
    assert.equal(toHttpError(parsed.error).status, 500);
  });
});

describe("MODEL_UNAVAILABLE (014)", () => {
  it("leva os modelos tentados e as ferramentas executadas, com a mensagem do contrato", () => {
    assert.deepEqual(toHttpError(new ModelUnavailableError(["p/a", "p/b"], ["list_alerts", "open_incident"])), {
      status: 503,
      body: {
        error: {
          code: "MODEL_UNAVAILABLE",
          message: "Nenhum modelo respondeu (p/a, p/b). Tente de novo em instantes.",
          models: ["p/a", "p/b"],
          toolsExecuted: ["list_alerts", "open_incident"],
        },
      },
    });
  });

  it("o contrato recusa models vazio", () => {
    const error = { code: "MODEL_UNAVAILABLE", message: "x", models: ["p/a"], toolsExecuted: [] };
    assert.ok(ErrorBody.safeParse({ error }).success);
    assert.ok(!ErrorBody.safeParse({ error: { ...error, models: [] } }).success);
  });
});
