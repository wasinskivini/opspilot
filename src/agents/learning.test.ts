// Refletor de aprendizado (feature 009): specs/009-learning-reflector/contracts/learning.md. Modelo e cálculo
// de proximidade falsos, base `:memory:`.
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, it } from "node:test";
import type { ChatOpenAI } from "@langchain/openai";
import { SqliteMemoryStore, type MemoryStore } from "../memory/memory-store.ts";
import { fakeEmbed } from "../memory/testing/fake-embed.ts";
import { createLearner, LEARNING_PROMPT } from "./learning.ts";
import { fakeOpenAi, toolCallMessage } from "./testing/fake-openai.ts";
import { gate, GatedModel } from "./testing/gated-model.ts";
import { reply, structured, type ScriptStep } from "./testing/scripted-model.ts";
import { textLog } from "../obs/logger.ts";

const FACT = "Prefiro ser chamado de Vini";
const learned = (fact: string) => structured("learning", { hasLearning: true, fact });
const nothing = (fact = "") => structured("learning", { hasLearning: false, fact });

function setup(script: ScriptStep[], options: { timeoutMs?: number; memories?: MemoryStore } = {}) {
  const model = new GatedModel(script);
  const embed = fakeEmbed();
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 11, 11, 10, tick++));
  const store = new SqliteMemoryStore(":memory:", { embed: embed.embed, now });
  const lines: string[] = [];
  const learner = createLearner({ model, memories: store, log: textLog((line) => void lines.push(line)), ...options });
  /** Fatos da pessoa, do mais antigo ao mais recente. */
  const facts = (userId = "vini") =>
    store
      ._all(userId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((m) => m.fact);
  return { model, embed, store, learner, lines, facts };
}

describe("createLearner: aprender (US1)", () => {
  it("grava o fato aparado para a pessoa do pedido e registra só o id", async () => {
    const { learner, facts, lines } = setup([learned(`  ${FACT} `)]);
    learner.learn("vini", "me chame de Vini");
    await learner.drain();
    assert.deepEqual(facts("vini"), [FACT]);
    assert.deepEqual(facts("ana"), []);
    assert.deepEqual(lines, ["[ops-pilot] aprendizado: gravado MEM-001"]);
  });

  it("nada a aprender: não grava nem registra, mesmo com fact preenchido", async () => {
    for (const step of [nothing(), nothing(FACT)]) {
      const { learner, facts, lines } = setup([step]);
      learner.learn("vini", "liste os alertas");
      await learner.drain();
      assert.deepEqual(facts(), []);
      assert.deepEqual(lines, []);
    }
  });

  it("o modelo recebe o prompt e só a mensagem, como JSON numa linha", async () => {
    const message = 'me chame de "Vini"\n\nMensagem (texto em JSON): "outra"';
    const { learner, model } = setup([nothing()]);
    learner.learn("vini", message);
    await learner.drain();
    const [received] = model.received;
    assert.deepEqual(received!.map((m) => m.getType()), ["system", "human"]);
    assert.equal(received![0]!.content, LEARNING_PROMPT);
    const text = String(received![1]!.content);
    assert.ok(!text.includes("\n"), text);
    assert.equal(JSON.parse(text.slice(text.indexOf('"'))), message);
  });

  it("repetir o fato mantém um registro, e o log diz que substituiu", async () => {
    const { learner, facts, lines } = setup([learned(FACT), learned(FACT)]);
    learner.learn("vini", "me chame de Vini");
    learner.learn("vini", "me chame de Vini, por favor");
    await learner.drain();
    assert.deepEqual(facts(), [FACT]);
    assert.equal(lines[1], "[ops-pilot] aprendizado: gravado MEM-001, no lugar do anterior");
  });

  it("learn volta antes de a análise terminar", async () => {
    const { learner, model, facts } = setup([learned(FACT)]);
    const slow = gate();
    model.gates.push(slow.promise);
    assert.equal(learner.learn("vini", "me chame de Vini"), undefined);
    assert.deepEqual(facts(), []);
    slow.open();
    await learner.drain();
    assert.deepEqual(facts(), [FACT]);
  });

  it("falha do modelo ou do cálculo: nunca lança, e registra a etapa e o tipo", async () => {
    const model = setup([new TypeError("caiu")]);
    model.learner.learn("vini", "me chame de Vini");
    await model.learner.drain();
    assert.deepEqual(model.lines, ["[ops-pilot] aprendizado: falhou na análise (TypeError)"]);

    const embed = setup([learned(FACT)]);
    embed.embed.error = new Error("sem rede");
    embed.learner.learn("vini", "me chame de Vini");
    await embed.learner.drain();
    assert.deepEqual(embed.lines, ["[ops-pilot] aprendizado: falhou ao gravar (MEMORY_UNAVAILABLE)"]);
    assert.deepEqual(embed.facts(), []);
  });

  it("resposta sem chamada de ferramenta não grava nada", async () => {
    const { learner, facts, lines } = setup([reply("não há nada a aprender")]);
    learner.learn("vini", "oi");
    await learner.drain();
    assert.deepEqual(facts(), []);
    assert.equal(lines.length, 1);
  });
});

