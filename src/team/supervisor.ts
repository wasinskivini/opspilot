// Supervisor do modo equipe (020, research R2, data-model.md "SupervisorDecision"): a cada passo, quem trabalha a seguir e com
// que instrução, numa saída estruturada `{ next, brief }`. Puro: o schema e o prompt; a chamada fica em team.ts.
import { z } from "zod";
import { OPS_RULES } from "../agents/prompts.ts";
import { HandoffTarget } from "../agents/trace.ts";
import type { Role, TeamRole } from "./roles.ts";

export const BRIEF_MAX = 500;

/** O que o modelo recebe: esquema plano, sem refinamentos, como os outros de saída estruturada. */
export const SupervisorOutput = z
  .object({
    next: HandoffTarget.describe("quem trabalha a seguir: analista, planejador ou executor; fim para encerrar"),
    brief: z
      .string()
      .describe("a instrução curta e específica para o papel escolhido; com fim, o que a resposta final deve cobrir"),
  })
  .describe("A próxima passagem da equipe");

const clip = (text: string) => (text.length <= BRIEF_MAX ? text : `${text.slice(0, BRIEF_MAX - 1)}…`);

/** O que vale como decisão: o `brief` aparado, não vazio, e cortado em `BRIEF_MAX`. */
export const SupervisorDecision = z.object({
  next: HandoffTarget,
  brief: z.string().trim().min(1).transform(clip),
});
export type SupervisorDecision = z.infer<typeof SupervisorDecision>;

/** Pura. As instruções do supervisor, com uma linha por papel. */
export function supervisorPrompt(roles: Readonly<Record<TeamRole, Role>>, maxHandoffs: number): string {
  return [
    "Você é o supervisor de uma equipe do OpsPilot, copiloto de plantão que gerencia alertas e incidentes de produção. Você",
    "não usa ferramentas: a cada passo, olha o pedido e o quadro e decide quem trabalha a seguir, com uma instrução curta e",
    "específica.",
    "",
    "Papéis:",
    ...Object.entries(roles).map(([name, { does }]) => `- ${name}: ${does}`),
    "- fim: encerra; a resposta final ao plantonista é escrita a partir do quadro, seguindo a sua instrução.",
    "",
    "Como decidir:",
    "- Fatos antes do plano, plano antes da execução: chame o analista quando faltar informação, o planejador quando os fatos",
    "  bastarem para decidir o que fazer, e o executor para cumprir o plano.",
    "- Nunca chame o executor sem um plano com ações no quadro.",
    "- Pedidos só de consulta não precisam de plano nem de executor: analista e depois fim.",
    "- Encerre quando o pedido foi atendido, quando não houver o que fazer ou quando um papel não conseguir avançar.",
    `- Não repita um papel sem motivo: a equipe tem no máximo ${maxHandoffs} passagens por pedido.`,
    "",
    `Regras de operação:\n${OPS_RULES}`,
    "",
    "Responda com next e brief, em português.",
  ].join("\n");
}
