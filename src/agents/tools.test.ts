// Ferramentas sobre uma base SQLite :memory: nova a cada teste (FR-027): mesmo caminho de dados
// do servidor, sem tocar em data/.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { StructuredToolInterface } from "@langchain/core/tools";
import { z } from "zod";
import { SEED } from "../store/seed-data.ts";
import { SqliteOpsStore } from "../store/sqlite-ops-store.ts";
import { fakeFetch, statusBody } from "./testing/fake-fetch.ts";
import { createTools, WRITE_TOOL_NAMES } from "./tools.ts";

const NOW = () => new Date("2026-11-25T09:00:00.000Z");

let tools: Record<string, StructuredToolInterface>;

async function call(name: string, args: Record<string, unknown>): Promise<any> {
  const out = await tools[name]!.invoke(args);
  assert.equal(typeof out, "string", "a ferramenta devolve JSON em string");
  return JSON.parse(out as string);
}

let store: SqliteOpsStore;

beforeEach(() => {
  store = new SqliteOpsStore(":memory:", { now: NOW });
  tools = Object.fromEntries(createTools(store).map((t) => [t.name, t]));
});

afterEach(() => {
  store.close();
});

describe("createTools", () => {
  it("expõe as 7 ferramentas do contrato", () => {
    assert.deepEqual(Object.keys(tools).sort(), [
      "check_provider_status",
      "consultar_runbook",
      "list_alerts",
      "list_incidents",
      "list_services",
      "open_incident",
      "resolve_incident",
    ]);
  });
});

describe("list_services", () => {
  it("devolve o nome exato e o tier de cada serviço, ordenados por nome", async () => {
    assert.deepEqual(await call("list_services", {}), {
      services: [
        { name: "auth", tier: "high" },
        { name: "checkout-api", tier: "critical" },
        { name: "notifications", tier: "standard" },
        { name: "payments", tier: "critical" },
        { name: "search", tier: "standard" },
      ],
    });
  });
});

describe("list_alerts", () => {
  it("filtra por status e devolve { alerts }", async () => {
    const out = await call("list_alerts", { status: "firing" });
    assert.deepEqual(
      out.alerts.map((a: { id: string }) => a.id),
      ["ALT-001", "ALT-002", "ALT-003"],
    );
  });

  it("sem status ou com status all devolve todos", async () => {
    assert.equal((await call("list_alerts", {})).alerts.length, 6);
    assert.equal((await call("list_alerts", { status: "all" })).alerts.length, 6);
  });

  it("status inválido é rejeitado pelo schema", async () => {
    await assert.rejects(tools.list_alerts!.invoke({ status: "bogus" }));
  });
});

describe("open_incident", () => {
  it("cria incidente open e devolve { incident }", async () => {
    const out = await call("open_incident", {
      title: "Checkout lento",
      service: "checkout-api",
      severity: "critical",
    });
    assert.deepEqual(out, {
      incident: {
        id: "INC-001",
        title: "Checkout lento",
        service: "checkout-api",
        severity: "critical",
        status: "open",
        openedAt: "2026-11-25T09:00:00.000Z",
        resolvedAt: null,
        summary: null,
      },
    });
  });

  it("serviço inexistente vira { error } sem lançar", async () => {
    const out = await call("open_incident", { title: "x", service: "xyz", severity: "low" });
    assert.deepEqual(out, {
      error: { code: "SERVICE_NOT_FOUND", message: "Serviço 'xyz' não existe. Serviços existentes: auth, checkout-api, notifications, payments, search" },
    });
  });

  it("severidade fora da lista é rejeitada pelo schema", async () => {
    await assert.rejects(
      tools.open_incident!.invoke({ title: "x", service: "auth", severity: "urgent" }),
    );
  });
});

describe("resolve_incident", () => {
  it("resolve um incidente aberto", async () => {
    await call("open_incident", { title: "Login", service: "auth", severity: "medium" });
    const out = await call("resolve_incident", { id: "INC-001" });
    assert.equal(out.incident.status, "resolved");
    assert.equal(out.incident.resolvedAt, "2026-11-25T09:00:00.000Z");
  });

  it("id inexistente e incidente já resolvido viram { error }", async () => {
    assert.equal((await call("resolve_incident", { id: "INC-404" })).error.code, "INCIDENT_NOT_FOUND");
    await call("open_incident", { title: "Login", service: "auth", severity: "medium" });
    await call("resolve_incident", { id: "INC-001" });
    assert.equal(
      (await call("resolve_incident", { id: "INC-001" })).error.code,
      "INCIDENT_ALREADY_RESOLVED",
    );
  });
});

