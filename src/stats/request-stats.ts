// Estatísticas dos pedidos do /chat e do A2A (016 e 021, specs/016-request-stats/contracts/http.md). Service, tudo puro: a janela, os grupos, os
// percentis e o custo. Quem lê a base é o store, e quem sabe de HTTP é o servidor.
import type { RequestFacts } from "../store/request-store.ts";

const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

/** Um inteiro de 1 a 99999 e a unidade: `30m`, `24h`, `7d`. */
export const SINCE = /^([1-9]\d{0,4})([mhd])$/;
export const DEFAULT_SINCE = "24h";

/** O instante em que a janela começa, como as datas do registro. @throws RangeError fora do formato de `SINCE` */
export function windowStart(since: string, now: Date): string {
  const match = SINCE.exec(since);
  if (match === null) throw new RangeError("since fora do formato");
  return new Date(now.getTime() - Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS]).toISOString();
}

/** Os modelos sem custo do OpenRouter: os de final `:free` e o roteador que escolhe entre eles. */
export const isFree = (model: string): boolean => model.endsWith(":free") || model === "openrouter/free";

/**
 * Custo em dólares, ou `null` se não dá para saber. Só o gratuito é conhecido: o registro não tem os tokens de saída nem os
 * preços. Um pedido que trocou de modelo pode ter usado os dois.
 */
const costOf = ({ model, switchedFrom }: RequestFacts): number | null =>
  model !== null && isFree(model) && (switchedFrom === null || isFree(switchedFrom)) ? 0 : null;

/** Posição mais próxima (nearest rank): sempre um valor que aconteceu. `null` sem valores. */
export function percentile(values: readonly number[], p: number): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] ?? null;
}

export interface Summary {
  total: number;
  errors: number;
  promptTokens: number | null;
  costUsd: number | null;
  durationMs: { p50: number | null; p95: number | null };
  /** Pedidos que ficaram fora de cada soma, por não se saber o valor. */
  unknown: { promptTokens: number; costUsd: number };
}

/** A soma do que se conhece; `null` se há valores e nenhum é conhecido. */
function sumKnown(values: ReadonlyArray<number | null>): { sum: number | null; unknown: number } {
  const known = values.filter((value) => value !== null);
  const sum = known.length === 0 && values.length > 0 ? null : known.reduce((a, b) => a + b, 0);
  return { sum, unknown: values.length - known.length };
}

function summarize(requests: readonly RequestFacts[]): Summary {
  const tokens = sumKnown(requests.map((r) => r.promptTokens));
  const cost = sumKnown(requests.map(costOf));
  // De quem saiu, o tempo é o de quanto a pessoa esperou até desistir, e não o de uma resposta.
  const durations = requests.filter((r) => r.outcome !== "client_closed").map((r) => r.durationMs);
  return {
    total: requests.length,
    errors: requests.filter((r) => r.outcome === "failed").length,
    promptTokens: tokens.sum,
    costUsd: cost.sum,
    durationMs: { p50: percentile(durations, 50), p95: percentile(durations, 95) },
    unknown: { promptTokens: tokens.unknown, costUsd: cost.unknown },
  };
}

/** Um resumo por valor de `key`, do grupo com mais pedidos para o com menos; no empate, pelo nome. */
function groupBy(requests: readonly RequestFacts[], key: (r: RequestFacts) => string | null) {
  return [...new Set(requests.map(key))]
    .map((name) => ({ name, summary: summarize(requests.filter((r) => key(r) === name)) }))
    .sort((a, b) => b.summary.total - a.summary.total || (a.name ?? "").localeCompare(b.name ?? ""));
}

/** Os canais por onde um pedido chega (021): o `/chat` ou um cliente do A2A. */
export const CHANNELS = ["chat", "a2a"] as const;
const channelOf = (r: RequestFacts): (typeof CHANNELS)[number] => (r.client === null ? "chat" : "a2a");

export function requestStats(requests: readonly RequestFacts[]) {
  const fromClients = requests.filter((r) => r.client !== null);
  return {
    ...summarize(requests),
    byRoute: groupBy(requests, (r) => r.route).map(({ name, summary }) => ({ route: name, ...summary })),
    byModel: groupBy(requests, (r) => r.model).map(({ name, summary }) => ({ model: name, ...summary })),
    // Os dois canais sempre, nesta ordem, mesmo vazios: quem lê compara sem procurar.
    byChannel: CHANNELS.map((channel) => ({ channel, ...summarize(requests.filter((r) => channelOf(r) === channel)) })),
    byClient: groupBy(fromClients, (r) => r.client).map(({ name, summary }) => ({ client: name!, ...summary })),
  };
}
