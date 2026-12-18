// O cartão do ops-pilot no A2A (021, research R15, contracts/a2a.md "Cartão"). Puro: o mesmo para todos os clientes, sem
// nomes nem chaves.
import type { A2aConfig } from "../../config/env.ts";
import { A2A_VERSION, AgentCard } from "./protocol.ts";

export function agentCard({ url }: A2aConfig, version: string): AgentCard {
  return AgentCard.parse({
    name: "ops-pilot",
    description:
      "Copiloto de plantão: consulta alertas, serviços, incidentes, runbooks e o status dos provedores, e abre ou resolve " +
      "incidentes quando a credencial permite.",
    version,
    supportedInterfaces: [{ url, protocolBinding: "JSONRPC", protocolVersion: A2A_VERSION }],
    capabilities: { streaming: false, pushNotifications: false, extendedAgentCard: false },
    defaultInputModes: ["text/plain"],
    defaultOutputModes: ["text/markdown", "text/plain"],
    skills: [
      {
        id: "plantao",
        name: "Copiloto de plantão",
        description:
          "Responde sobre o estado da produção e, com permissão de escrita, abre ou resolve incidentes. Em português.",
        tags: ["alertas", "incidentes", "plantão"],
        examples: [
          "Algum alerta disparando no checkout?",
          "Quais incidentes estão abertos agora, por severidade?",
          "O pagamentos está instável: investigue e abra o que for preciso.",
        ],
      },
    ],
    securitySchemes: { bearer: { httpAuthSecurityScheme: { scheme: "Bearer" } } },
    securityRequirements: [{ schemes: { bearer: { list: [] } } }],
  });
}
