// Resiliência do modelo (014, research R1 a R4, contracts/model-resilience.md): nova tentativa e modelo de reserva, feitos no
// `fetch` do cliente. As estratégias, o roteador e o resumo veem um modelo só e não sabem de nada disto.
// O estado de cada pedido (já trocou? esgotou?) fica numa sessão, aberta pelo grafo e lida pelo `fetch`.
import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as setTimeoutAsync } from "node:timers/promises";
import { failureType } from "./failure.ts";
import type { Log } from "../obs/events.ts";
import { textLog } from "../obs/logger.ts";

/** Tentativas em cada modelo, por chamada. */
export const MODEL_ATTEMPTS = 2;
/** Espera entre duas tentativas no mesmo modelo. */
export const RETRY_WAIT_MS = 500;
/** Prazo de cada tentativa, até o corpo da resposta chegar inteiro. */
export const ATTEMPT_TIMEOUT_MS = 60_000;
/** Etapa de uma chamada fora de um pedido do /chat: aprendizado, arena, benches. */
export const STANDALONE_STAGE = "chamada avulsa";

export type AttemptResult = { status: number } | { timedOut: true } | { error: unknown };
export type AttemptOutcome =
  | { outcome: "ok" }
  /** `retry`: passageira, vale repetir no mesmo modelo. `switch`: repetir não adianta. */
  | { outcome: "retry" | "switch"; failure: string };

/** Pura. `failure` é só o tipo: o texto do provedor pode repetir o pedido (009, research R3). */
export function classifyAttempt(result: AttemptResult): AttemptOutcome {
  if ("timedOut" in result) return { outcome: "switch", failure: "TIMEOUT" };
  if ("error" in result) return { outcome: "retry", failure: failureType(result.error) };
  const { status } = result;
  if (status >= 200 && status < 300) return { outcome: "ok" };
  const transient = status === 408 || status === 429 || status >= 500;
  return { outcome: transient ? "retry" : "switch", failure: `HTTP ${status}` };
}

/** A troca do principal para a reserva. Só ids, etapa e tipo. */
export interface FallbackRecord {
  node: string;
  from: string;
  to: string;
  failure: string;
  /** Tentativas feitas no principal, na chamada que trocou. */
  attempts: number;
}

/** O estado de um pedido (data-model.md "ModelSession"). */
export interface ModelSession {
  readonly primary: string;
  readonly reserve?: string | undefined;
  /** A etapa em curso, marcada por cada nó do grafo. */
  stage: string;
  /** Quem atende a próxima chamada; `none`: esgotou, e nenhuma chamada sai. */
  active: "primary" | "reserve" | "none";
  switched: FallbackRecord | null;
  lastModel: string | null;
  /** Modelos que receberam ao menos uma tentativa, na ordem. */
  tried: string[];
}

export interface ModelSessions {
  /** Abre a sessão de um pedido em volta de `run`. */
  run<T>(run: (session: ModelSession) => Promise<T>): Promise<T>;
}

export interface ModelSessionStore extends ModelSessions {
  /** A sessão do pedido em curso ou, fora de um, uma nova, só para esta chamada. */
  current(): ModelSession;
}

export function createModelSessions({ primary, reserve }: { primary: string; reserve?: string | undefined }): ModelSessionStore {
  const store = new AsyncLocalStorage<ModelSession>();
  const open = (stage: string): ModelSession => ({
    primary,
    reserve,
    stage,
    active: "primary",
    switched: null,
    lastModel: null,
    tried: [],
  });
  return {
    run(run) {
      const session = open("contexto"); // a primeira etapa do grafo
      return store.run(session, () => run(session));
    },
    current: () => store.getStore() ?? open(STANDALONE_STAGE),
  };
}

export interface ResilientFetchOptions {
  sessions: ModelSessionStore;
  /** Padrão: o `fetch` global do momento da chamada. */
  fetch?: typeof fetch | undefined;
  /** A espera entre tentativas, interrompida pelo `signal`. Padrão: `setTimeout`. */
  sleep?: ((ms: number, signal?: AbortSignal) => Promise<unknown>) | undefined;
  /** Prazo de cada tentativa. Padrão: `ATTEMPT_TIMEOUT_MS`. */
  timeoutMs?: number | undefined;
  /** Uma linha por troca e uma por esgotamento, só com ids, etapa e tipo. Padrão: stderr. */
  log?: Log | undefined;
}

