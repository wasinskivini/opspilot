// Validação do ambiente com zod (constituição III). As mensagens nomeiam a variável e nunca
// mostram o valor (FR-007). O .env é carregado pelo Node (--env-file-if-exists), sem dotenv.
import { z } from "zod";
import { DEFAULT_CONTEXT_BUDGET, type ContextBudget } from "../context/context-builder.ts";

export const DEFAULT_OPENROUTER_MODEL = "openai/gpt-4o-mini";

/** Base SQLite padrão (feature 004), relativa à pasta onde o comando roda. */
export const DEFAULT_DB_PATH = "./data/opspilot.db";

/** A tela (`web/`) em desenvolvimento: a única origem aceita sem configuração (feature 017). */
export const DEFAULT_CORS_ORIGIN = "http://localhost:5173";

type Env = Record<string, string | undefined>;

export class ConfigError extends Error {
  constructor(readonly variables: string[], details: string[]) {
    super(
      `Configuração inválida:\n${details.map((d) => `  - ${d}`).join("\n")}\n` +
        "Preencha o .env a partir do .env.example.",
    );
    this.name = "ConfigError";
  }
}

/** String vazia ou só espaços conta como ausente. */
const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

const required = (hint: string) =>
  z.preprocess(blankToUndefined, z.string({ error: `obrigatória (${hint})` }).trim());

const modelId = (example: string) =>
  z
    .string()
    .trim()
    .regex(/^[\w.~-]+\/[\w.:~-]+$/, { error: `deve ser um id do OpenRouter no formato provedor/modelo, ex.: ${example}` });

const OpenRouterEnv = z
  .object({
    OPENROUTER_API_KEY: required("chave do OpenRouter"),
    OPENROUTER_MODEL: z.preprocess(blankToUndefined, modelId("openai/gpt-4o-mini").default(DEFAULT_OPENROUTER_MODEL)),
    OPENROUTER_MODEL_FALLBACK: z.preprocess(blankToUndefined, modelId("anthropic/claude-haiku").optional()),
  })
  // Compara com o principal efetivo: o padrão também conta.
  .refine((env) => env.OPENROUTER_MODEL_FALLBACK !== env.OPENROUTER_MODEL, {
    path: ["OPENROUTER_MODEL_FALLBACK"],
    error: "igual a OPENROUTER_MODEL; a reserva precisa ser outro modelo",
  });

const StoreEnv = z.object({
  OPSPILOT_DB: z.preprocess(blankToUndefined, z.string().trim().default(DEFAULT_DB_PATH)),
});

const ServerEnv = z.object({
  PORT: z.preprocess(
    blankToUndefined,
    z.coerce
      .number({ error: "deve ser um inteiro entre 1 e 65535" })
      .int({ error: "deve ser um inteiro entre 1 e 65535" })
      .min(1, { error: "deve ser um inteiro entre 1 e 65535" })
      .max(65535, { error: "deve ser um inteiro entre 1 e 65535" })
      .default(3000),
  ),
  HOST: z.preprocess(blankToUndefined, z.string().trim().default("127.0.0.1")),
});

const ceiling = (standard: number) => {
  const rule = { error: "deve ser um inteiro a partir de 0" };
  return z.preprocess(blankToUndefined, z.coerce.number(rule).int(rule).min(0, rule).default(standard));
};

const ContextEnv = z.object({
  CONTEXT_BUDGET_SUMMARY: ceiling(DEFAULT_CONTEXT_BUDGET.summary),
  CONTEXT_BUDGET_HISTORY: ceiling(DEFAULT_CONTEXT_BUDGET.history),
  CONTEXT_BUDGET_MEMORIES: ceiling(DEFAULT_CONTEXT_BUDGET.memories),
});

const CONTEXT_PREFIX = "CONTEXT_BUDGET_";
const CONTEXT_NAMES: readonly string[] = Object.keys(ContextEnv.shape);
const VALID_CONTEXT_NAMES = "as válidas são CONTEXT_BUDGET_SUMMARY, CONTEXT_BUDGET_HISTORY e CONTEXT_BUDGET_MEMORIES";

/** Por que um nome com o prefixo não serve. O zod descartaria o nome em silêncio. */
const UNKNOWN_CONTEXT: Readonly<Record<string, string>> = {
  CONTEXT_BUDGET_WINDOW: "foi renomeada para CONTEXT_BUDGET_HISTORY",
  CONTEXT_BUDGET_SYSTEM: `não existe, porque as instruções do sistema nunca são cortadas; ${VALID_CONTEXT_NAMES}`,
};

