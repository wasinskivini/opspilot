import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { apiUrlWarning, parseApiUrl } from "./api-url.ts";

describe("parseApiUrl", () => {
  it("aceita http e https, com porta e caminho, e retira espaços e a barra final", () => {
    const cases = [
      ["http://127.0.0.1:3000", "http://127.0.0.1:3000"],
      ["  http://localhost:3001/ ", "http://localhost:3001"],
      ["https://API.exemplo.com/opspilot/", "https://api.exemplo.com/opspilot"],
      ["http://[::1]:3000", "http://[::1]:3000"],
    ] as const;
    for (const [raw, url] of cases) assert.deepEqual(parseApiUrl(raw), { ok: true, url });
  });

  it("recusa o resto, e diz o que falta", () => {
    const cases = [
      ["", /Informe/],
      ["127.0.0.1:3000", /http:\/\/ ou https:\/\//],
      ["localhost:3000", /http:\/\/ ou https:\/\//],
      ["ftp://exemplo.com", /http:\/\/ ou https:\/\//],
      ["javascript:alert(1)", /http:\/\/ ou https:\/\//],
      ["http://", /endereço/],
      ["http://a b", /endereço/],
      ["http://ana:segredo@exemplo.com", /usuário/],
      ["http://exemplo.com?x=1", /parâmetros/],
      ["http://exemplo.com#x", /parâmetros/],
    ] as const;
    for (const [raw, problem] of cases) {
      const parsed = parseApiUrl(raw);
      assert.ok(!parsed.ok, raw);
      assert.match(parsed.problem, problem, raw);
    }
  });
});

describe("apiUrlWarning", () => {
  it("página em HTTPS e API em HTTP local: o navegador pode pedir permissão ou bloquear", () => {
    for (const url of ["http://localhost:3000", "http://127.0.0.1:3000", "http://127.9.9.9", "http://[::1]:3000"]) {
      assert.match(apiUrlWarning("https:", url)!, /pedir permissão.*Safari/, url);
    }
  });

  it("página em HTTPS e API em HTTP em outro endereço: vai bloquear", () => {
    for (const url of ["http://192.168.0.10:3000", "http://exemplo.com", "http://localhost.exemplo.com", "http://127.exemplo.com"]) {
      assert.match(apiUrlWarning("https:", url)!, /vai bloquear.*HTTPS/, url);
    }
  });

  it("sem mistura, sem aviso", () => {
    assert.equal(apiUrlWarning("https:", "https://exemplo.com"), null);
    assert.equal(apiUrlWarning("http:", "http://192.168.0.10:3000"), null);
  });
});
