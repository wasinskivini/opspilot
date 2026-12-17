// Recall com o modelo real (feature 008, FR-022): acha um fato pelo sentido, sem palavra em comum.
// Usa só o modelo já baixado em data/models (`npm run model`); nunca acessa a rede. Sem ele, pula.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEmbed, loadModel, type Extractor } from "./embeddings.ts";
import { SqliteMemoryStore } from "./memory-store.ts";

/** Conjunto de referência fixado antes da medição: specs/008-semantic-memory/research.md, R1. */
const PAIRS: ReadonlyArray<readonly [fact: string, question: string]> = [
  ["Cuido do time de pagamentos", "quais cobranças estão sob minha responsabilidade?"],
  ["Prefiro ser chamado de Vini", "qual é o meu nome?"],
  ["Estou de férias na última semana de dezembro", "posso folgar no natal?"],
  ["Só quero receber ligação depois da meia-noite se for crítico", "quando devo ser acordado de madrugada?"],
  ["Moro em Lisboa", "em que fuso horário eu estou?"],
  ["Não sei programar em Java", "quais linguagens eu domino?"],
  ["Meu gestor é o Carlos", "para quem eu devo escalar um problema?"],
  ["Gosto de respostas curtas e diretas", "como você deve escrever para mim?"],
  ["Uso um MacBook com tela pequena", "que computador eu tenho?"],
  ["Trabalho de casa às sextas-feiras", "em que dias vou ao escritório?"],
];

const UNRELATED = [
  "liste os alertas disparando",
  "abra um incidente sev2 para o checkout-api",
  "qual é o runbook do serviço auth?",
  "o GitHub está fora do ar?",
  "resolva o INC-001 com o resumo: rollback do deploy",
];

/** Só a falta do modelo permite pular; qualquer outra falha de carga reprova. */
async function loadLocal(): Promise<Extractor | undefined> {
  try {
    return await loadModel({ localOnly: true });
  } catch (error) {
    if (error instanceof Error && error.name === "ModelFileNotFoundError") return undefined;
    throw error;
  }
}

const extractor = await loadLocal();
const skip = extractor === undefined ? "modelo ausente em data/models: rode `npm run model`" : false;

async function storeWith(facts: readonly string[]): Promise<SqliteMemoryStore> {
  const store = new SqliteMemoryStore(":memory:", { embed: createEmbed(async () => extractor!) });
  for (const fact of facts) await store.remember("vini", fact);
  return store;
}

const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu));

describe("recall com o modelo real", { skip }, () => {
  it("acha o fato sem nenhuma palavra em comum com a pergunta", async () => {
    const [fact, question] = PAIRS[1]!;
    assert.deepEqual([...words(fact)].filter((w) => words(question).has(w)), []);

    const store = await storeWith([fact]);
    const found = await store.recall("vini", question);
    assert.deepEqual(found.map((m) => m.fact), [fact]);
    store.close();
  });

  it("SC-001: em pelo menos 8 de 10 perguntas, o fato certo está entre os lembrados", async (t) => {
    const store = await storeWith(PAIRS.map(([fact]) => fact));
    const missed: string[] = [];
    for (const [fact, question] of PAIRS) {
      const found = await store.recall("vini", question);
      if (!found.some((m) => m.fact === fact)) missed.push(question);
    }
    store.close();
    t.diagnostic(`acertos: ${PAIRS.length - missed.length}/${PAIRS.length}`);
    assert.ok(PAIRS.length - missed.length >= 8, `sem o fato certo: ${missed.join(" | ")}`);
  });

  it("SC-002: em pelo menos 4 de 5 mensagens sem relação, nada é lembrado", async (t) => {
    const store = await storeWith(PAIRS.map(([fact]) => fact));
    const noisy: string[] = [];
    for (const message of UNRELATED) {
      if ((await store.recall("vini", message)).length > 0) noisy.push(message);
    }
    store.close();
    t.diagnostic(`sem ruído: ${UNRELATED.length - noisy.length}/${UNRELATED.length}`);
    assert.ok(UNRELATED.length - noisy.length >= 4, `trouxeram fatos: ${noisy.join(" | ")}`);
  });
});