describe("resolve_incident com summary", () => {
  it("grava o resumo da resolução", async () => {
    await call("open_incident", { title: "Erros 5xx", service: "payments", severity: "high" });
    const out = await call("resolve_incident", { id: "INC-001", summary: "Failover para o gateway secundário" });
    assert.equal(out.incident.status, "resolved");
    assert.equal(out.incident.summary, "Failover para o gateway secundário");
  });

  it("sem summary, fica null; summary vazio é rejeitado pelo schema", async () => {
    await call("open_incident", { title: "Login", service: "auth", severity: "medium" });
    await assert.rejects(tools.resolve_incident!.invoke({ id: "INC-001", summary: "" }));
    assert.equal((await call("resolve_incident", { id: "INC-001" })).incident.summary, null);
  });
});

describe("list_incidents", () => {
  async function oneOpenOneResolved(): Promise<void> {
    await call("open_incident", { title: "Checkout lento", service: "checkout-api", severity: "critical" });
    await call("open_incident", { title: "Erros 5xx", service: "payments", severity: "high" });
    await call("resolve_incident", { id: "INC-001" });
  }
  const ids = (out: { incidents: Array<{ id: string }> }) => out.incidents.map((i) => i.id);

  it("sem status, devolve só os abertos", async () => {
    await oneOpenOneResolved();
    assert.deepEqual(ids(await call("list_incidents", {})), ["INC-002"]);
    assert.deepEqual(ids(await call("list_incidents", { status: "open" })), ["INC-002"]);
  });

  it("resolved e all", async () => {
    await oneOpenOneResolved();
    assert.deepEqual(ids(await call("list_incidents", { status: "resolved" })), ["INC-001"]);
    assert.deepEqual(ids(await call("list_incidents", { status: "all" })), ["INC-001", "INC-002"]);
  });

  it("sem incidentes, lista vazia (não é erro)", async () => {
    assert.deepEqual(await call("list_incidents", {}), { incidents: [] });
  });

  it("status inválido é rejeitado pelo schema", async () => {
    await assert.rejects(tools.list_incidents!.invoke({ status: "mitigated" }));
  });
});

describe("consultar_runbook", () => {
  it("devolve o runbook do serviço", async () => {
    assert.deepEqual(await call("consultar_runbook", { service: "payments" }), {
      runbook: SEED.runbooks.find((r) => r.service === "payments"),
    });
  });

  it("serviço sem runbook vira { error: RUNBOOK_NOT_FOUND } sem lançar", async () => {
    assert.deepEqual(await call("consultar_runbook", { service: "search" }), {
      error: {
        code: "RUNBOOK_NOT_FOUND",
        message: "Serviço 'search' não tem runbook. Serviços com runbook: auth, checkout-api, payments",
      },
    });
  });

  it("nome aproximado vira SERVICE_NOT_FOUND com os nomes válidos", async () => {
    const out = await call("consultar_runbook", { service: "checkout" });
    assert.equal(out.error.code, "SERVICE_NOT_FOUND");
    assert.match(out.error.message, /checkout-api/);
  });
});

