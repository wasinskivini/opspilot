import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  IncidentAlreadyResolvedError,
  ServiceNotFoundError,
} from "./errors.ts";
import {
  assertServiceExists,
  formatIncidentId,
  newIncident,
  parseIncidentId,
  resolveIncidentRecord,
} from "./incidents.ts";

const OPENED = new Date("2026-11-25T09:00:00.000Z");
const RESOLVED = new Date("2026-11-25T09:30:00.000Z");

describe("formatIncidentId / parseIncidentId", () => {
  it("formata com 3 dígitos", () => {
    assert.equal(formatIncidentId(1), "INC-001");
    assert.equal(formatIncidentId(42), "INC-042");
    assert.equal(formatIncidentId(1234), "INC-1234");
  });

  it("lê o número do id", () => {
    assert.equal(parseIncidentId("INC-007"), 7);
    assert.equal(parseIncidentId("INC-1234"), 1234);
  });

  it("devolve null para ids fora do formato", () => {
    assert.equal(parseIncidentId("INC-7"), null);
    assert.equal(parseIncidentId("ALT-001"), null);
    assert.equal(parseIncidentId("foo"), null);
  });
});

describe("assertServiceExists", () => {
  it("aceita serviço existente", () => {
    assert.doesNotThrow(() => assertServiceExists(["auth", "payments"], "auth"));
  });

  it("lança ServiceNotFoundError para serviço inexistente", () => {
    assert.throws(
      () => assertServiceExists(["payments", "auth"], "xyz"),
      (e: unknown) =>
        e instanceof ServiceNotFoundError &&
        e.code === "SERVICE_NOT_FOUND" &&
        e.message === "Serviço 'xyz' não existe. Serviços existentes: auth, payments",
    );
  });
});

describe("newIncident", () => {
  it("nasce open, com openedAt do relógio, resolvedAt e summary null", () => {
    const incident = newIncident(
      { title: "Checkout lento", service: "checkout-api", severity: "critical" },
      1,
      OPENED,
    );
    assert.deepEqual(incident, {
      id: "INC-001",
      title: "Checkout lento",
      service: "checkout-api",
      severity: "critical",
      status: "open",
      openedAt: "2026-11-25T09:00:00.000Z",
      resolvedAt: null,
      summary: null,
    });
  });
});

describe("resolveIncidentRecord", () => {
  const open = newIncident({ title: "Erro 5xx", service: "payments", severity: "high" }, 2, OPENED);

  it("open → resolved preenche resolvedAt sem mutar o original", () => {
    const resolved = resolveIncidentRecord(open, RESOLVED);
    assert.equal(resolved.status, "resolved");
    assert.equal(resolved.resolvedAt, "2026-11-25T09:30:00.000Z");
    assert.equal(resolved.summary, null);
    assert.equal(open.status, "open");
    assert.equal(open.resolvedAt, null);
  });

  it("com resumo, grava o summary; sem resumo, summary fica null", () => {
    assert.equal(resolveIncidentRecord(open, RESOLVED, "Rollback do deploy 42").summary, "Rollback do deploy 42");
    assert.equal(resolveIncidentRecord(open, RESOLVED).summary, null);
    assert.equal(open.summary, null);
  });

  it("resolver de novo lança IncidentAlreadyResolvedError e não toca no original", () => {
    const resolved = resolveIncidentRecord(open, RESOLVED, "primeiro resumo");
    assert.throws(() => resolveIncidentRecord(resolved, new Date("2026-11-25T10:00:00.000Z"), "outro"), IncidentAlreadyResolvedError);
    assert.equal(resolved.summary, "primeiro resumo");
    assert.equal(resolved.resolvedAt, "2026-11-25T09:30:00.000Z");
  });

  it("resolver de novo lança IncidentAlreadyResolvedError", () => {
    const resolved = resolveIncidentRecord(open, RESOLVED);
    assert.throws(
      () => resolveIncidentRecord(resolved, RESOLVED),
      (e: unknown) =>
        e instanceof IncidentAlreadyResolvedError && e.code === "INCIDENT_ALREADY_RESOLVED",
    );
  });
});
