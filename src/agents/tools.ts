// Ferramentas do agente (specs/005-provider-status-tool/contracts/tools.md): seis sobre um OpsStore injetado e
// check_provider_status sobre a rede injetada. list_alerts, open_incident e resolve_incident vêm das
// definições compartilhadas com o servidor MCP (src/agents/ops-tool-defs.ts, specs/006-mcp-server). Entradas validadas pelo schema do `tool()`; erros de domínio voltam
// como `{ error: { code, message } }` e falhas da consulta externa como uma linha legível, sempre sem lançar.
import { tool, type StructuredToolInterface } from "@langchain/core/tools";
import { z } from "zod";
import { Incident, Runbook, Service } from "../domain/schemas.ts";
import type { OpsStore } from "../store/ops-store.ts";
import {
  describeTool,
  ListAlertsInput,
  listAlertsOp,
  OpenIncidentInput,
  openIncidentOp,
  opText,
  ResolveIncidentInput,
  resolveIncidentOp,
  runOp,
} from "./ops-tool-defs.ts";
import { DEFAULT_PROVIDER_TIMEOUT_MS, fetchProviderStatus, ProviderName, type FetchLike } from "./provider-status.ts";

const ListIncidentsInput = z.object({
  status: z
    .enum(["open", "resolved", "all"])
    .optional()
    .default("open")
    .describe("Filtro pelo status do incidente: open | resolved | all (padrão: open)"),
});

const ConsultarRunbookInput = z.object({
  service: z
    .string()
    .min(1)
    .max(64)
    .describe("Nome exato do serviço, ex.: payments (confirme com list_services se tiver dúvida)"),
});

const CheckProviderStatusInput = z.object({
  provider: ProviderName.optional()
    .default("github")
    .describe(
      "Provedor externo cuja página de status pública será consultada: github (repositórios, Actions, deploy) " +
        "| claudeflare (CDN, DNS, proxy). Padrão: github",
    ),
});

const ListServicesOutput = z.object({ services: z.array(Service) });
const ListIncidentsOutput = z.object({ incidents: z.array(Incident) });
const RunbookOutput = z.object({ runbook: Runbook });

/** Executa a operação, valida a saída e serializa erros de domínio como resultado (sem lançar). */
async function respond<S extends z.ZodType>(output: S, run: () => Promise<z.input<S>>): Promise<string> {
  return opText(await runOp(output, run));
}

/** Efeitos externos das ferramentas, injetáveis nos testes (rede falsa, tempo limite curto). */
export interface ToolDeps {
  /** Padrão: o `fetch` global, lido na hora da chamada. */
  fetch?: FetchLike;
  /** Tempo limite por tentativa na consulta de status. Padrão: 5000 ms. */
  providerTimeoutMs?: number;
}

/**
 * As ferramentas que mudam o store. Um cliente A2A só de leitura não as recebe em nenhuma rota (021, research R5): a garantia
 * vem do conjunto oferecido ao modelo, e não do prompt. Ferramenta nova de escrita entra aqui; o teste lista as de leitura.
 */
export const WRITE_TOOL_NAMES: readonly string[] = Object.freeze(["open_incident", "resolve_incident"]);

export function createTools(store: OpsStore, deps: ToolDeps = {}): StructuredToolInterface[] {
  const listAlerts = tool(async (input) => opText(await listAlertsOp(store, input)), {
    name: "list_alerts",
    description: describeTool("list_alerts", "agent"),
    schema: ListAlertsInput,
  });

  const listServices = tool(
    () =>
      respond(ListServicesOutput, async () => ({ services: await store.listServices() })),
    {
      name: "list_services",
      description:
        "Lista os serviços monitorados com o nome exato e o tier (criticidade: critical, high, " +
        "standard). Use quando precisar confirmar o nome exato de um serviço antes de abrir " +
        "incidente ou consultar runbook (ex.: o pedido diz 'checkout' e o serviço é 'checkout-api'), " +
        "ou para saber a criticidade. Não use para ver alertas (use list_alerts) nem incidentes " +
        "(use list_incidents).",
      schema: z.object({}),
    },
  );

  const openIncident = tool(async (input) => opText(await openIncidentOp(store, input)), {
    name: "open_incident",
    description: describeTool("open_incident", "agent"),
    schema: OpenIncidentInput,
  });

  const resolveIncident = tool(async (input) => opText(await resolveIncidentOp(store, input)), {
    name: "resolve_incident",
    description: describeTool("resolve_incident", "agent"),
    schema: ResolveIncidentInput,
  });

  const listIncidents = tool(
    ({ status }) =>
      respond(ListIncidentsOutput, async () => ({ incidents: await store.listIncidents(status) })),
    {
      name: "list_incidents",
      description:
        "Lista os incidentes registrados (abertos pelo copiloto), filtrados por status; padrão: só os " +
        "abertos. Use quando o plantonista perguntar o que está aberto ou o que já foi resolvido, ou " +
        "para achar o id (INC-NNN) de um incidente antes de resolvê-lo. Não use para alertas de " +
        "monitoramento (use list_alerts) nem para abrir incidente (use open_incident).",
      schema: ListIncidentsInput,
    },
  );

  const consultarRunbook = tool(
    ({ service }) => respond(RunbookOutput, async () => ({ runbook: await store.getRunbook(service) })),
    {
      name: "consultar_runbook",
      description:
        "Devolve o runbook (procedimento operacional: sintomas, verificações, mitigação e quando " +
        "escalar) de um serviço pelo nome exato. Use quando o plantonista perguntar como tratar o " +
        "problema de um serviço, ou antes de agir num incidente de um serviço com runbook. Não use " +
        "para descobrir o que está quebrado (use list_alerts) nem com nome aproximado (confirme o " +
        "nome com list_services).",
      schema: ConsultarRunbookInput,
    },
  );

  const checkProviderStatus = tool(
    ({ provider }) =>
      fetchProviderStatus(provider, deps.fetch ?? fetch, deps.providerTimeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS),
    {
      name: "check_provider_status",
      description:
        "Consulta a página de status pública de um provedor externo (GitHub ou Cloudflare) e devolve, numa " +
        "linha, o indicador de gravidade e a descrição do estado atual. Use quando houver suspeita de problema " +
        "fora da casa, quando o plantonista perguntar se o problema é nosso ou do provedor, ou quando uma " +
        "dependência externa (deploy, repositório, CDN, DNS) parecer fora do ar. Não use para saber o estado " +
        "dos nossos serviços (use list_alerts) nem para listar os serviços internos (use list_services).",
      schema: CheckProviderStatusInput,
    },
  );

  return [
    listAlerts,
    listServices,
    openIncident,
    resolveIncident,
    listIncidents,
    consultarRunbook,
    checkProviderStatus,
  ];
}
