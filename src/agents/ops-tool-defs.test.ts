// Definições compartilhadas entre o agente e o servidor MCP (specs/006-mcp-server/data-model.md):
// operações sobre uma base SQLite :memory: nova a cada teste, runOp/opText e descrições em partes.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { z } from "zod";
import { ServiceNotFoundError } from "../domain/errors.ts";
import { SqliteOpsStore } from "../store/sqlite-ops-store.ts";
import {
  describeTool,
  DESCRIPTIONS,
  IncidentOutput,
  listAlertsOp,
  openIncidentOp,
  opText,
  resolveIncidentOp,
  runOp,
  SHARED_TOOL_NAMES,
} from "./ops-tool-defs.ts";

const NOW = () => new Date("2026-12-09T09:00:00.000Z");

let store: SqliteOpsStore;

beforeEach(() => {
  store = new SqliteOpsStore(":memory:", { now: NOW });
});

afterEach(() => {
  store.close();
});

const CHECKOUT = { title: "Checkout lento", service: "checkout-api", severity: "high" } as const;

describe("runOp / opText", () => {
  it("sucesso: valida pelo schema de saída e devolve { ok: true, data }", async () => {
    const result = await runOp(z.object({ n: z.number() }), async () => ({ n: 1 }));
    assert.deepEqual(result, { ok: true, data: { n: 1 } });
    assert.equal(opText(result), '{"n":1}');
  });

  it("DomainError vira { ok: false, error: { code, message } }", async () => {
    const result = await runOp(z.object({}), async () => {
      throw new ServiceNotFoundError("x", ["a"]);
    });
    assert.equal(result.ok, false);
    assert.deepEqual(JSON.parse(opText(result)), {
      error: { code: "SERVICE_NOT_FOUND", message: "Serviço 'x' não existe. Serviços existentes: a" },
    });
  });

  it("erro que não é de domínio é relançado", async () => {
    await assert.rejects(
      runOp(z.object({}), async () => {
        throw new Error("disco cheio");
      }),
      /disco cheio/,
    );
  });

  it("saída fora do schema é relançada (nunca vira sucesso)", async () => {
    await assert.rejects(runOp(IncidentOutput, async () => ({ incident: { id: "x" } }) as never));
  });
});

describe("listAlertsOp", () => {
  it("all, firing e resolved sobre o seed", async () => {
    const count = async (status: "all" | "firing" | "resolved") => {
      const r = await listAlertsOp(store, { status });
      assert.ok(r.ok);
      return r.data.alerts.length;
    };
    assert.equal(await count("all"), 6);
    assert.equal(await count("firing"), 3);
    assert.equal(await count("resolved"), 3);
  });
});

describe("openIncidentOp", () => {
  it("serviço existente → INC-001 aberto", async () => {
    const r = await openIncidentOp(store, CHECKOUT);
    assert.ok(r.ok);
    assert.equal(r.data.incident.id, "INC-001");
    assert.equal(r.data.incident.status, "open");
  });

  it("serviço inexistente → SERVICE_NOT_FOUND", async () => {
    const r = await openIncidentOp(store, { ...CHECKOUT, service: "pagamentos" });
    assert.ok(!r.ok);
    assert.equal(r.error.code, "SERVICE_NOT_FOUND");
  });
});

describe("resolveIncidentOp", () => {
  it("com e sem summary", async () => {
    await openIncidentOp(store, CHECKOUT);
    await openIncidentOp(store, CHECKOUT);
    const withSummary = await resolveIncidentOp(store, { id: "INC-001", summary: "cache aquecido" });
    assert.ok(withSummary.ok);
    assert.equal(withSummary.data.incident.status, "resolved");
    assert.equal(withSummary.data.incident.summary, "cache aquecido");
    const without = await resolveIncidentOp(store, { id: "INC-002" });
    assert.ok(without.ok);
    assert.equal(without.data.incident.summary, null);
  });

  it("INCIDENT_NOT_FOUND e INCIDENT_ALREADY_RESOLVED", async () => {
    const missing = await resolveIncidentOp(store, { id: "INC-999" });
    assert.ok(!missing.ok);
    assert.equal(missing.error.code, "INCIDENT_NOT_FOUND");

    await openIncidentOp(store, CHECKOUT);
    await resolveIncidentOp(store, { id: "INC-001" });
    const again = await resolveIncidentOp(store, { id: "INC-001" });
    assert.ok(!again.ok);
    assert.equal(again.error.code, "INCIDENT_ALREADY_RESOLVED");
  });
});

describe("descrições em partes", () => {
  // Texto do agente antes da feature 006: não pode mudar (o agente continua idêntico).
  const AGENT_TEXT: Record<string, string> = {
    list_alerts:
      "Lista os alertas de monitoramento (o que os sensores detectaram), filtrados por status; padrão: todos. " +
      "Use quando o plantonista perguntar o que está disparando, o estado dos serviços ou 'como está o plantão'. " +
      "Não use para incidentes já registrados (use list_incidents) nem para o procedimento de um serviço (use consultar_runbook).",
    open_incident:
      "Abre um incidente para um serviço existente (nome exato) e devolve o id INC-NNN. " +
      "Use quando o pedido for registrar a resposta a um problema em produção (abrir incidente). " +
      "Não use para consultar incidentes existentes (use list_incidents) e não abra um segundo incidente para o " +
      "mesmo problema sem pedido explícito; com dúvida no nome, use list_services. " +
      "severity: sev1 = critical, sev2 = high, sev3 = medium, sev4 = low.",
    resolve_incident:
      "Resolve (encerra) um incidente aberto pelo id INC-NNN, com um resumo opcional da resolução. " +
      "Use quando o problema estiver mitigado e o pedido for encerrar o incidente. " +
      "Não use para alertas (o copiloto não resolve alertas; list_alerts só os consulta) nem com id inventado: " +
      "pegue o id em list_incidents ou na resposta de open_incident.",
  };

  const NOT_EXPOSED = ["list_incidents", "list_services", "consultar_runbook", "check_provider_status"];

  it("as 3 ferramentas compartilhadas, nesta ordem", () => {
    assert.deepEqual([...SHARED_TOOL_NAMES], ["list_alerts", "open_incident", "resolve_incident"]);
    assert.deepEqual(Object.keys(DESCRIPTIONS).sort(), [...SHARED_TOOL_NAMES].sort());
  });

  for (const name of SHARED_TOOL_NAMES) {
    describe(name, () => {
      it("agent: idêntico ao texto anterior à feature", () => {
        assert.equal(describeTool(name, "agent"), AGENT_TEXT[name]);
      });

      it("mcp: tem 'Use quando' e 'Não use', e compartilha o 'o quê' com o agente", () => {
        const mcp = describeTool(name, "mcp");
        assert.match(mcp, /Use quando /);
        assert.match(mcp, /Não use /);
        assert.ok(mcp.startsWith(DESCRIPTIONS[name].what));
      });

      it("mcp: só cita ferramentas expostas pelo servidor MCP (FR-016)", () => {
        const mcp = describeTool(name, "mcp");
        for (const other of NOT_EXPOSED) assert.ok(!mcp.includes(other), `${name} cita ${other}: ${mcp}`);
        const notUse = mcp.slice(mcp.indexOf("Não use"));
        assert.ok(
          SHARED_TOOL_NAMES.some((other) => other !== name && notUse.includes(other)),
          `"Não use" deve apontar outra ferramenta exposta: ${notUse}`,
        );
      });
    });
  }
});
