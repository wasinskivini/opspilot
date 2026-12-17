import type { StructuredToolInterface } from "@langchain/core/tools";

// Regras de operação comuns às estratégias (ReAct e plan-and-execute). Nasceram do bench c2: sem
// elas o agente chutava nomes de serviço ("checkout", "payment-api", "catalogue"), gastava as
// iterações e parava antes de terminar o pedido.
export const OPS_RULES = [
  "Use o nome exato dos serviços: se não tiver certeza, consulte list_services; não invente variações de nome.",
  "Se um serviço pedido não existir, não o troque por outro: siga com o resto do pedido e relate o erro na resposta.",
  "Execute todas as ações possíveis do pedido antes de responder; não pare para pedir confirmação.",
  "Severidade no formato sevN: sev1 = critical, sev2 = high, sev3 = medium, sev4 = low.",
  "Nunca invente ids de alertas (ALT-NNN) ou incidentes (INC-NNN): use só os que aparecerem nas observações.",
  // A ordem é do agente, não de list_alerts: a ferramenta devolve como o store guarda (pedido do usuário, 2026-12-17).
  "Ao apresentar alertas, organize por urgência, sem omitir nenhum: primeiro os firing, depois os resolved; " +
    "dentro de cada grupo, por severidade (critical, high, medium, low); no empate, o mais recente (firedAt) primeiro.",
  // A war room formata a resposta (feature 019); HTML e imagens aparecem lá como texto.
  "Formate a resposta em Markdown simples: alertas e incidentes em lista ou tabela, com a severidade por extenso e rotulada " +
    "(severidade: critical; numa tabela, o cabeçalho da coluna já rotula), sem confundir com o tier do serviço; no máximo títulos de um nível; sem HTML e sem imagens.",
]
  .map((rule) => `- ${rule}`)
  .join("\n");

/** Uma linha por ferramenta, para os prompts que precisam citá-las. O medidor de contexto reconhece este texto. */
export function describeTools(tools: readonly StructuredToolInterface[]): string {
  return tools.map((t) => `- ${t.name}: ${t.description}`).join("\n");
}
