// Admissão das tarefas do A2A (021, data-model "Admissão"): uma por vez e um limite por hora, por cliente. Puro: quem guarda o
// estado é o handler, em memória (some num reinício, o que só afrouxa o limite por até uma hora).

export const WINDOW_MS = 3_600_000;

export interface Admission {
  /** Clientes com tarefa em andamento. */
  readonly inFlight: ReadonlySet<string>;
  /** Instantes (ms) das admissões de cada cliente na última hora, do mais antigo para o mais novo. */
  readonly recent: ReadonlyMap<string, readonly number[]>;
}

export type Admitted =
  | { ok: true; state: Admission }
  | { ok: false; reason: "busy" }
  | { ok: false; reason: "rate_limited"; retryAfterSeconds: number };

export const EMPTY_ADMISSION: Admission = Object.freeze({ inFlight: new Set<string>(), recent: new Map() });

/** Admite a tarefa de `client` em `now`, ou diz por que não. Ocupado vem antes do limite. */
export function admit(state: Admission, client: string, now: number, limit: number): Admitted {
  if (state.inFlight.has(client)) return { ok: false, reason: "busy" };
  const recent = (state.recent.get(client) ?? []).filter((at) => at > now - WINDOW_MS);
  if (recent.length >= limit) {
    // A vaga abre quando a mais antiga sai da janela; nunca 0, para o cliente não voltar na hora.
    return { ok: false, reason: "rate_limited", retryAfterSeconds: Math.max(1, Math.ceil((recent[0]! + WINDOW_MS - now) / 1000)) };
  }
  return {
    ok: true,
    state: {
      inFlight: new Set(state.inFlight).add(client),
      recent: new Map(state.recent).set(client, [...recent, now]),
    },
  };
}

/** Libera a tarefa de `client`. Chamado sempre, no `finally`. */
export function release(state: Admission, client: string): Admission {
  if (!state.inFlight.has(client)) return state;
  const inFlight = new Set(state.inFlight);
  inFlight.delete(client);
  return { inFlight, recent: state.recent };
}
