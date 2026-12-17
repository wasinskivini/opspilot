// Cálculo de proximidade falso e determinístico, só para testes: cada texto tem um vetor definido pelo
// teste. Sem biblioteca nem modelo.
import { EMBEDDING_SIZE, type Embed } from "../embeddings.ts";

export interface FakeEmbed {
  embed: Embed;
  /** Textos calculados, na ordem (inclusive os que falharam). */
  calls: string[];
  /** Enquanto definido, todo cálculo falha com este erro. */
  error: Error | undefined;
  /** Enquanto definido, o cálculo espera por isto antes de responder. */
  gate: Promise<void> | undefined;
}

/** Completa com zeros até 384 posições e normaliza. */
export function vector(...head: number[]): Float32Array {
  const norm = Math.hypot(...head);
  const out = new Float32Array(EMBEDDING_SIZE);
  out.set(head.map((n) => n / norm));
  return out;
}

/**
 * Vetor cujo produto escalar com `vector(1)` é `score`. Com `axis` diferente para cada um, dois vetores
 * só se aproximam pelo produto dos seus `score`, e não viram duplicatas entre si.
 */
export function near(score: number, axis = 1): Float32Array {
  const out = new Float32Array(EMBEDDING_SIZE);
  out[0] = score;
  out[axis] = Math.sqrt(1 - score * score);
  return out;
}

/** Um texto fora de `vectors` recebe um eixo só dele: proximidade 0 com todos os outros, 1 consigo. */
export function fakeEmbed(vectors: Readonly<Record<string, Float32Array>> = {}): FakeEmbed {
  const axes = new Map<string, number>();
  const axisOf = (text: string): Float32Array => {
    if (!axes.has(text)) axes.set(text, EMBEDDING_SIZE - 1 - axes.size);
    const out = new Float32Array(EMBEDDING_SIZE);
    out[axes.get(text)!] = 1;
    return out;
  };
  const fake: FakeEmbed = {
    calls: [],
    error: undefined,
    gate: undefined,
    embed: async (text) => {
      fake.calls.push(text);
      await fake.gate;
      if (fake.error) throw fake.error;
      return Float32Array.from(vectors[text] ?? axisOf(text));
    },
  };
  return fake;
}
