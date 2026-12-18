import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tool, type StructuredToolInterface } from "@langchain/core/tools";
import { z } from "zod";
import { createTools } from "../agents/tools.ts";
import { createMemoryStore } from "../store/memory.ts";
import { actionKey, checkAction, guardTools, newLedger, PlannedAction, TeamPlan } from "./plan-guard.ts";

const OPEN = { action: "open_incident", target: "checkout-api", reason: "ALT-001 firing" } as const;
const RESOLVE = { action: "resolve_incident", target: "INC-001", reason: "sem alerta" } as const;
const PLAN: TeamPlan = { actions: [OPEN, RESOLVE], rationale: "um abre, outro fecha" };

describe("PlannedAction e TeamPlan (data-model.md PlannedAction)", () => {
  it("aceita as duas ações com target no formato de cada uma", () => {
    assert.ok(PlannedAction.safeParse(OPEN).success);
    assert.ok(PlannedAction.safeParse(RESOLVE).success);
    assert.ok(TeamPlan.safeParse({ actions: [], rationale: "nada a fazer" }).success);
  });

  it("recusa outra ação e target fora do formato", () => {
    assert.ok(!PlannedAction.safeParse({ ...OPEN, action: "restart_service" }).success);
    assert.ok(!PlannedAction.safeParse({ ...OPEN, target: "Checkout API" }).success);
    assert.ok(!PlannedAction.safeParse({ ...RESOLVE, target: "checkout-api" }).success);
    assert.ok(!PlannedAction.safeParse({ ...RESOLVE, target: "INC-1" }).success);
  });
});

describe("checkAction (data-model.md Ledger)", () => {
  const none = new Set<string>();

  it("sem plano: no-plan", () => {
    assert.deepEqual(checkAction(null, none, OPEN), { allowed: false, reason: "no-plan" });
  });

  it("par do plano ainda não tentado: permitido", () => {
    assert.deepEqual(checkAction(PLAN, none, OPEN), { allowed: true });
    assert.deepEqual(checkAction(PLAN, none, RESOLVE), { allowed: true });
  });

  it("par fora do plano: not-in-plan, inclusive o mesmo alvo com a outra ação", () => {
    assert.deepEqual(checkAction(PLAN, none, { action: "open_incident", target: "payments" }), { allowed: false, reason: "not-in-plan" });
    assert.deepEqual(checkAction(PLAN, none, { action: "resolve_incident", target: "INC-002" }), { allowed: false, reason: "not-in-plan" });
    assert.deepEqual(checkAction({ actions: [], rationale: "" }, none, OPEN), { allowed: false, reason: "not-in-plan" });
  });

  it("par já tentado: already-attempted, também num plano novo que o repete", () => {
    const attempted = new Set([actionKey(OPEN)]);
    assert.deepEqual(checkAction(PLAN, attempted, OPEN), { allowed: false, reason: "already-attempted" });
    const replanned: TeamPlan = { actions: [OPEN], rationale: "de novo" };
    assert.deepEqual(checkAction(replanned, attempted, OPEN), { allowed: false, reason: "already-attempted" });
  });

  it("a comparação é exata", () => {
    assert.deepEqual(checkAction(PLAN, none, { action: "open_incident", target: "Checkout-api" }), { allowed: false, reason: "not-in-plan" });
  });
});