/** O que uma tentativa deixou: a resposta HTTP, de sucesso ou de erro, ou o erro lançado. */
type Leftover = { response: Response } | { error: unknown };
type Attempt = { result: AttemptResult; leftover: Leftover };
type FetchInput = Parameters<typeof fetch>[0];
type Failed = { ok: false; failure: string; attempts: number; leftover: Leftover };
type ModelRun = { ok: true; response: Response } | Failed;

/**
 * O `fetch` do cliente do modelo (contracts/model-resilience.md, "Uma chamada"): até `MODEL_ATTEMPTS` tentativas no principal e,
 * se ele não responder, até `MODEL_ATTEMPTS` na reserva, com o mesmo corpo e outro `model`. Depois da troca, o resto do pedido
 * vai direto para a reserva; depois de esgotar, nada mais sai. Ao falhar, devolve a última resposta HTTP, que o SDK transforma
 * no erro de sempre, ou lança o erro.
 */
export function resilientFetch({
  sessions,
  fetch: send = (input, init) => globalThis.fetch(input, init),
  sleep = (ms, signal) => setTimeoutAsync(ms, undefined, signal ? { signal } : {}),
  timeoutMs = ATTEMPT_TIMEOUT_MS,
  log = textLog(),
}: ResilientFetchOptions): typeof fetch {
  /** Uma tentativa, até o corpo chegar inteiro: sem isso, um corpo travado passaria do prazo já fora daqui. */
  async function attempt(input: FetchInput, init: RequestInit, signal: AbortSignal | undefined): Promise<Attempt> {
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(new DOMException("O modelo não respondeu no prazo.", "TimeoutError")), timeoutMs);
    try {
      const response = await send(input, { ...init, signal: signal ? AbortSignal.any([signal, limit.signal]) : limit.signal });
      const text = await response.text();
      const { status, statusText, headers } = response;
      return { result: { status }, leftover: { response: new Response(text === "" ? null : text, { status, statusText, headers }) } };
    } catch (error) {
      signal?.throwIfAborted(); // quem chamou desistiu: não é falha do modelo
      return limit.signal.aborted
        ? { result: { timedOut: true }, leftover: { error: limit.signal.reason } }
        : { result: { error }, leftover: { error } };
    } finally {
      clearTimeout(timer);
    }
  }

  async function runModel(
    session: ModelSession,
    model: string,
    input: FetchInput,
    init: RequestInit,
    signal: AbortSignal | undefined,
  ): Promise<ModelRun> {
    for (let attempts = 1; ; attempts++) {
      signal?.throwIfAborted();
      if (!session.tried.includes(model)) session.tried.push(model);
      const { result, leftover } = await attempt(input, init, signal);
      const verdict = classifyAttempt(result);
      if (verdict.outcome === "ok") {
        session.lastModel = model;
        return { ok: true, response: settle(leftover) };
      }
      if (verdict.outcome === "switch" || attempts >= MODEL_ATTEMPTS) {
        return { ok: false, failure: verdict.failure, attempts, leftover };
      }
      try {
        await sleep(RETRY_WAIT_MS, signal);
      } catch (error) {
        signal?.throwIfAborted();
        throw error;
      }
    }
  }

  function exhaust(session: ModelSession, { failure, leftover }: Failed): Response {
    session.active = "none";
    log({ event: "model.unavailable", failure, stage: session.stage });
    return settle(leftover);
  }

  return async (input, init = {}) => {
    const session = sessions.current();
    const signal = init.signal ?? undefined;
    if (session.active === "none") throw new Error("Nenhum modelo disponível neste pedido.");

    const { primary, reserve } = session;
    if (session.active === "primary") {
      const run = await runModel(session, primary, input, init, signal);
      if (run.ok) return run.response;
      if (reserve === undefined) return exhaust(session, run);
      // Com chamadas simultâneas, outra pode ter trocado antes: vale a primeira troca.
      if (session.switched === null) {
        session.active = "reserve";
        session.switched = { node: session.stage, from: primary, to: reserve, failure: run.failure, attempts: run.attempts };
        const { failure, attempts } = run;
        log({ event: "model.fallback", from: primary, to: reserve, failure, attempts, stage: session.stage });
      }
    }
    const run = await runModel(session, reserve!, input, { ...init, body: withModel(init.body, reserve!) }, signal);
    return run.ok ? run.response : exhaust(session, run);
  };
}

function settle(leftover: Leftover): Response {
  if ("error" in leftover) throw leftover.error;
  return leftover.response;
}

/** O mesmo corpo, só com outro `model`. */
const withModel = (body: RequestInit["body"], model: string): string => JSON.stringify({ ...JSON.parse(String(body)), model });