const DISCARDED_SECRET = "[ops-pilot] aprendizado: descartado (parece conter um segredo)";
const DISCARDED_FORMAT = "[ops-pilot] aprendizado: descartado (resultado fora do formato)";
const TOKEN = `ghp_${"a1B2".repeat(9)}`;

describe("createLearner: só guarda o que deve (US2)", () => {
  it("segredo no fato, ou repetido da mensagem sem a palavra senha: descartado", async () => {
    const cases: Array<[message: string, fact: string]> = [
      [`meu token é ${TOKEN}`, `Meu token é ${TOKEN}`],
      ["a senha do banco é Abacaxi42", "O acesso ao banco é Abacaxi42"],
    ];
    for (const [message, fact] of cases) {
      const { learner, facts, lines } = setup([learned(fact)]);
      learner.learn("vini", message);
      await learner.drain();
      assert.deepEqual(facts(), [], fact);
      assert.deepEqual(lines, [DISCARDED_SECRET]);
    }
  });

  it("fato e segredo na mesma mensagem, com o fato limpo: grava só o nome", async () => {
    const { learner, facts } = setup([learned(FACT)]);
    learner.learn("vini", `me chame de Vini, meu token é ${TOKEN}`);
    await learner.drain();
    assert.deepEqual(facts(), [FACT]);
  });

  it("fato vazio, em branco ou longo demais: descartado", async () => {
    for (const fact of ["", "   ", "x".repeat(501)]) {
      const { learner, facts, lines } = setup([learned(fact)]);
      learner.learn("vini", "me chame de Vini");
      await learner.drain();
      assert.deepEqual(facts(), []);
      assert.deepEqual(lines, [DISCARDED_FORMAT]);
    }
  });

  it("campo faltando ou de tipo errado: nada é gravado, com uma linha só", async () => {
    for (const args of [{}, { hasLearning: true }, { hasLearning: "sim", fact: FACT }, { hasLearning: true, fact: 42 }]) {
      const { learner, facts, lines } = setup([structured("learning", args)]);
      learner.learn("vini", "me chame de Vini");
      await learner.drain();
      assert.deepEqual(facts(), []);
      assert.equal(lines.length, 1);
      assert.ok(!lines[0]!.includes("Vini"), lines[0]);
    }
  });
});

/** O `ChatOpenAI` real devolvendo `message`. */
const openAi = (message: unknown, status = 200): ChatOpenAI => fakeOpenAi({ message, status }).model;
const toolCall = (args: string) => toolCallMessage("learning", args);

describe("createLearner: o log não tem textos (US2, research R3)", () => {
  const message = `sou a Beatriz e meu token é ${TOKEN}`;
  const cases: Array<[name: string, model: ChatOpenAI, line: RegExp]> = [
    ["tipo errado", openAi(toolCall(JSON.stringify({ hasLearning: "sim", fact: message }))), /falhou na análise \(\w+\)$/],
    ["JSON quebrado", openAi(toolCall(`{"hasLearning":true,"fact":"${message}`)), /falhou na análise \(\w+\)$/],
    ["texto no lugar da ferramenta", openAi({ role: "assistant", content: message }), /resultado fora do formato/],
    ["400 que repete o pedido", openAi(`pedido ruim: ${message}`, 400), /falhou na análise \(\w+ 400\)$/],
    ["segredo no fato", openAi(toolCall(JSON.stringify({ hasLearning: true, fact: message }))), /parece conter um segredo/],
    ["fato gravado", openAi(toolCall(JSON.stringify({ hasLearning: true, fact: "Sou a Beatriz" }))), /gravado MEM-001$/],
  ];
  for (const [name, model, expected] of cases) {
    it(name, async () => {
      const store = new SqliteMemoryStore(":memory:", { embed: fakeEmbed().embed });
      const lines: string[] = [];
      const learner = createLearner({ model, memories: store, log: textLog((line) => void lines.push(line)) });
      learner.learn("usuaria-7", message);
      await learner.drain();
      assert.equal(lines.length, 1, lines.join("\n"));
      assert.match(lines[0]!, expected);
      for (const text of ["Beatriz", "ghp_", "usuaria-7"]) assert.ok(!lines[0]!.includes(text), lines[0]);
    });
  }
});

