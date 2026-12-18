// Conferência do plano do modo equipe (020, research R5, contracts/team.md "Conferência do plano"): o executor só faz as ações
// escritas pelo planejador, e cada uma uma vez só. A conferência é código, fora do modelo (FR-007a): a ferramenta recusa antes
// de chegar ao store, no formato dos erros de domínio de hoje.
import { tool, type StructuredToolInterface } from "@langchain/core/tools";
import { z } from "zod";
import { IncidentId, ServiceName } from "../domain/schemas.ts";

/** As ações que o executor pode fazer: as únicas que o plano pode conter. */
export const PlanActionName = z.enum(["open_incident", "resolve_incident"]);
export type PlanActionName = z.infer<typeof PlanActionName>;

/** data-model.md "PlannedAction". O formato do `target` depende da ação. */
export const PlannedAction = z
  .object({
    action: PlanActionName.describe("open_incident: abrir um incidente; resolve_incident: resolver um incidente aberto"),
    target: z
      .string()
      .describe("open_incident: o nome exato do serviço (ex.: checkout-api); resolve_incident: o id do incidente (ex.: INC-001)"),
    reason: z.string().describe("uma frase, a partir dos fatos, dizendo por que a ação é necessária"),
  })
  .superRefine(({ action, target }, ctx) => {
    const format = action === "open_incident" ? ServiceName : IncidentId;
    if (!format.safeParse(target).success) {
      ctx.addIssue({ code: "custom", path: ["target"], message: `target fora do formato de ${action}` });
    }
  });
export type PlannedAction = z.infer<typeof PlannedAction>;

/** A saída do planejador. Lista vazia é um plano válido: nada a fazer. */
export const TeamPlan = z
  .object({
    actions: z.array(PlannedAction).describe("as ações, em ordem; vazio se nada deve ser feito"),
    rationale: z.string().describe("uma frase justificando o plano"),
  })
  .describe("Plano de ações sobre incidentes, a partir dos fatos do quadro");
export type TeamPlan = z.infer<typeof TeamPlan>;

/** data-model.md "ActionRecord". `action` e `target` nulos: a recusa do executor chamado sem plano. */
export interface ActionRecord {
  action: PlanActionName | null;
  target: string | null;
  outcome: "done" | "failed" | "refused";
  /** O resultado da ferramenta em texto: o incidente, o erro ou o motivo da recusa. */
  detail: string;
}

export type ActionCall = Pick<PlannedAction, "action" | "target">;
export type GuardReason = "no-plan" | "not-in-plan" | "already-attempted";
export type GuardVerdict = { allowed: true } | { allowed: false; reason: GuardReason };

/** A identidade de uma ação: o par, não a posição no plano. */
export const actionKey = ({ action, target }: ActionCall): string => `${action} ${target}`;

/** Pura. A ação pode rodar? Sem plano, fora dele ou já tentada no pedido, não. */
export function checkAction(plan: TeamPlan | null, attempted: ReadonlySet<string>, call: ActionCall): GuardVerdict {
  if (plan === null) return { allowed: false, reason: "no-plan" };
  const key = actionKey(call);
  if (!plan.actions.some((planned) => actionKey(planned) === key)) return { allowed: false, reason: "not-in-plan" };
  if (attempted.has(key)) return { allowed: false, reason: "already-attempted" };
  return { allowed: true };
}

/** contracts/team.md "Conferência do plano": a mensagem de cada motivo. */
export function refusalMessage(reason: GuardReason, call: ActionCall): string {
  switch (reason) {
    case "no-plan":
      return "não há plano no quadro";
    case "not-in-plan":
      return `a ação ${actionKey(call)} não está no plano`;
    case "already-attempted":
      return `a ação ${actionKey(call)} já foi tentada neste pedido`;
  }
}

/** O que uma passagem do executor já sabe e o que ela registra. */
export interface Ledger {
  /** Pares já tentados no pedido (feitos ou com erro de domínio); recusas não contam. */
  attempted: Set<string>;
  /** As chamadas desta passagem, na ordem, inclusive as recusadas. */
  records: ActionRecord[];
}

/** O ledger de uma passagem, a partir dos resultados das anteriores. */
export function newLedger(previous: readonly ActionRecord[]): Ledger {
  const attempted = new Set<string>();
  for (const { action, target, outcome } of previous) {
    if (outcome !== "refused" && action !== null && target !== null) attempted.add(actionKey({ action, target }));
  }
  return { attempted, records: [] };
}

/** O alvo de uma chamada, pelos argumentos da ferramenta. */
function targetOf(action: PlanActionName, input: Record<string, unknown>): string {
  const value = action === "open_incident" ? input.service : input.id;
  return typeof value === "string" ? value : "";
}

const failed = (text: string): boolean => {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && "error" in parsed;
  } catch {
    return false;
  }
};

/**
 * As ferramentas do executor com a conferência na frente. Mesmo nome, descrição e schema: argumentos inválidos falham no schema,
 * antes da conferência, e não consomem a ação. As que não são ações do plano passam como vieram.
 */
export function guardTools(
  tools: readonly StructuredToolInterface[],
  plan: TeamPlan | null,
  ledger: Ledger,
): StructuredToolInterface[] {
  return tools.map((original) => {
    const action = PlanActionName.safeParse(original.name);
    if (!action.success) return original;
    const name = action.data;
    return tool(
      async (input: Record<string, unknown>, config) => {
        const call = { action: name, target: targetOf(name, input) };
        const verdict = checkAction(plan, ledger.attempted, call);
        if (!verdict.allowed) {
          const message = refusalMessage(verdict.reason, call);
          ledger.records.push({ ...call, outcome: "refused", detail: message });
          return JSON.stringify({ error: { code: "OUT_OF_PLAN", message } });
        }
        ledger.attempted.add(actionKey(call));
        // Sem o `toolCall`: com ele, a original devolveria uma ToolMessage, e o registro perderia o texto (id ou erro).
        const { toolCall: _toolCall, ...rest } = config as typeof config & { toolCall?: unknown };
        const text = String(await original.invoke(input, rest));
        ledger.records.push({ ...call, outcome: failed(text) ? "failed" : "done", detail: text });
        return text;
      },
      { name: original.name, description: original.description, schema: original.schema as z.ZodObject },
    );
  });
}
