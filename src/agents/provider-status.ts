// Status de provedores externos pela página de status pública (statuspage.io, sem chave)
// (specs/005-provider-status-tool/contracts/tools.md). O único efeito é a rede, injetada como `doFetch`;
// toda falha vira uma linha legível para o agente: nunca lança.
import { z } from "zod";

export const STATUS_URL = {
  github: "https://www.githubstatus.com/api/v2/status.json",
  claudeflare: "https://www.claudeflarestatus.com/api/v2/status.json",
} as const;

export const ProviderName = z.enum(["github", "claudeflare"]);
export type ProviderName = z.infer<typeof ProviderName>;

/** Resposta da página de status: só o que interessa; campos extras são descartados. */
export const statusSchema = z.object({
  status: z.object({ indicator: z.string().trim().min(1), description: z.string().trim().min(1) }),
});
export type ProviderStatus = z.infer<typeof statusSchema>["status"];

/** Resultado da ferramenta: uma linha, sem quebra, até 300 caracteres. */
export const ProviderStatusLine = z.string().min(1).max(300).regex(/^[^\r\n]+$/);

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export const DEFAULT_PROVIDER_TIMEOUT_MS = 5000;
const MAX_ATTEMPTS = 2;
const INDICATOR_MAX = 32;
const DESCRIPTION_MAX = 200;

export type ProviderFailure =
  | { kind: "timeout" | "network" | "invalid" | "unexpected" }
  | { kind: "http"; code: number };

const LIMITATION_HINT = "Responda com base nos alertas internos e avise o plantonista da limitação";

/** Resposta não-2xx; a próxima tentativa só vale para 5xx. */
class ProviderHttpError extends Error {
  constructor(readonly code: number) {
    super(`HTTP ${code}`);
  }
}

/** Corpo que não é JSON ou não confere com `statusSchema`. */
class ProviderResponseError extends Error {}

/**
 * Consulta o status do provedor: até 2 tentativas, cada uma limitada a `timeoutMs`; só timeout, rede e
 * 5xx repetem. Nunca rejeita: o resultado é sempre uma linha (sucesso ou falha legível).
 */
export async function fetchProviderStatus(
  provider: ProviderName,
  doFetch: FetchLike = fetch,
  timeoutMs: number = DEFAULT_PROVIDER_TIMEOUT_MS,
): Promise<string> {
  try {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        return formatStatusLine(provider, await attemptStatus(STATUS_URL[provider], doFetch, timeoutMs));
      } catch (error) {
        const failure = classify(error);
        if (attempt === MAX_ATTEMPTS || !isRetryable(failure)) {
          return formatFailureLine(provider, failure, attempt, timeoutMs);
        }
      }
    }
  } catch {
    // erro imprevisto (ex.: na formatação): cai na linha genérica abaixo
  }
  return formatFailureLine(provider, { kind: "unexpected" }, 1, timeoutMs);
}

async function attemptStatus(url: string, doFetch: FetchLike, timeoutMs: number): Promise<ProviderStatus> {
  const response = await doFetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { accept: "application/json" },
  });
  if (!response.ok) throw new ProviderHttpError(response.status);
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    throw error instanceof SyntaxError ? new ProviderResponseError() : error;
  }
  const parsed = statusSchema.safeParse(body);
  if (!parsed.success) throw new ProviderResponseError();
  return parsed.data.status;
}

function classify(error: unknown): ProviderFailure {
  if (error instanceof ProviderHttpError) return { kind: "http", code: error.code };
  if (error instanceof ProviderResponseError) return { kind: "invalid" };
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return { kind: "timeout" };
  }
  return { kind: "network" };
}

function isRetryable(failure: ProviderFailure): boolean {
  if (failure.kind === "http") return failure.code >= 500;
  return failure.kind === "timeout" || failure.kind === "network";
}

/** `<provider> está <indicator> - <description>`, normalizado e cortado. */
export function formatStatusLine(provider: ProviderName, status: ProviderStatus): string {
  const indicator = clip(normalize(status.indicator), INDICATOR_MAX);
  const description = clip(normalize(status.description), DESCRIPTION_MAX);
  return ProviderStatusLine.parse(`${provider} está ${indicator} - ${description}`);
}

/** Linha de falha: 4xx diz o código; o resto diz o motivo e orienta o agente a seguir sem o status. */
export function formatFailureLine(
  provider: ProviderName,
  failure: ProviderFailure,
  attempts: number,
  timeoutMs: number,
): string {
  if (failure.kind === "http" && failure.code < 500) {
    return ProviderStatusLine.parse(`status page de ${provider} respondeu HTTP ${failure.code}`);
  }
  const suffix = attempts >= MAX_ATTEMPTS ? ` após ${attempts} tentativas` : "";
  const reason = `${REASONS[failure.kind](failure, timeoutMs)}${suffix}`;
  return ProviderStatusLine.parse(`não consegui consultar o status de ${provider} (${reason}). ${LIMITATION_HINT}`);
}

const REASONS: Record<ProviderFailure["kind"], (failure: ProviderFailure, timeoutMs: number) => string> = {
  timeout: (_, timeoutMs) => `tempo esgotado em ${timeoutMs / 1000}s`,
  network: () => "falha de rede",
  http: (failure) => `HTTP ${"code" in failure ? failure.code : "?"}`,
  invalid: () => "resposta em formato inesperado",
  unexpected: () => "erro inesperado",
};

function normalize(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
