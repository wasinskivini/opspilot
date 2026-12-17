// O id do pedido em curso, para o log (015, research R6): roteador, resumo, refletor e modelo são criados uma vez, na subida, e
// não sabem de pedido nenhum.
import { AsyncLocalStorage } from "node:async_hooks";

const storage = new AsyncLocalStorage<string>();

/** Tudo o que `run` fizer, inclusive em segundo plano, pertence ao pedido `id`. */
export const withRequestId = <T>(id: string, run: () => T): T => storage.run(id, run);

/** `undefined` fora de um pedido. */
export const currentRequestId = (): string | undefined => storage.getStore();