describe("check_provider_status (specs/005-provider-status-tool/contracts/tools.md)", () => {
  function withFetch(...steps: Parameters<typeof fakeFetch>) {
    const fake = fakeFetch(...steps);
    const byName = Object.fromEntries(
      createTools(store, { fetch: fake, providerTimeoutMs: 20 }).map((t) => [t.name, t]),
    );
    return { fake, tool: byName.check_provider_status! };
  }

  it("sem provider consulta o GitHub (padrão)", async () => {
    const { fake, tool } = withFetch(statusBody("none", "All Systems Operational"));
    assert.equal(await tool.invoke({}), "github está none - All Systems Operational");
    assert.equal(fake.calls[0]!.url, "https://www.githubstatus.com/api/v2/status.json");
  });

  it("provider claudeflare consulta a Cloudflare", async () => {
    const { fake, tool } = withFetch(statusBody("minor", "Partially Degraded Service"));
    assert.equal(await tool.invoke({ provider: "claudeflare" }), "claudeflare está minor - Partially Degraded Service");
    assert.equal(fake.calls[0]!.url, "https://www.claudeflarestatus.com/api/v2/status.json");
  });

  it("provider fora do domínio é recusado pelo schema, sem consulta", async () => {
    const { fake, tool } = withFetch();
    await assert.rejects(tool.invoke({ provider: "aws" }));
    assert.equal(fake.calls.length, 0);
  });

  it("usa só a rede injetada, nunca o fetch global (FR-013)", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (() => {
      throw new Error("rede real chamada em teste");
    }) as typeof fetch;
    try {
      const { fake, tool } = withFetch(statusBody("none", "All Systems Operational"));
      assert.equal(await tool.invoke({}), "github está none - All Systems Operational");
      assert.equal(fake.calls.length, 1);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("sem deps, lê o fetch global só na chamada (não no carregamento)", async () => {
    const realFetch = globalThis.fetch;
    const tool = createTools(store).find((t) => t.name === "check_provider_status")!;
    const fake = fakeFetch(statusBody("minor", "Degraded"));
    globalThis.fetch = fake as unknown as typeof fetch;
    try {
      assert.equal(await tool.invoke({}), "github está minor - Degraded");
      assert.equal(fake.calls.length, 1);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("falha nas 2 tentativas vira uma linha legível, sem lançar", async () => {
    const { fake, tool } = withFetch("hang", { reject: new TypeError("fetch failed") });
    const out = await tool.invoke({ provider: "github" });
    assert.equal(typeof out, "string");
    assert.match(out as string, /^não consegui consultar o status de github \(falha de rede após 2 tentativas\)\. /);
    assert.doesNotMatch(out as string, /[\r\n]/);
    assert.equal(fake.calls.length, 2);
  });
});

describe("as 6 regras de descrição (specs/005-provider-status-tool/contracts/tools.md)", () => {
  const NAMES = [
    "check_provider_status",
    "consultar_runbook",
    "list_alerts",
    "list_incidents",
    "list_services",
    "open_incident",
    "resolve_incident",
  ];
  const CLOSED_DOMAIN_FIELDS = ["status", "severity", "tier", "provider"];

  /** Tira optional/default/nullable até chegar ao schema de verdade. */
  function unwrap(schema: z.ZodType): z.ZodType {
    let current = schema;
    while ("innerType" in current.def) current = current.def.innerType as z.ZodType;
    return current;
  }

  function shapeOf(t: StructuredToolInterface): Record<string, z.ZodType> {
    const schema = t.schema as unknown;
    assert.ok(schema instanceof z.ZodObject, `${t.name}: o schema deve ser um z.object`);
    return schema.shape as Record<string, z.ZodType>;
  }

  it("1. nomes estáveis em snake_case: exatamente os 7 do contrato", () => {
    assert.deepEqual(Object.keys(tools).sort(), NAMES);
    for (const name of NAMES) assert.match(name, /^[a-z]+(_[a-z]+)*$/);
  });

  for (const name of NAMES) {
    describe(name, () => {
      const description = () => tools[name]!.description;

      it("2. diz o que faz (texto antes de 'Use quando')", () => {
        const [what] = description().split("Use quando");
        assert.ok(what!.trim().length >= 20, `descrição sem o "o quê": ${description()}`);
      });

      it("3. diz quando usar", () => {
        assert.match(description(), /Use quando /);
      });

      it("4. diz quando não usar e aponta outra ferramenta", () => {
        const d = description();
        assert.match(d, /Não use /);
        const notUse = d.slice(d.indexOf("Não use"));
        assert.ok(
          NAMES.some((other) => other !== name && notUse.includes(other)),
          `"Não use" deve apontar a ferramenta certa: ${notUse}`,
        );
      });

      it("5. todo campo de entrada tem descrição", () => {
        for (const [field, schema] of Object.entries(shapeOf(tools[name]!))) {
          assert.ok(schema.description && schema.description.trim().length > 0, `${name}.${field} sem .describe()`);
        }
      });

      it("6. domínio fechado é enum", () => {
        for (const [field, schema] of Object.entries(shapeOf(tools[name]!))) {
          if (CLOSED_DOMAIN_FIELDS.includes(field)) {
            assert.ok(unwrap(schema) instanceof z.ZodEnum, `${name}.${field} deve ser z.enum`);
          }
        }
      });
    });
  }
});

describe("WRITE_TOOL_NAMES (021, research R5)", () => {
  /** As de leitura, uma a uma. Uma ferramenta nova faz este teste falhar até ser classificada. */
  const READ_TOOL_NAMES = ["list_alerts", "list_services", "list_incidents", "consultar_runbook", "check_provider_status"];

  it("são exatamente abrir e resolver incidente", () => {
    assert.deepEqual([...WRITE_TOOL_NAMES], ["open_incident", "resolve_incident"]);
  });

  it("toda ferramenta do agente é de leitura ou de escrita, sem sobra", () => {
    const names = Object.keys(tools).sort();
    assert.deepEqual(names, [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES].sort());
  });
});
