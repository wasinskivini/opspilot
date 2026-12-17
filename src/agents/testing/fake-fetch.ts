// Rede falsa para testes: cada chamada consome um passo roteirizado e devolve um `Response` nativo,
// rejeita, ou fica pendente até o `signal` abortar (simula o servidor que não responde).
import type { FetchLike } from "../provider-status.ts";

export type FakeStep =
  | { status?: number; body?: unknown; text?: string }
  | { reject: unknown }
  | { jsonReject: unknown }
  | "hang";

export interface FakeFetch extends FetchLike {
  calls: { url: string; init: RequestInit }[];
}

export function fakeFetch(...steps: FakeStep[]): FakeFetch {
  const calls: FakeFetch["calls"] = [];
  const fn = async (url: string, init: RequestInit): Promise<Response> => {
    const step = steps[calls.length];
    calls.push({ url, init });
    if (step === undefined) throw new Error(`fakeFetch: chamada inesperada #${calls.length} (${url})`);
    if (step === "hang") return hang(init.signal);
    if ("reject" in step) throw step.reject;
    if ("jsonReject" in step) {
      const response = new Response("{}", { status: 200 });
      Object.defineProperty(response, "json", { value: () => Promise.reject(step.jsonReject) });
      return response;
    }
    const text = step.text ?? JSON.stringify(step.body);
    return new Response(text, { status: step.status ?? 200 });
  };
  return Object.assign(fn, { calls });
}

/** Corpo statuspage.io mínimo, com o campo `page` que a ferramenta descarta. */
export function statusBody(indicator: string, description: string): { body: unknown } {
  return { body: { page: { id: "x", name: "Fake" }, status: { indicator, description } } };
}

/**
 * Pendente até o `signal` abortar. O timer de `AbortSignal.timeout` não segura o event loop (num fetch
 * real, o socket segura); aqui um intervalo faz esse papel até o aborto.
 */
function hang(signal: AbortSignal | null | undefined): Promise<Response> {
  return new Promise((_, reject) => {
    if (!signal) return reject(new Error("fakeFetch: passo 'hang' exige signal"));
    if (signal.aborted) return reject(signal.reason);
    const keepAlive = setInterval(() => {}, 1_000);
    signal.addEventListener(
      "abort",
      () => {
        clearInterval(keepAlive);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}
