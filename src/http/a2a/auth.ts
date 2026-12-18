// Quem está chamando o A2A (021, research R4): a chave bearer de cada cliente, conferida antes de o corpo ser lido.
import { createHash, timingSafeEqual } from "node:crypto";
import type { A2aClient } from "../../config/env.ts";

type Compare = (a: Uint8Array, b: Uint8Array) => boolean;

/** O hash iguala os tamanhos: o tempo da comparação não revela o comprimento da chave. */
const digest = (key: string) => createHash("sha256").update(key).digest();

/**
 * O cliente dono da chave em `Authorization: Bearer <chave>`, ou `null`. Compara com todos os clientes, sem parar no primeiro
 * que confere. `compare` só é trocado nos testes.
 */
export function authenticate(
  header: string | undefined,
  clients: readonly A2aClient[],
  compare: Compare = timingSafeEqual,
): A2aClient | null {
  const match = /^Bearer ([A-Za-z0-9_-]+)$/i.exec(header ?? "");
  const received = digest(match?.[1] ?? "");
  let found: A2aClient | null = null;
  for (const client of clients) {
    if (compare(received, digest(client.key)) && match !== null) found = client;
  }
  return found;
}