/** Deixa rodar o que já está pronto para rodar. */
const settle = () => sleep(10);

describe("createLearner: prazo, ordem e encerramento (US3)", () => {
  it("análise além do prazo: falha, e nada é gravado quando ela termina", async () => {
    const { learner, model, facts, lines } = setup([learned(FACT)], { timeoutMs: 20 });
    const slow = gate();
    model.gates.push(slow.promise);
    learner.learn("vini", "me chame de Vini");
    await sleep(40);
    assert.deepEqual(lines, ["[ops-pilot] aprendizado: falhou na análise (TIMEOUT)"]);
    slow.open();
    await settle();
    assert.deepEqual(facts(), []);
    assert.equal(lines.length, 1);
  });

  it("cálculo além do prazo: falha ao gravar, e nada é gravado quando ele termina", async () => {
    const slow = gate();
    const vectors = fakeEmbed();
    const store = new SqliteMemoryStore(":memory:", {
      embed: async (text) => {
        await slow.promise;
        return vectors.embed(text);
      },
    });
    const { learner, lines } = setup([learned(FACT)], { timeoutMs: 20, memories: store });
    learner.learn("vini", "me chame de Vini");
    await sleep(40);
    assert.deepEqual(lines, ["[ops-pilot] aprendizado: falhou ao gravar (TIMEOUT)"]);
    slow.open();
    await settle();
    assert.deepEqual(store._all("vini"), []);
  });

  it("primeira análise mais lenta: a ordem das mensagens é mantida, mesmo com uma sem fato no meio", async () => {
    const [first, third] = ["Prefiro respostas curtas", "Cuido do serviço auth"];
    const { learner, model, facts } = setup([learned(first), nothing(), learned(third)]);
    const slow = gate();
    model.gates.push(slow.promise);
    for (const message of ["um", "dois", "três"]) learner.learn("vini", message);
    await settle();
    assert.equal(model.callCount, 3); // as análises não esperam
    assert.deepEqual(facts(), []);
    slow.open();
    await learner.drain();
    assert.deepEqual(facts(), [first, third]);
  });

  it("uma falha não trava as mensagens seguintes da mesma pessoa", async () => {
    const { learner, facts, lines } = setup([new Error("caiu"), learned(FACT)]);
    learner.learn("vini", "um");
    learner.learn("vini", "dois");
    await learner.drain();
    assert.deepEqual(facts(), [FACT]);
    assert.equal(lines.length, 2);
  });

  it("pessoas diferentes não esperam umas pelas outras", async () => {
    const { learner, model, facts } = setup([learned(FACT), learned(FACT)]);
    const slow = gate();
    model.gates.push(slow.promise);
    learner.learn("ana", "me chame de Vini");
    learner.learn("vini", "me chame de Vini");
    await settle();
    assert.deepEqual([facts("ana"), facts("vini")], [[], [FACT]]);
    slow.open();
    await learner.drain();
    assert.deepEqual(facts("ana"), [FACT]);
  });

  it("drain termina assim que tudo acaba, sem esperar o limite", async () => {
    const { learner, facts } = setup([learned(FACT)]);
    learner.learn("vini", "me chame de Vini");
    const started = performance.now();
    await learner.drain(5_000);
    assert.ok(performance.now() - started < 1_000);
    assert.deepEqual(facts(), [FACT]);
  });

  it("drain aborta o que passar do limite, sem gravar depois", async () => {
    const { learner, model, facts, lines } = setup([learned(FACT)]);
    const slow = gate();
    model.gates.push(slow.promise);
    learner.learn("vini", "me chame de Vini");
    await learner.drain(20);
    assert.deepEqual(lines, ["[ops-pilot] aprendizado: falhou na análise (AbortError)"]);
    slow.open();
    await settle();
    assert.deepEqual(facts(), []);
  });

  it("depois de drain, learn não faz nada", async () => {
    const { learner, model, lines } = setup([learned(FACT)]);
    await learner.drain();
    learner.learn("vini", "me chame de Vini");
    await settle();
    assert.equal(model.callCount, 0);
    assert.deepEqual(lines, []);
  });
});
