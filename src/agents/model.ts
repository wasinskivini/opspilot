// Fábrica única do modelo (FR-006). É o único lugar que instancia um modelo de linguagem.
// As novas tentativas e a reserva ficam no `fetch` do cliente (014, contracts/model-resilience.md). `withRetry` e `withFallbacks`
// não servem: devolvem um objeto sem `bindTools` nem `withStructuredOutput`, que as estratégias usam (014, research R1).
import { ChatOpenAI } from "@langchain/openai";
import { loadOpenRouterEnv, type OpenRouterConfig } from "../config/env.ts";
import { createModelSessions, resilientFetch, type ModelSessions, type ResilientFetchOptions } from "./model-resilience.ts";

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

export interface ModelOptions extends Omit<ResilientFetchOptions, "sessions"> {
  /** Modelo de reserva, no mesmo provedor e com a mesma chave. Sem ele, só há novas tentativas no principal. */
  reserve?: string | undefined;
}

/** O modelo e as sessões que ele lê: quem atende pedidos (o grafo do /chat) abre uma sessão por pedido. */
export function createModels(
  config: OpenRouterConfig,
  { reserve, ...resilience }: ModelOptions = {},
): { model: ChatOpenAI; sessions: ModelSessions } {
  const sessions = createModelSessions({ primary: config.model, reserve });
  const model = new ChatOpenAI({
    apiKey: config.apiKey,
    model: config.model,
    temperature: 0, // fica fora de `configuration`: lá ele é ignorado
    // As repetições e o prazo são os do `resilientFetch`. Com o padrão do LangChain, um 503 gera 7 pedidos em 100 s (014, R2).
    maxRetries: 0,
    configuration: {
      baseURL: OPENROUTER_BASE_URL,
      fetch: resilientFetch({ sessions, ...resilience }),
    },
  });
  return { model, sessions };
}

/** Só o modelo, para quem não atende pedidos (arena e benches): sem sessão aberta, cada chamada recomeça pelo principal. */
export const createModel = (config: OpenRouterConfig = loadOpenRouterEnv(process.env), options?: ModelOptions): ChatOpenAI =>
  createModels(config, options).model;
