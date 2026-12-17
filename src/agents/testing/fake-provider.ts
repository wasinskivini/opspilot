// O OpenRouter com a rede trocada, só para testes: responde conforme o modelo pedido no corpo (014). Serve de `fetch` para a
// fábrica do modelo, com o `ChatOpenAI` real por cima.
import { responseBody, type ProviderReply, type SentBody } from "./fake-openai.ts";

/**
 * Uma resposta, um status de erro, um erro de rede, ou um provedor travado: `hang` antes dos cabeçalhos, `hang-body` depois
 * deles. Como o `fetch` real, o travado só termina pelo `signal`.
 */
export type ProviderAnswer = ProviderReply | number | Error | "hang" | "hang-body";

export interface FakeProvider {
  fetch: typeof fetch;
  /** O `model` de cada pedido HTTP, na ordem. */
  models: string[];
  /** Os corpos, como foram enviados. */
  bodies: string[];
  /** Quantos pedidos travados ninguém cancelou. */
  pending(): number;
}

/** `nth`: quantos pedidos este modelo já recebeu, contando este. */
export function fakeProvider(answer: (model: string, body: SentBody, nth: number) => ProviderAnswer): FakeProvider {
  const models: string[] = [];
  const bodies: string[] = [];
  let pending = 0;
  const json = { "content-type": "application/json" };
  return {
    models,
    bodies,
    pending: () => pending,
    async fetch(_url, init) {
      const raw = String(init?.body);
      const body = JSON.parse(raw) as SentBody & { model: string };
      const signal = init?.signal;
      signal?.throwIfAborted();
      models.push(body.model);
      bodies.push(raw);
      const aborted = (reject: (reason: unknown) => void) => {
        pending++;
        signal?.addEventListener("abort", () => (pending--, reject(signal.reason)), { once: true });
      };

      const reply = answer(body.model, body, models.filter((m) => m === body.model).length);
      if (reply instanceof Error) throw reply;
      if (reply === "hang") return new Promise<Response>((_, reject) => aborted(reject));
      if (reply === "hang-body") {
        return new Response(new ReadableStream({ start: (c) => void aborted((reason) => c.error(reason)) }), { status: 200, headers: json });
      }
      const full = typeof reply === "number" ? { message: "fora do ar", status: reply } : reply;
      return new Response(JSON.stringify(responseBody(full, models.length)), { status: full.status ?? 200, headers: json });
    },
  };
}