describe("guardTools", () => {
  const output = (text: string) => JSON.parse(text) as { error?: { code: string; message: string }; incident?: { id: string } };

  function spyTools() {
    const calls: string[] = [];
    const make = (name: string, schema: z.ZodObject) =>
      tool(
        async (input) => {
          calls.push(`${name} ${JSON.stringify(input)}`);
          return JSON.stringify({ incident: { id: "INC-009" } });
        },
        { name, description: `descrição de ${name}`, schema },
      );
    const tools: StructuredToolInterface[] = [
      make("open_incident", z.object({ title: z.string().min(1), service: z.string(), severity: z.enum(["critical", "high"]) })),
      make("resolve_incident", z.object({ id: z.string() })),
    ];
    return { calls, tools };
  }

  it("mantém nome, descrição e schema das originais", () => {
    const { tools } = spyTools();
    const guarded = guardTools(tools, PLAN, newLedger([]));
    assert.deepEqual(guarded.map((t) => [t.name, t.description, t.schema]), tools.map((t) => [t.name, t.description, t.schema]));
  });

  it("recusa sem chamar a original e registra a recusa", async () => {
    const { calls, tools } = spyTools();
    const ledger = newLedger([]);
    const [open] = guardTools(tools, PLAN, ledger);
    const text = await open!.invoke({ title: "Pagamento", service: "payments", severity: "high" });
    assert.deepEqual(output(text as string).error, {
      code: "OUT_OF_PLAN",
      message: "a ação open_incident payments não está no plano",
    });
    assert.deepEqual(calls, []);
    assert.deepEqual(ledger.records, [
      { action: "open_incident", target: "payments", outcome: "refused", detail: "a ação open_incident payments não está no plano" },
    ]);
  });

  it("sem plano: a mensagem diz que não há plano", async () => {
    const { tools } = spyTools();
    const [, resolve] = guardTools(tools, null, newLedger([]));
    assert.equal(output((await resolve!.invoke({ id: "INC-001" })) as string).error?.message, "não há plano no quadro");
  });

  it("permite a ação do plano uma vez só: a segunda é already-attempted", async () => {
    const { calls, tools } = spyTools();
    const ledger = newLedger([]);
    const [open] = guardTools(tools, PLAN, ledger);
    const args = { title: "Checkout lento", service: "checkout-api", severity: "critical" };
    assert.equal(output((await open!.invoke(args)) as string).incident?.id, "INC-009");
    assert.equal(
      output((await open!.invoke(args)) as string).error?.message,
      "a ação open_incident checkout-api já foi tentada neste pedido",
    );
    assert.equal(calls.length, 1);
    assert.deepEqual(
      ledger.records.map((r) => [r.outcome, r.target]),
      [["done", "checkout-api"], ["refused", "checkout-api"]],
    );
  });

  it("o que já foi tentado em passagens anteriores conta; recusas anteriores não", async () => {
    const { calls, tools } = spyTools();
    const ledger = newLedger([
      { action: "resolve_incident", target: "INC-001", outcome: "failed", detail: "{}" },
      { action: "open_incident", target: "checkout-api", outcome: "refused", detail: "x" },
    ]);
    const [open, resolve] = guardTools(tools, PLAN, ledger);
    assert.equal(output((await resolve!.invoke({ id: "INC-001" })) as string).error?.code, "OUT_OF_PLAN");
    await open!.invoke({ title: "Checkout lento", service: "checkout-api", severity: "critical" });
    assert.deepEqual(calls.map((c) => c.split(" ")[0]), ["open_incident"]);
  });

  it("argumentos inválidos para o schema não consomem a ação", async () => {
    const { calls, tools } = spyTools();
    const ledger = newLedger([]);
    const [open] = guardTools(tools, PLAN, ledger);
    await assert.rejects(open!.invoke({ title: "", service: "checkout-api", severity: "critical" }));
    assert.deepEqual(ledger.records, []);
    await open!.invoke({ title: "Checkout lento", service: "checkout-api", severity: "critical" });
    assert.equal(calls.length, 1);
  });

  it("erro de domínio da original: failed, e a ação fica consumida", async () => {
    const store = createMemoryStore();
    const executor = createTools(store).filter((t) => t.name === "resolve_incident");
    const ledger = newLedger([]);
    const [resolve] = guardTools(executor, PLAN, ledger);
    assert.equal(output((await resolve!.invoke({ id: "INC-001" })) as string).error?.code, "INCIDENT_NOT_FOUND");
    assert.deepEqual(ledger.records.map((r) => r.outcome), ["failed"]);
    assert.equal(output((await resolve!.invoke({ id: "INC-001" })) as string).error?.code, "OUT_OF_PLAN");
  });

  it("ferramentas que não são ações do executor passam sem conferência", async () => {
    const store = createMemoryStore();
    const [listAlerts] = guardTools(createTools(store).filter((t) => t.name === "list_alerts"), null, newLedger([]));
    assert.ok(output((await listAlerts!.invoke({})) as string));
  });
});
