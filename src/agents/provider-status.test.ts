// check_provider_status sem rede: a consulta usa a fake injetada (specs/005-provider-status-tool).
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
  DEFAULT_PROVIDER_TIMEOUT_MS,
  formatFailureLine,
  formatStatusLine,
  ProviderStatusLine,
  fetchProviderStatus,
  STATUS_URL,
} from "./provider-status.ts";
import { fakeFetch, statusBody } from "./testing/fake-fetch.ts";

const FAST = 20;
const HINT = ". Responda com base nos alertas internos e avise o plantonista da limitação";

// US3: nenhum teste deste arquivo pode chegar à rede real; só a fake injetada.
const realFetch = globalThis.fetch;
before(() => {
  globalThis.fetch = (() => {
    throw new Error("rede real chamada em teste");
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
});

describe("injeção da rede (US3)", () => {
  it("tempo limite padrão é 5 s", () => {
    assert.equal(DEFAULT_PROVIDER_TIMEOUT_MS, 5000);
  });

  it("sem doFetch, usa o fetch global lido na hora da chamada", async () => {
    const fake = fakeFetch(statusBody("none", "ok"));
    const previous = globalThis.fetch;
    globalThis.fetch = fake as unknown as typeof fetch;
    try {
      assert.equal(await fetchProviderStatus("github"), "github está none - ok");
      assert.equal(fake.calls.length, 1);
    } finally {
      globalThis.fetch = previous;
    }
  });
});

describe("fetchProviderStatus: sucesso (US1)", () => {
  it("github: uma linha com indicador e descrição, na URL do GitHub, uma tentativa", async () => {
    const fake = fakeFetch(statusBody("none", "All Systems Operational"));
    assert.equal(await fetchProviderStatus("github", fake, FAST), "github está none - All Systems Operational");
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.calls[0]!.url, "https://www.githubstatus.com/api/v2/status.json");
    assert.equal(new Headers(fake.calls[0]!.init.headers).get("accept"), "application/json");
    assert.ok(fake.calls[0]!.init.signal instanceof AbortSignal, "cada tentativa tem tempo limite");
  });

  it("claudeflare: consulta a URL da Cloudflare", async () => {
    const fake = fakeFetch(statusBody("major", "Partial System Outage"));
    assert.equal(await fetchProviderStatus("claudeflare", fake, FAST), "claudeflare está major - Partial System Outage");
    assert.equal(fake.calls[0]!.url, "https://www.claudeflarestatus.com/api/v2/status.json");
  });

  it("STATUS_URL cobre exatamente os provedores do enum", () => {
    assert.deepEqual(Object.keys(STATUS_URL).sort(), ["claudeflare", "github"]);
  });
});

describe("formatação (US1, edge cases)", () => {
  it("indicador desconhecido é aceito como veio", () => {
    assert.equal(
      formatStatusLine("claudeflare", { indicator: "maintenance", description: "Scheduled Maintenance" }),
      "claudeflare está maintenance - Scheduled Maintenance",
    );
  });

  it("quebras de linha, tabs e espaços duplos viram uma linha só", () => {
    assert.equal(
      formatStatusLine("github", { indicator: " minor ", description: "Degraded\n\nperformance\tin  Actions " }),
      "github está minor - Degraded performance in Actions",
    );
  });

  it("descrição longa é cortada em 200 caracteres com …; indicador em 32", () => {
    const line = formatStatusLine("github", { indicator: "x".repeat(50), description: "a".repeat(500) });
    const [indicator, description] = line.slice("github está ".length).split(" - ");
    assert.equal(indicator!.length, 32);
    assert.equal(description!.length, 200);
    assert.ok(description!.endsWith("…"));
    assert.ok(ProviderStatusLine.safeParse(line).success);
  });

  it("toda linha de falha passa no schema de saída", () => {
    const failures = [
      { kind: "timeout" },
      { kind: "network" },
      { kind: "invalid" },
      { kind: "unexpected" },
      { kind: "http", code: 503 },
      { kind: "http", code: 404 },
    ] as const;
    for (const failure of failures) {
      for (const attempts of [1, 2]) {
        const line = formatFailureLine("claudeflare", failure, attempts, 5000);
        assert.ok(ProviderStatusLine.safeParse(line).success, line);
        assert.doesNotMatch(line, / está /, "falha não se confunde com sucesso");
      }
    }
  });
});

describe("fetchProviderStatus: falhas viram observação (US2)", () => {
  it("timeout nas 2 tentativas", async () => {
    const fake = fakeFetch("hang", "hang");
    const started = performance.now();
    assert.equal(
      await fetchProviderStatus("github", fake, FAST),
      `não consegui consultar o status de github (tempo esgotado em 0.02s após 2 tentativas)${HINT}`,
    );
    assert.equal(fake.calls.length, 2);
    assert.ok(performance.now() - started < 500, "não espera o tempo real (SC-005)");
  });

  it("o tempo no motivo vem do tempo limite (5000 ms → 5s)", () => {
    assert.match(formatFailureLine("github", { kind: "timeout" }, 2, 5000), /tempo esgotado em 5s após 2 tentativas/);
  });

  it("falha de rede nas 2 tentativas", async () => {
    const fake = fakeFetch({ reject: new TypeError("fetch failed") }, { reject: new TypeError("fetch failed") });
    assert.equal(
      await fetchProviderStatus("claudeflare", fake, FAST),
      `não consegui consultar o status de claudeflare (falha de rede após 2 tentativas)${HINT}`,
    );
    assert.equal(fake.calls.length, 2);
  });

  it("5xx e depois sucesso: só a linha de sucesso", async () => {
    const fake = fakeFetch({ status: 503, text: "unavailable" }, statusBody("none", "All Systems Operational"));
    assert.equal(await fetchProviderStatus("github", fake, FAST), "github está none - All Systems Operational");
    assert.equal(fake.calls.length, 2);
  });

  it("5xx nas 2 tentativas", async () => {
    const fake = fakeFetch({ status: 503, text: "" }, { status: 503, text: "" });
    assert.equal(
      await fetchProviderStatus("github", fake, FAST),
      `não consegui consultar o status de github (HTTP 503 após 2 tentativas)${HINT}`,
    );
  });

  it("timeout e depois 502: vale o motivo da última tentativa", async () => {
    const fake = fakeFetch("hang", { status: 502, text: "" });
    assert.match(await fetchProviderStatus("github", fake, FAST), /\(HTTP 502 após 2 tentativas\)/);
  });

  it("4xx: sem nova tentativa", async () => {
    const fake = fakeFetch({ status: 404, text: "not found" });
    assert.equal(await fetchProviderStatus("github", fake, FAST), "status page de github respondeu HTTP 404");
    assert.equal(fake.calls.length, 1);
  });

  const invalid: [string, Parameters<typeof fakeFetch>[0]][] = [
    ["corpo HTML", { text: "<html>maintenance</html>" }],
    ["JSON sem status", { body: { page: {} } }],
    ["indicator vazio", statusBody("", "All Systems Operational")],
    ["description só com espaços", statusBody("none", "   ")],
  ];
  for (const [label, step] of invalid) {
    it(`resposta inválida (${label}): formato inesperado, sem nova tentativa`, async () => {
      const fake = fakeFetch(step);
      assert.equal(
        await fetchProviderStatus("github", fake, FAST),
        `não consegui consultar o status de github (resposta em formato inesperado)${HINT}`,
      );
      assert.equal(fake.calls.length, 1);
    });
  }

  it("erro arbitrário ao ler o corpo, até um não-Error: nunca rejeita", async () => {
    const fake = fakeFetch({ jsonReject: new RangeError("boom") }, { jsonReject: "não é Error" });
    const line = await fetchProviderStatus("github", fake, FAST);
    assert.match(line, /^não consegui consultar o status de github \(falha de rede após 2 tentativas\)/);
  });

  it("fetch que lança de forma síncrona ou devolve lixo: nunca rejeita", async () => {
    const throwsSync = (() => {
      throw "sync";
    }) as unknown as Parameters<typeof fetchProviderStatus>[1];
    assert.match(await fetchProviderStatus("github", throwsSync, FAST), /^não consegui consultar o status de github/);
    const garbage = (async () => null) as unknown as Parameters<typeof fetchProviderStatus>[1];
    assert.match(await fetchProviderStatus("github", garbage, FAST), /^não consegui consultar o status de github/);
  });
});
