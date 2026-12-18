import assert from "node:assert/strict";
import { timingSafeEqual } from "node:crypto";
import { describe, it } from "node:test";
import type { A2aClient } from "../../config/env.ts";
import { authenticate } from "./auth.ts";

const DEPLOY: A2aClient = { name: "deploy", permission: "read", key: "d".repeat(32) };
const ORQ: A2aClient = { name: "orquestrador", permission: "write", key: "o".repeat(40) };
const CLIENTS = [DEPLOY, ORQ];

describe("authenticate (021, research R4)", () => {
  it("a chave certa devolve o cliente dela", () => {
    assert.equal(authenticate(`Bearer ${DEPLOY.key}`, CLIENTS), DEPLOY);
    assert.equal(authenticate(`Bearer ${ORQ.key}`, CLIENTS), ORQ);
    assert.equal(authenticate(`bearer ${ORQ.key}`, CLIENTS), ORQ); // o esquema não diferencia maiúsculas
  });

  it("sem cabeçalho, outro esquema, Bearer vazio ou chave diferente: null", () => {
    for (const header of [
      undefined,
      "",
      `Basic ${DEPLOY.key}`,
      "Bearer",
      "Bearer ",
      `Bearer ${DEPLOY.key.slice(1)}`,
      `Bearer ${DEPLOY.key}x`,
      `Bearer ${"d".repeat(31)}e`,
      `Bearer ${DEPLOY.key} ${DEPLOY.key}`,
      DEPLOY.key,
    ]) {
      assert.equal(authenticate(header, CLIENTS), null, String(header));
    }
  });

  it("compara com todos os clientes, sem parar no primeiro que confere", () => {
    let calls = 0;
    const counting = (a: Uint8Array, b: Uint8Array) => {
      calls++;
      return timingSafeEqual(a, b);
    };
    assert.equal(authenticate(`Bearer ${DEPLOY.key}`, CLIENTS, counting), DEPLOY);
    assert.equal(calls, CLIENTS.length);
    calls = 0;
    assert.equal(authenticate("Bearer errada-errada-errada-errada-errada", CLIENTS, counting), null);
    assert.equal(calls, CLIENTS.length);
  });

  it("sem clientes: ninguém entra", () => {
    assert.equal(authenticate(`Bearer ${DEPLOY.key}`, []), null);
  });
});
