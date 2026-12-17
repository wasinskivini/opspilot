// Os middlewares de origem num app mínimo (017, contracts/cors.md "Respostas"). A ordem no servidor fica em server.test.ts.
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import express, { type ErrorRequestHandler } from "express";
import { request, type IncomingMessage, type Server } from "node:http";
import { corsHeaders, OriginNotAllowedError, refuseOtherOrigins } from "./cors.ts";
import { toHttpError } from "./errors.ts";

const ORIGINS = ["http://localhost:5173", "https://exemplo.github.io"];

describe("origens", () => {
  let server: Server;
  let base: string;
  before(async () => {
    const app = express();
    app.use(corsHeaders(ORIGINS), refuseOtherOrigins(ORIGINS));
    app.all("/x", (_req, res) => void res.json({ ok: true }));
    const onError: ErrorRequestHandler = (error, _req, res, _next) => void res.status(toHttpError(error).status).json(toHttpError(error).body);
    app.use(onError);
    await new Promise<void>((resolve) => void (server = app.listen(0, "127.0.0.1", () => resolve())));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/x`;
  });
  after(() => new Promise((resolve) => server.close(resolve)));

  const get = (headers: Record<string, string> = {}, method = "GET") => fetch(base, { method, headers });

  it("cada origem da lista recebe a própria origem, nunca *", async () => {
    for (const origin of ORIGINS) {
      const reply = await get({ origin });
      assert.equal(reply.status, 200);
      assert.equal(reply.headers.get("access-control-allow-origin"), origin);
      assert.equal(reply.headers.get("vary"), "Origin");
    }
  });

  it("a comparação é exata: subdomínio, porta, protocolo e prefixo não passam", async () => {
    for (const origin of ["http://localhost:5174", "https://localhost:5173", "https://a.exemplo.github.io", "https://exemplo.github.io.mau.example", "null"]) {
      const reply = await get({ origin });
      assert.equal(reply.status, 403, origin);
      assert.equal(reply.headers.get("access-control-allow-origin"), null);
    }
  });

  it("sem Origin, passa, e a conexão continua reaproveitável", async () => {
    const reply = await get();
    assert.equal(reply.status, 200);
    assert.notEqual(reply.headers.get("connection"), "close");
  });

  it("a verificação prévia também fecha a conexão: é nela que o POST seguinte iria (research R10)", async () => {
    const reply = await new Promise<IncomingMessage>((resolve, reject) => {
      const headers = { origin: ORIGINS[0]!, "access-control-request-method": "POST" };
      request(base, { method: "OPTIONS", headers }, resolve).on("error", reject).end();
    });
    reply.resume();
    assert.deepEqual([reply.statusCode, reply.headers.connection], [204, "close"]);
  });

  it("um OPTIONS que não é verificação prévia segue para a rota", async () => {
    assert.equal((await get({ origin: ORIGINS[0]! }, "OPTIONS")).status, 200);
  });

  it("a recusa vira 403 com código próprio, e não repete a origem", () => {
    assert.deepEqual(toHttpError(new OriginNotAllowedError()), {
      status: 403,
      body: { error: { code: "ORIGIN_NOT_ALLOWED", message: "Origem não permitida." } },
    });
  });
});
