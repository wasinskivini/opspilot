// Fonte única de verdade das ferramentas expostas ao agente e ao servidor MCP
// (specs/006-mcp-server/data-model.md): schemas de entrada e saída, execução sobre o OpsStore e
// descrições em partes. Sem LangChain e sem MCP: as duas bordas montam suas ferramentas a partir daqui.
import { z } from "zod";
import { DomainError } from "../domain/errors.ts";
import { Alert, Incident, IncidentId, OpenIncidentInput, Summary } from "../domain/schemas.ts";
import type { OpsStore } from "../store/ops-store.ts";

export { OpenIncidentInput };

// ---------------------------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------------------------

export const ListAlertsInput = z.object({
  status: z
    .enum(["firing", "resolved", "all"])
    .optional()
    .default("all")
    .describe("Filtro pelo status do alerta: firing | resolved | all (padrão: all)"),
});
export type ListAlertsInput = z.infer<typeof ListAlertsInput>;

export const ResolveIncidentInput = z.object({
  id: IncidentId.describe("Id do incidente no formato INC-NNN, ex.: INC-001"),
  summary: Summary.optional().describe(
    "Resumo da resolução (1 a 2000 caracteres): causa e o que foi feito. Opcional",
  ),
});
export type ResolveIncidentInput = z.infer<typeof ResolveIncidentInput>;

export const ListAlertsOutput = z.object({ alerts: z.array(Alert) });
export type ListAlertsOutput = z.infer<typeof ListAlertsOutput>;

export const IncidentOutput = z.object({ incident: Incident });
export type IncidentOutput = z.infer<typeof IncidentOutput>;

// ---------------------------------------------------------------------------------------------
// Execução
// ---------------------------------------------------------------------------------------------

export interface OpError {
  code: string;
  message: string;
}

export type OpResult<T> = { ok: true; data: T } | { ok: false; error: OpError };

/**
 * Executa a operação e valida a saída. Erro de domínio vira `{ ok: false }`; qualquer outro erro
 * (inclusive saída fora do schema) é relançado.
 */
export async function runOp<S extends z.ZodType>(
  output: S,
  run: () => Promise<z.input<S>>,
): Promise<OpResult<z.output<S>>> {
  try {
    return { ok: true, data: output.parse(await run()) };
  } catch (error) {
    if (error instanceof DomainError) return { ok: false, error: { code: error.code, message: error.message } };
    throw error;
  }
}

/** O texto que as duas bordas devolvem: a saída, ou `{ error: { code, message } }`. */
export function opText(result: OpResult<unknown>): string {
  return JSON.stringify(result.ok ? result.data : { error: result.error });
}

export function listAlertsOp(store: OpsStore, { status }: ListAlertsInput): Promise<OpResult<ListAlertsOutput>> {
  return runOp(ListAlertsOutput, async () => ({
    alerts: await store.listAlerts(status === "all" ? undefined : status),
  }));
}

export function openIncidentOp(store: OpsStore, input: OpenIncidentInput): Promise<OpResult<IncidentOutput>> {
  return runOp(IncidentOutput, async () => ({ incident: await store.openIncident(input) }));
}

export function resolveIncidentOp(
  store: OpsStore,
  { id, summary }: ResolveIncidentInput,
): Promise<OpResult<IncidentOutput>> {
  return runOp(IncidentOutput, async () => ({ incident: await store.resolveIncident(id, summary) }));
}

// ---------------------------------------------------------------------------------------------
// Descrições
// ---------------------------------------------------------------------------------------------

export const SHARED_TOOL_NAMES = ["list_alerts", "open_incident", "resolve_incident"] as const;
export type SharedToolName = (typeof SHARED_TOOL_NAMES)[number];

/** Quem lê a descrição: o agente do OpsPilot (7 ferramentas) ou um cliente MCP (3 ferramentas). */
export type Audience = "agent" | "mcp";

export interface ToolDescription {
  /** O que a ferramenta faz. */
  what: string;
  /** "Use quando ...". */
  use: string;
  /** "Não use ..."; cada audiência só cita as ferramentas que enxerga (FR-016). */
  notUse: Record<Audience, string>;
  /** Observação final, igual para as duas audiências. */
  note?: string;
}

export const DESCRIPTIONS: Record<SharedToolName, ToolDescription> = {
  list_alerts: {
    what:
      "Lista os alertas de monitoramento (o que os sensores detectaram), filtrados por status; padrão: todos.",
    use: "Use quando o plantonista perguntar o que está disparando, o estado dos serviços ou 'como está o plantão'.",
    notUse: {
      agent:
        "Não use para incidentes já registrados (use list_incidents) nem para o procedimento de um serviço " +
        "(use consultar_runbook).",
      mcp:
        "Não use para registrar ou encerrar a resposta a um problema (use open_incident ou resolve_incident).",
    },
  },
  open_incident: {
    what: "Abre um incidente para um serviço existente (nome exato) e devolve o id INC-NNN.",
    use: "Use quando o pedido for registrar a resposta a um problema em produção (abrir incidente).",
    notUse: {
      agent:
        "Não use para consultar incidentes existentes (use list_incidents) e não abra um segundo incidente para o " +
        "mesmo problema sem pedido explícito; com dúvida no nome, use list_services.",
      mcp:
        "Não use para ver o que está disparando (use list_alerts) e não abra um segundo incidente para o mesmo " +
        "problema sem pedido explícito; se o nome do serviço estiver errado, o erro SERVICE_NOT_FOUND lista os " +
        "nomes válidos.",
    },
    note: "severity: sev1 = critical, sev2 = high, sev3 = medium, sev4 = low.",
  },
  resolve_incident: {
    what: "Resolve (encerra) um incidente aberto pelo id INC-NNN, com um resumo opcional da resolução.",
    use: "Use quando o problema estiver mitigado e o pedido for encerrar o incidente.",
    notUse: {
      agent:
        "Não use para alertas (o copiloto não resolve alertas; list_alerts só os consulta) nem com id inventado: " +
        "pegue o id em list_incidents ou na resposta de open_incident.",
      mcp:
        "Não use para alertas (o OpsPilot não resolve alertas; list_alerts só os consulta) nem com id inventado: " +
        "pegue o id na resposta de open_incident.",
    },
  },
};

export function describeTool(name: SharedToolName, audience: Audience): string {
  const d = DESCRIPTIONS[name];
  return [d.what, d.use, d.notUse[audience], d.note].filter(Boolean).join(" ");
}
