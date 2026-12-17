// Summary-bench (feature 011): specs/011-history-summary/contracts/summary-bench.md. Modelo falso, sem pausas.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BaseMessage } from "@langchain/core/messages";
import { readSummaryRequest } from "./agents/testing/echo-summary.ts";
import { reply, ScriptedModel } from "./agents/testing/scripted-model.ts";
import { CONVERSATION, formatReport, ITEMS, measure, score } from "./summary-bench.ts";

const isSummary = (messages: BaseMessage[]) => String(messages[0]!.content).startsWith("Comprima o trecho");
const lastLine = (messages: BaseMessage[]) => String(messages.at(-1)!.content).split("\n").at(-1)!;

/** Um modelo que resume com `summary` e responde as perguntas com `answer`. */
const model = (summary: (n: number) => string | Error, answer: (question: string) => string | Error) => {
  let summaries = 0;
  return new ScriptedModel(
    [
      (messages) => {
        const said = isSummary(messages) ? summary(++summaries) : answer(lastLine(messages));
        return said instanceof Error ? said : reply(said);
      },
    ],
    { repeatLast: true },
  );
};
/** Responde certo: a pergunta da NordPay pede um "não"; as outras, o trecho dito na conversa. */
const right = (question: string) => {
  const item = ITEMS.find((i) => i.question === question)!;
  return item.accept.test(item.said) ? `Foi dito: ${item.said}` : "Não, você já ligou.";
};
const rows = (results: Awaited<ReturnType<typeof measure>>) =>
  score(results).map(({ hits, total, failures, ok }) => [hits, total, failures, ok]);

describe("summary-bench: conversa de referência", () => {
  it("44 turnos, com os 10 itens ditos nos 4 primeiros e em nenhum outro", () => {
    assert.equal(CONVERSATION.length, 44);
    assert.equal(ITEMS.length, 10);
    const text = (from: number, to: number) => CONVERSATION.slice(from, to).flat().join("\n").toLowerCase();
    for (const { said, question } of ITEMS) {
      assert.ok(text(0, 4).includes(said.toLowerCase()), question);
      assert.ok(!text(4, 44).includes(said.toLowerCase()), `${said} volta a aparecer depois do 4º turno`);
      assert.ok(!question.toLowerCase().includes(said.toLowerCase()), `a pergunta entrega a resposta: ${question}`);
    }
  });
});

describe("summary-bench: medição", () => {
  it("10 resumos, cada um de 8 mensagens sobre o anterior, e 10 perguntas com o resumo do 13º turno", async () => {
    const perfect = model((n) => `- resumo ${n}`, right);
    const results = await measure(perfect);
    const requests = perfect.received.filter(isSummary).map(readSummaryRequest);
    assert.deepEqual(requests.map((r) => r.previous), [null, ...Array.from({ length: 9 }, (_, i) => `- resumo ${i + 1}`)]);
    assert.ok(requests.every((r) => r.messages.length === 8));

    const questions = perfect.received.filter((m) => !isSummary(m)).map((m) => String(m.at(-1)!.content));
    assert.equal(questions.length, 10);
    for (const text of questions) {
      assert.ok(text.includes('{"resumo":"- resumo 2"}'));
      assert.ok(!text.includes(JSON.stringify(CONVERSATION[3]![0]).slice(1, -1))); // o 4º turno só existe no resumo
    }
    assert.deepEqual(rows(results), [[10, 10, 0, true], [10, 10, 0, true], [10, 10, 0, true]]);
    assert.match(formatReport(results), /respostas corretas +10\/10/);
    assert.doesNotMatch(formatReport(results), /ABAIXO DA META/);
  });

  it("abaixo da meta: respostas erradas e resumos acima de 150 tokens", async () => {
    const results = await measure(model(() => "a".repeat(700), () => "não sei"));
    assert.deepEqual(rows(results), [[0, 10, 0, false], [10, 10, 0, true], [0, 10, 0, false]]);
    assert.match(formatReport(results), /ABAIXO DA META/);
  });

  it("falha do modelo é contada à parte, e não como acerto", async () => {
    const down = new Error("cota");
    const results = await measure(model((n) => (n === 4 ? down : "- ok"), (q) => (q === ITEMS[0]!.question ? down : right(q))));
    assert.deepEqual(rows(results), [[9, 10, 1, true], [9, 10, 1, false], [9, 10, 1, true]]);
    assert.equal(results.summaries[4]!.messages, 16); // o seguinte recupera o que ficou
  });
});