interface Problem {
  name: string;
  detail: string;
}

function check<S extends z.ZodType>(schema: S, env: Env): { data: z.infer<S> } | { problems: Problem[] } {
  const parsed = schema.safeParse(env);
  if (parsed.success) return { data: parsed.data };
  const names = [...new Set(parsed.error.issues.map((i) => String(i.path[0])))];
  return {
    problems: names.map((name) => ({ name, detail: parsed.error.issues.find((i) => i.path[0] === name)!.message })),
  };
}

const configError = (problems: readonly Problem[]) =>
  new ConfigError(
    problems.map((p) => p.name),
    problems.map((p) => `${p.name}: ${p.detail}`),
  );

function parseEnv<S extends z.ZodType>(schema: S, env: Env): z.infer<S> {
  const result = check(schema, env);
  if ("problems" in result) throw configError(result.problems);
  return result.data;
}

export interface OpenRouterConfig {
  apiKey: string;
  model: string;
  /** Modelo de reserva (feature 014). Ausente: sem reserva. Só o servidor a usa. */
  fallback?: string;
}

export function loadOpenRouterEnv(env: Env): OpenRouterConfig {
  const parsed = parseEnv(OpenRouterEnv, env);
  const { OPENROUTER_API_KEY: apiKey, OPENROUTER_MODEL: model, OPENROUTER_MODEL_FALLBACK: fallback } = parsed;
  return { apiKey, model, ...(fallback === undefined ? {} : { fallback }) };
}

export interface StoreConfig {
  /** Caminho do arquivo SQLite, ou ":memory:". */
  dbPath: string;
}

/** Local da base SQLite (feature 004): OPSPILOT_DB, padrão ./data/opspilot.db. */
export function loadStoreEnv(env: Env): StoreConfig {
  return { dbPath: parseEnv(StoreEnv, env).OPSPILOT_DB };
}

export interface ServerConfig {
  port: number;
  host: string;
}

/** Porta e host do servidor HTTP (feature 003). Padrão: 127.0.0.1:3000. */
export function loadServerEnv(env: Env): ServerConfig {
  const parsed = parseEnv(ServerEnv, env);
  return { port: parsed.PORT, host: parsed.HOST };
}

/**
 * Tetos do contexto do /chat (feature 012), em tokens estimados. Zero remove a seção.
 * Um nome com o prefixo `CONTEXT_BUDGET_` que não seja um dos três também é erro; em branco, é ignorado.
 */
export function loadContextEnv(env: Env): ContextBudget {
  const unknown = Object.keys(env)
    .filter((name) => name.startsWith(CONTEXT_PREFIX) && !CONTEXT_NAMES.includes(name))
    .filter((name) => blankToUndefined(env[name]) !== undefined)
    .sort()
    .map((name) => ({ name, detail: UNKNOWN_CONTEXT[name] ?? `não existe; ${VALID_CONTEXT_NAMES}` }));
  const result = check(ContextEnv, env);
  const problems = [...("problems" in result ? result.problems : []), ...unknown];
  if (problems.length > 0 || "problems" in result) throw configError(problems);
  const parsed = result.data;
  return {
    summary: parsed.CONTEXT_BUDGET_SUMMARY,
    history: parsed.CONTEXT_BUDGET_HISTORY,
    memories: parsed.CONTEXT_BUDGET_MEMORIES,
  };
}

/** Uma origem como o navegador a escreve: protocolo, host e porta, sem caminho, curinga nem barra final. */
function isOrigin(item: string): boolean {
  if (!/^https?:\/\//.test(item) || item.includes("*") || !URL.canParse(item)) return false;
  return new URL(item).origin === item;
}

const CorsEnv = z.object({
  OPSPILOT_CORS_ORIGINS: z.preprocess(
    blankToUndefined,
    z
      .string()
      .default(DEFAULT_CORS_ORIGIN)
      .transform((list) => list.split(",").map((item) => item.trim()))
      .superRefine((items, ctx) => {
        const at = items.findIndex((item) => !isOrigin(item));
        if (at < 0) return;
        ctx.addIssue({
          code: "custom",
          message: `o item ${at + 1} deve ser uma origem exata, com http ou https e sem caminho, ex.: https://exemplo.github.io`,
        });
      }),
  ),
});

/** De onde um navegador pode chamar a API (feature 017). Não há como liberar todas: ela não tem autenticação. */
export function loadCorsEnv(env: Env): string[] {
  return parseEnv(CorsEnv, env).OPSPILOT_CORS_ORIGINS;
}

// ---------------------------------------------------------------------------------------------
// A2A (feature 021, specs/021-a2a-server/contracts/configuration.md)
// ---------------------------------------------------------------------------------------------

export const DEFAULT_A2A_TASKS_PER_HOUR = 30;

export const A2aPermission = z.enum(["read", "write"]);
export type A2aPermission = z.infer<typeof A2aPermission>;

/** Um agente de fora autorizado (data-model.md `A2aClient`). A chave nunca sai deste objeto. */
export const A2aClient = z.object({
  name: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/),
  permission: A2aPermission,
  key: z.string().regex(/^[A-Za-z0-9_-]{32,256}$/),
});
export type A2aClient = z.infer<typeof A2aClient>;

