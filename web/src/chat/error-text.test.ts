// Cada linha de contracts/web-ui.md "Erros" (SC-004).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ApiFailure, Failure } from "../api/client.ts";
import { describeFailure } from "./error-text.ts";

const PAGE = "http://localhost:5173";
const api = (code: string, over: Partial<ApiFailure> = {}): Failure => ({ kind: "api", status: 500, code, message: `da API: ${code}`, ...over });
const about = (failure: Failure) => describeFailure(failure, { origin: PAGE, decision: null });
const textOf = (failure: Failure) => {
  const { title, details } = about(failure);
  return [title, ...details].join("\n");
};

describe("describeFailure", () => {
  it("corpo ou consulta inválidos: cada issue com o seu campo; sem campo, vale para o pedido inteiro", () => {
    for (const code of ["INVALID_BODY", "INVALID_QUERY"]) {
      const failure = api(code, { issues: [{ path: "message", message: "até 4000 caracteres" }, { path: "", message: "JSON malformado" }] });
      assert.deepEqual(about(failure).details, ["message: até 4000 caracteres", "JSON malformado"]);
      assert.ok(about(failure).actions.includes("edit"));
    }
  });

  it("mensagem longa demais: diz o limite", () => {
    assert.match(textOf(api("PAYLOAD_TOO_LARGE")), /4000 caracteres/);
  });

  it("conversa desconhecida: oferece começar outra com a mesma mensagem", () => {
    assert.deepEqual(about(api("CONVERSATION_NOT_FOUND")).actions, ["restart"]);
  });

  it("sem modelo: lista o que já foi executado, ou diz que nada foi", () => {
    const done = api("MODEL_UNAVAILABLE", { toolsExecuted: ["list_alerts", "open_incident"] });
    assert.match(textOf(done), /list_alerts, open_incident/);
    assert.match(textOf(api("MODEL_UNAVAILABLE", { toolsExecuted: [] })), /Nenhuma ação foi executada/);
    assert.doesNotMatch(textOf(api("MODEL_UNAVAILABLE")), /Nenhuma ação/, "sem a lista, não afirma nada");
    assert.deepEqual(about(done).actions, ["reasoning", "edit"]);
  });

  it("prazo e erro interno: ações podem ter sido executadas, e o raciocínio mostra quais", () => {
    assert.match(textOf(api("TIMEOUT", { timeoutSeconds: 180 })), /180 s/);
    for (const code of ["TIMEOUT", "INTERNAL"]) {
      assert.match(textOf(api(code)), /pode ter sido executad/);
      assert.equal(about(api(code)).actions[0], "reasoning");
    }
  });

  it("sem resposta: a URL, a dúvida, as três causas e a origem da página", () => {
    const text = textOf({ kind: "unreachable", url: "http://127.0.0.1:3000" });
    for (const part of [/http:\/\/127\.0\.0\.1:3000/, /não dá para saber/i, /no ar/, /OPSPILOT_CORS_ORIGINS/, /http:\/\/localhost:5173/, /rede local/]) {
      assert.match(text, part);
    }
    assert.equal(about({ kind: "unreachable", url: "u" }).actions[0], "settings");
  });

  it("outro serviço no endereço", () => {
    const failure: Failure = { kind: "unexpected", status: 200, url: "http://outro" };
    assert.match(textOf(failure), /http:\/\/outro/);
    assert.equal(about(failure).actions[0], "settings");
  });

  it("código que a tela não conhece: a mensagem da API", () => {
    assert.match(textOf(api("NOVO")), /da API: NOVO/);
    assert.deepEqual(about(api("NOVO", { status: 500 })).actions, ["reasoning", "edit"], "um 5xx tem registro");
    assert.deepEqual(about(api("NOVO", { status: 422 })).actions, ["edit"]);
  });

  it("cada situação tem um título próprio", () => {
    const failures = [
      ...["INVALID_BODY", "PAYLOAD_TOO_LARGE", "CONVERSATION_NOT_FOUND", "MODEL_UNAVAILABLE", "TIMEOUT", "INTERNAL", "NOVO"].map((c) => api(c)),
      { kind: "unreachable", url: "u" } as const,
      { kind: "unexpected", status: 200, url: "u" } as const,
    ];
    assert.equal(new Set(failures.map((f) => about(f).title)).size, failures.length);
  });
});

describe("describeFailure de uma decisão", () => {
  const failures: Failure[] = [
    api("TIMEOUT", { timeoutSeconds: 180 }),
    api("INTERNAL"),
    api("MODEL_UNAVAILABLE", { toolsExecuted: [] }),
    api("MODEL_UNAVAILABLE"),
    api("NOVO"),
    { kind: "unreachable", url: "http://api" },
    { kind: "unexpected", status: 200, url: "http://api" },
  ];
  const after = (failure: Failure, decision: "approve" | "deny") => {
    const { title, details } = describeFailure(failure, { origin: PAGE, decision });
    return [title, ...details].join("\n");
  };

  it("ao negar: a negativa não foi confirmada, nada é executado sem aprovação, e nenhum texto levanta a dúvida", () => {
    for (const failure of failures) {
      const text = after(failure, "deny");
      assert.match(text, /negativa não foi confirmada/i);
      assert.match(text, /Nada é executado sem aprovação/);
      assert.doesNotMatch(text, /pode ter sido|não dá para saber/i);
    }
  });

  it("ao aprovar: a ação pode ter sido executada; nada sugere repetir", () => {
    for (const failure of failures) {
      const text = after(failure, "approve");
      assert.match(text, /pode ter sido executada/);
      assert.doesNotMatch(text, /Tente de novo|Nenhuma ação foi executada/);
    }
  });
});
