// Suíte de contrato compartilhada: as duas implementações do OpsStore (memória e SQLite) precisam
// passar exatamente nos mesmos testes (specs/004-sqlite-ops-store/contracts/ops-store.md).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  IncidentAlreadyResolvedError,
  IncidentNotFoundError,
  RunbookNotFoundError,
  ServiceNotFoundError,
} from "../../domain/errors.ts";
import { Alert, Incident, Service } from "../../domain/schemas.ts";
import type { OpsStore } from "../ops-store.ts";
import { SEED } from "../seed-data.ts";

export interface StoreContractOptions {
  /** Cria (ou reaproveita) um store já no estado do seed, usando o relógio dado. */
  setup: (now: () => Date) => Promise<OpsStore>;
  /** Pula a suíte inteira. */
  skip?: boolean | string;
}

const T1 = "2026-11-25T09:00:00.000Z";
const T2 = "2026-11-25T09:30:00.000Z";

/** Relógio que devolve os instantes dados em ordem e repete o último. */
function clock(...isoTimes: string[]): () => Date {
  let i = 0;
  return () => new Date(isoTimes[Math.min(i++, isoTimes.length - 1)]!);
}

export function describeStoreContract(label: string, options: StoreContractOptions): void {
  const { setup, skip = false } = options;

  describe(`Store contract: ${label}`, { skip }, () => {
    it("seed: 5 serviços ordenados por nome, cada um com o tier do cenário", async () => {
      const store = await setup(clock(T1));
      const services = await store.listServices();
      assert.deepEqual(services, [
        { name: "auth", tier: "high" },
        { name: "checkout-api", tier: "critical" },
        { name: "notifications", tier: "standard" },
        { name: "payments", tier: "critical" },
        { name: "search", tier: "standard" },
      ]);
      for (const s of services) Service.parse(s);
    });

    it("seed: 6 alertas ordenados por id, 3 firing e 3 resolved", async () => {
      const store = await setup(clock(T1));
      const alerts = await store.listAlerts();
      assert.deepEqual(
        alerts.map((a) => a.id),
        ["ALT-001", "ALT-002", "ALT-003", "ALT-004", "ALT-005", "ALT-006"],
      );
      for (const a of alerts) Alert.parse(a);
      assert.equal(alerts.filter((a) => a.status === "firing").length, 3);
      assert.equal(alerts.filter((a) => a.status === "resolved").length, 3);
      assert.deepEqual(alerts[0], {
        id: "ALT-001",
        service: "checkout-api",
        title: "Latência p95 acima de 2s",
        severity: "critical",
        status: "firing",
        firedAt: "2026-11-25T08:00:00.000Z",
      });
    });

    it("listAlerts filtra por status", async () => {
      const store = await setup(clock(T1));
      const firing = await store.listAlerts("firing");
      const resolved = await store.listAlerts("resolved");
      assert.deepEqual(firing.map((a) => a.id), ["ALT-001", "ALT-002", "ALT-003"]);
      assert.deepEqual(resolved.map((a) => a.id), ["ALT-004", "ALT-005", "ALT-006"]);
    });

    it("openIncident gera ids sequenciais e usa o relógio injetado", async () => {
      const store = await setup(clock(T1, T2));
      const first = await store.openIncident({
        title: "Checkout lento",
        service: "checkout-api",
        severity: "critical",
      });
      const second = await store.openIncident({
        title: "Erros 5xx",
        service: "payments",
        severity: "high",
      });
      assert.deepEqual(first, {
        id: "INC-001",
        title: "Checkout lento",
        service: "checkout-api",
        severity: "critical",
        status: "open",
        openedAt: T1,
        resolvedAt: null,
        summary: null,
      });
      assert.equal(second.id, "INC-002");
      assert.equal(second.openedAt, T2);
      Incident.parse(second);
    });

    it("openIncident com serviço inexistente lança ServiceNotFoundError", async () => {
      const store = await setup(clock(T1));
      await assert.rejects(store.openIncident({ title: "x", service: "xyz", severity: "low" }), (e: unknown) => {
        assert.ok(e instanceof ServiceNotFoundError);
        // Mesma mensagem nas duas bases: o agente se corrige no passo seguinte.
        assert.equal(e.message, "Serviço 'xyz' não existe. Serviços existentes: auth, checkout-api, notifications, payments, search");
        return true;
      });
    });

    it("resolveIncident marca resolved e preenche resolvedAt", async () => {
      const store = await setup(clock(T1, T2));
      const opened = await store.openIncident({
        title: "Login falhando",
        service: "auth",
        severity: "medium",
      });
      const resolved = await store.resolveIncident(opened.id);
      assert.deepEqual(resolved, { ...opened, status: "resolved", resolvedAt: T2 });
    });

    it("resolveIncident de id inexistente lança IncidentNotFoundError", async () => {
      const store = await setup(clock(T1));
      await assert.rejects(store.resolveIncident("INC-999"), IncidentNotFoundError);
      await assert.rejects(store.resolveIncident("qualquer-coisa"), IncidentNotFoundError);
    });

    it("resolveIncident de incidente já resolvido lança IncidentAlreadyResolvedError", async () => {
      const store = await setup(clock(T1));
      const opened = await store.openIncident({
        title: "Fila parada",
        service: "notifications",
        severity: "low",
      });
      await store.resolveIncident(opened.id);
      await assert.rejects(store.resolveIncident(opened.id), IncidentAlreadyResolvedError);
    });

    it("reset volta ao seed e reinicia a sequência INC-", async () => {
      const store = await setup(clock(T1));
      await store.openIncident({ title: "a", service: "auth", severity: "low" });
      await store.openIncident({ title: "b", service: "auth", severity: "low" });
      await store.reset();
      await assert.rejects(store.resolveIncident("INC-001"), IncidentNotFoundError);
      assert.equal((await store.listAlerts()).length, 6);
      const again = await store.openIncident({ title: "c", service: "search", severity: "low" });
      assert.equal(again.id, "INC-001");
    });

    it("listIncidents devolve os incidentes por id, com o status atual", async () => {
      const store = await setup(clock(T1, T1, T2));
      assert.deepEqual(await store.listIncidents(), []);
      const first = await store.openIncident({ title: "a", service: "checkout-api", severity: "high" });
      const second = await store.openIncident({ title: "b", service: "payments", severity: "high" });
      const resolved = await store.resolveIncident(first.id);

      assert.deepEqual(await store.listIncidents(), [resolved, second]);
      await store.reset();
      assert.deepEqual(await store.listIncidents(), []);
    });

    it("aberturas concorrentes geram ids distintos e não perdem escrita", async () => {
      // O agente pode pedir várias ferramentas na mesma mensagem: o ToolNode as roda em paralelo.
      const store = await setup(clock(T1));
      const opened = await Promise.all(
        (["auth", "payments", "search"] as const).map((service) =>
          store.openIncident({ title: `Incidente ${service}`, service, severity: "low" }),
        ),
      );
      assert.deepEqual(opened.map((i) => i.id).sort(), ["INC-001", "INC-002", "INC-003"]);
      for (const incident of opened) {
        assert.equal((await store.resolveIncident(incident.id)).status, "resolved");
      }
    });

    it("listIncidents filtra por status; sem argumento, todos", async () => {
      const store = await setup(clock(T1, T1, T2));
      const first = await store.openIncident({ title: "a", service: "checkout-api", severity: "high" });
      const second = await store.openIncident({ title: "b", service: "payments", severity: "high" });
      const resolved = await store.resolveIncident(first.id);
      assert.deepEqual(await store.listIncidents("open"), [second]);
      assert.deepEqual(await store.listIncidents("resolved"), [resolved]);
      assert.deepEqual(await store.listIncidents("all"), [resolved, second]);
      assert.deepEqual(await store.listIncidents(), [resolved, second]);
    });

    it("resolveIncident grava o summary; sem summary fica null", async () => {
      const store = await setup(clock(T1, T2));
      const a = await store.openIncident({ title: "a", service: "auth", severity: "low" });
      const b = await store.openIncident({ title: "b", service: "auth", severity: "low" });
      const withSummary = await store.resolveIncident(a.id, "Rollback do deploy 42");
      const without = await store.resolveIncident(b.id);
      assert.equal(withSummary.summary, "Rollback do deploy 42");
      assert.equal(without.summary, null);
      assert.deepEqual(await store.listIncidents("resolved"), [withSummary, without]);
      Incident.parse(withSummary);
    });

    it("resolver de novo não altera resolvedAt nem summary", async () => {
      const store = await setup(clock(T1, T2, "2026-11-25T11:00:00.000Z"));
      const opened = await store.openIncident({ title: "a", service: "auth", severity: "low" });
      const resolved = await store.resolveIncident(opened.id, "primeiro resumo");
      await assert.rejects(store.resolveIncident(opened.id, "outro resumo"), IncidentAlreadyResolvedError);
      assert.deepEqual(await store.listIncidents(), [resolved]);
    });

    it("getRunbook devolve os runbooks do seed (checkout-api, payments, auth)", async () => {
      const store = await setup(clock(T1));
      for (const service of ["checkout-api", "payments", "auth"]) {
        const expected = SEED.runbooks.find((r) => r.service === service);
        assert.ok(expected, `seed sem runbook de ${service}`);
        assert.deepEqual(await store.getRunbook(service), expected);
      }
    });

    it("getRunbook de serviço sem runbook lança RunbookNotFoundError", async () => {
      const store = await setup(clock(T1));
      await assert.rejects(store.getRunbook("search"), (e: unknown) => {
        assert.ok(e instanceof RunbookNotFoundError);
        assert.equal(e.code, "RUNBOOK_NOT_FOUND");
        assert.equal(e.message, "Serviço 'search' não tem runbook. Serviços com runbook: auth, checkout-api, payments");
        return true;
      });
    });

    it("getRunbook de serviço inexistente lança ServiceNotFoundError (sem busca aproximada)", async () => {
      const store = await setup(clock(T1));
      await assert.rejects(store.getRunbook("checkout"), (e: unknown) => {
        assert.ok(e instanceof ServiceNotFoundError);
        assert.equal(e.message, "Serviço 'checkout' não existe. Serviços existentes: auth, checkout-api, notifications, payments, search");
        return true;
      });
    });

    it("reset duas vezes, com incidentes no meio, volta sempre ao seed", async () => {
      const store = await setup(clock(T1));
      await store.openIncident({ title: "a", service: "auth", severity: "low" });
      await store.reset();
      await store.openIncident({ title: "b", service: "search", severity: "low" });
      await store.reset();
      assert.equal((await store.listServices()).length, 5);
      assert.equal((await store.listAlerts()).length, 6);
      assert.deepEqual(await store.listIncidents(), []);
      for (const r of SEED.runbooks) assert.deepEqual(await store.getRunbook(r.service), r);
    });

    it("devolve cópias: mudar o retorno não altera o store", async () => {
      const store = await setup(clock(T1));
      const [alert] = await store.listAlerts("firing");
      alert!.status = "resolved";
      assert.equal((await store.listAlerts("firing")).length, 3);
      const runbook = await store.getRunbook("auth");
      runbook.content = "alterado";
      assert.notEqual((await store.getRunbook("auth")).content, "alterado");
    });
  });
}