export interface A2aConfig {
  /** Vazia: A2A desabilitado (FR-001). */
  clients: A2aClient[];
  tasksPerHour: number;
  /** Publicado no cartão. */
  url: string;
}

const CLIENT_FORMAT =
  "deve ser nome:permissão:chave, com permissão read ou write e chave de 32 a 256 caracteres (letras, números, _ e -)";

/** A primeira repetição de `key` entre os clientes, como as posições (base 1) dos dois itens. */
function firstRepeat(clients: readonly A2aClient[], key: (c: A2aClient) => string): [number, number] | null {
  for (let j = 1; j < clients.length; j++) {
    const i = clients.findIndex((c) => key(c) === key(clients[j]!));
    if (i < j) return [i + 1, j + 1];
  }
  return null;
}

const A2aEnv = z.object({
  OPSPILOT_A2A_CLIENTS: z.preprocess(
    blankToUndefined,
    z
      .string()
      .optional()
      .transform((list, ctx) => {
        if (list === undefined) return [];
        const items = list.split(",").map((item) => item.trim());
        const clients: A2aClient[] = [];
        for (const [at, item] of items.entries()) {
          const [name, permission, key, ...rest] = item.split(":");
          const parsed = A2aClient.safeParse({ name, permission, key });
          // A mensagem leva só a posição: o item contém a chave.
          if (rest.length > 0 || !parsed.success) {
            ctx.addIssue({ code: "custom", message: `o item ${at + 1} ${CLIENT_FORMAT}` });
            return z.NEVER;
          }
          clients.push(parsed.data);
        }
        const sameKey = firstRepeat(clients, (c) => c.key);
        if (sameKey) ctx.addIssue({ code: "custom", message: `os itens ${sameKey[0]} e ${sameKey[1]} têm a mesma chave` });
        const sameName = firstRepeat(clients, (c) => c.name);
        if (sameName) ctx.addIssue({ code: "custom", message: `os itens ${sameName[0]} e ${sameName[1]} têm o mesmo nome` });
        return clients;
      }),
  ),
  OPSPILOT_A2A_TASKS_PER_HOUR: z.preprocess(
    blankToUndefined,
    z.coerce
      .number({ error: "deve ser um inteiro de 1 a 1000" })
      .int({ error: "deve ser um inteiro de 1 a 1000" })
      .min(1, { error: "deve ser um inteiro de 1 a 1000" })
      .max(1000, { error: "deve ser um inteiro de 1 a 1000" })
      .default(DEFAULT_A2A_TASKS_PER_HOUR),
  ),
  OPSPILOT_A2A_URL: z.preprocess(
    blankToUndefined,
    z
      .string()
      .trim()
      .refine((url) => /^https?:\/\//.test(url) && URL.canParse(url), {
        error: "deve ser uma URL absoluta com http ou https, ex.: https://opspilot.exemplo.com/a2a",
      })
      .optional(),
  ),
});

/**
 * Clientes do A2A (feature 021). Sem `OPSPILOT_A2A_CLIENTS`, `clients` vem vazia e o A2A fica desabilitado; as outras
 * variáveis são validadas mesmo assim. O endereço padrão é o do próprio servidor.
 */
export function loadA2aEnv(env: Env, server: ServerConfig): A2aConfig {
  const parsed = parseEnv(A2aEnv, env);
  return {
    clients: parsed.OPSPILOT_A2A_CLIENTS,
    tasksPerHour: parsed.OPSPILOT_A2A_TASKS_PER_HOUR,
    url: parsed.OPSPILOT_A2A_URL ?? `http://${server.host.includes(":") ? `[${server.host}]` : server.host}:${server.port}/a2a`,
  };
}
