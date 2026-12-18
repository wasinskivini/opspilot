// Roteiros da equipe para os testes (020): as decisões do supervisor, os planos e o fluxo completo. Sem rede.
import type { HandoffTarget } from "../../agents/trace.ts";
import { callTool, reply, structured, type ScriptStep } from "../../agents/testing/scripted-model.ts";

/** Uma decisão do supervisor (saída estruturada `handoff`). */
export const handoff = (next: HandoffTarget, brief = `instrução para ${next}`) => structured("handoff", { next, brief });

/** Um plano do planejador (saída estruturada `plan`). */
export const plan = (...actions: Array<[action: string, target: string]>) =>
  structured("plan", {
    actions: actions.map(([action, target]) => ({ action, target, reason: `motivo de ${target}` })),
    rationale: "a partir dos fatos",
  });

export const OPEN_CHECKOUT = { title: "Checkout instável", service: "checkout-api", severity: "critical" };
export const FACTS = "ALT-001 e ALT-006 firing no checkout-api; nenhum incidente aberto.";

/** analista → planejador → executor → fim, abrindo um incidente para o checkout-api: 10 chamadas ao modelo. */
export const HAPPY: readonly ScriptStep[] = [
  handoff("analista", "levante os alertas firing"),
  callTool("list_alerts", { status: "firing" }),
  reply(FACTS),
  handoff("planejador", "planeje a partir dos alertas"),
  plan(["open_incident", "checkout-api"]),
  handoff("executor", "execute o plano"),
  callTool("open_incident", OPEN_CHECKOUT),
  reply("Abri o INC-001."),
  handoff("fim", "relate o incidente aberto"),
  reply("Abri o **INC-001** para o checkout-api."),
];
