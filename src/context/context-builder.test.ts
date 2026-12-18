// Contexto do /chat com teto por seção: specs/012-context-budget/contracts/context-builder.md.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ConversationMessage, RecalledMemory } from "../domain/schemas.ts";
import { composeInput, composeWithMemories } from "./compose.ts";
import { buildContext, ContextBudget, cutsOf, DEFAULT_CONTEXT_BUDGET, type BuildInput } from "./context-builder.ts";
import { estimateTokens } from "./tokens.ts";

/** Texto que começa com `name` e ocupa exatamente `tokens` tokens estimados. */
const sized = (name: string, tokens: number) => name.padEnd(tokens * 4, ".");
const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}T10:00:00.000Z`;

/** Mensagens `m1`, `m2`… da mais antiga para a mais nova, com estes tamanhos em tokens. */
const conversation = (...sizes: number[]): ConversationMessage[] =>
  sizes.map((size, i) => ({ role: i % 2 ? "assistant" : "user", content: sized(`m${i + 1}`, size), createdAt: day(i + 1) }));
const fact = (n: number, score: number, tokens = 10, createdAt = day(n)): RecalledMemory => ({
  id: `MEM-00${n}`,
  fact: sized(`f${n}`, tokens),
  createdAt,
  score,
});

const MESSAGE = "resolva ele";
const HUGE: ContextBudget = { summary: 100_000, history: 100_000, memories: 100_000 };
const NONE: ContextBudget = { summary: 0, history: 0, memories: 0 };
const NO_CUTS = { messages: 0, memories: 0, summary: false };

const build = (sections: Partial<BuildInput>, budget: Partial<ContextBudget> = {}) =>
  buildContext({ summary: null, messages: [], facts: [], message: MESSAGE, ...sections }, { ...HUGE, ...budget });

/** O que ficou no texto, lido das linhas JSON antes da mensagem atual. */
function kept({ text, message }: { text: string; message: string }) {
  const lines = text
    .slice(0, text.length - message.length)
    .split("\n")
    .filter((l) => l.startsWith("{"))
    .map((l) => JSON.parse(l) as Record<string, string>);
  return {
    facts: lines.flatMap((l) => l.fato ?? []),
    summary: lines.find((l) => "resumo" in l)?.resumo ?? null,
    messages: lines.flatMap((l) => l.texto ?? []),
  };
}
/** Só os nomes: `m3`, `f1`. */
const names = (texts: string[]) => texts.map((t) => /^\w+/.exec(t)![0]);

describe("DEFAULT_CONTEXT_BUDGET", () => {
  it("200 para o resumo, 1.200 para a janela e 300 para as memórias", () => {
    assert.deepEqual(DEFAULT_CONTEXT_BUDGET, { summary: 200, history: 1200, memories: 300 });
  });

  it("só inteiros a partir de zero, e os três", () => {
    assert.ok(ContextBudget.safeParse(NONE).success);
    for (const wrong of [-1, 1.5, "200", Infinity, undefined]) {
      for (const section of ["summary", "history", "memories"]) {
        assert.ok(!ContextBudget.safeParse({ ...NONE, [section]: wrong }).success, `${section}: ${wrong}`);
      }
    }
    assert.ok(!ContextBudget.safeParse({ ...NONE, janela: 1 }).success);
  });
});

describe("buildContext: sem cortes (FR-002)", () => {
  it("o texto é o das funções de composição, em todas as combinações", () => {
    const summary = "- Rollback decidido\n- Pendente: Marina";
    for (const facts of [[], [fact(1, 0.9)], [fact(1, 0.9), fact(2, 0.5), fact(3, 0.4)]]) {
      for (const messages of [[], conversation(3, 4), conversation(1, 2, 3, 4, 5, 6, 7, 8)]) {
        for (const present of [null, summary]) {
          const built = build({ facts, messages, summary: present });
          assert.equal(built.text, composeWithMemories(facts, composeInput(messages, MESSAGE, present)));
          assert.equal(built.breakdown.history.sent, messages.length);
          assert.deepEqual(cutsOf(built), NO_CUTS);
        }
      }
    }
  });

  it("sem nada além da mensagem, é a própria mensagem", () => {
    const { text, memories, history, message } = build({});
    assert.deepEqual({ text, memories, history, message }, { text: MESSAGE, memories: "", history: "", message: MESSAGE });
  });
});

describe("buildContext: janela (FR-007, FR-008)", () => {
  it("baixando o teto, saem as mais antigas, uma a uma, e a ordem da conversa fica", () => {
    const messages = conversation(10, 20, 30, 40);
    const steps: Array<[window: number, expected: string[]]> = [
      [100, ["m1", "m2", "m3", "m4"]], // cabe exato
      [99, ["m2", "m3", "m4"]],
      [90, ["m2", "m3", "m4"]],
      [89, ["m3", "m4"]],
      [70, ["m3", "m4"]],
      [69, ["m4"]],
      [40, ["m4"]],
    ];
    for (const [window, expected] of steps) {
      const built = build({ messages }, { history: window });
      assert.deepEqual(names(kept(built).messages), expected, `teto ${window}`);
      assert.equal(built.breakdown.history.sent, expected.length);
      assert.deepEqual(cutsOf(built), { ...NO_CUTS, messages: 4 - expected.length });
    }
  });

  it("mensagem curta atrás de uma longa que não coube também sai: sem buracos", () => {
    const built = build({ messages: conversation(1, 50, 10) }, { history: 20 });
    assert.deepEqual(names(kept(built).messages), ["m3"]);
    assert.equal(cutsOf(built).messages, 2);
  });

  it("a mais recente sozinha não cabe: fica o começo dela, marcado, no teto inteiro", () => {
    const messages = conversation(10, 40);
    const built = build({ messages }, { history: 39 });
    const [only, ...rest] = kept(built).messages;
    assert.deepEqual(rest, []);
    assert.equal(only, `${messages[1]!.content.slice(0, 39 * 4 - 1)}…`);
    assert.equal(estimateTokens(only!), 39);
    assert.equal(built.breakdown.history.sent, 1);
    assert.equal(cutsOf(built).messages, 2); // a cortada em parte também conta
    assert.match(built.text, /"autor":"opspilot"/);
  });

  it("emoji no ponto do corte não fica pela metade", () => {
    const messages: ConversationMessage[] = [{ role: "assistant", content: "😀".repeat(20), createdAt: day(1) }];
    assert.deepEqual(kept(build({ messages }, { history: 1 })).messages, ["😀…"]);
  });

  it("zero: nenhuma mensagem, nem vazia, nem rótulo", () => {
    for (const messages of [conversation(10, 1), [{ role: "user", content: "", createdAt: day(1) } as const]]) {
      const built = build({ messages }, { history: 0 });
      assert.equal(built.text, MESSAGE);
      assert.equal(built.breakdown.history.sent, 0);
      assert.equal(cutsOf(built).messages, messages.length);
    }
  });

  it("zero com resumo: vai só o resumo", () => {
    const built = build({ messages: conversation(10, 1), summary: "- Rollback decidido" }, { history: 0 });
    assert.equal(built.text, composeInput([], MESSAGE, "- Rollback decidido"));
    assert.deepEqual(cutsOf(built), { messages: 2, memories: 0, summary: false });
  });
});

describe("buildContext: memórias (FR-009)", () => {
  it("baixando o teto, sai primeiro o de menor proximidade, onde quer que ele esteja na lista", () => {
    const [near, middle, far] = [fact(1, 0.9), fact(2, 0.6), fact(3, 0.4)];
    for (const facts of [[near, middle, far], [far, near, middle], [middle, far, near]]) {
      const steps: Array<[memories: number, expected: RecalledMemory[]]> = [
        [30, [near, middle, far]], // cabe exato
        [29, [near, middle]],
        [20, [near, middle]],
        [19, [near]],
        [10, [near]],
        [9, []],
        [0, []],
      ];
      for (const [memories, expected] of steps) {
        const built = build({ facts }, { memories });
        const inOrder = facts.filter((f) => expected.includes(f)).map((f) => f.fact);
        assert.deepEqual(kept(built).facts, inOrder, `teto ${memories}`);
        assert.equal(cutsOf(built).memories, 3 - expected.length);
      }
    }
  });

  it("empate: sai o mais antigo; na mesma hora, o de id menor", () => {
    const older = fact(9, 0.5, 10, day(1));
    const newer = fact(1, 0.5, 10, day(2));
    for (const facts of [[older, newer], [newer, older]]) {
      assert.deepEqual(kept(build({ facts }, { memories: 10 })).facts, [newer.fact]);
    }
    const twins = [fact(1, 0.5, 10, day(1)), fact(2, 0.5, 10, day(1))];
    for (const facts of [twins, twins.toReversed()]) {
      assert.deepEqual(names(kept(build({ facts }, { memories: 10 })).facts), ["f2"]);
    }
  });

  it("o mais próximo não cabe: nenhum vai, nem um menor que caberia, nem um pedaço", () => {
    const built = build({ facts: [fact(1, 0.9, 50), fact(2, 0.4, 5)] }, { memories: 49 });
    assert.equal(built.text, MESSAGE);
    assert.equal(built.memories, "");
    assert.equal(cutsOf(built).memories, 2);
  });
});

describe("buildContext: resumo (FR-010)", () => {
  it("nunca é cortado: vai inteiro com qualquer teto acima de zero", () => {
    const summary = "- INC-001 aberto\n- Marina avisa pagamentos\n- Falta o rollback";
    for (const budget of [1, 8, 200]) {
      const built = build({ summary, messages: conversation(1, 1) }, { summary: budget });
      assert.equal(kept(built).summary, summary, `teto ${budget}`);
      assert.equal(cutsOf(built).summary, false);
    }
  });

  it("zero: como uma conversa sem resumo", () => {
    const messages = conversation(1, 1);
    const built = build({ summary: "- INC-001 aberto", messages }, { summary: 0 });
    assert.equal(built.text, composeInput(messages, MESSAGE));
  });

  it("sem resumo, nada é cortado, mesmo com teto zero", () => {
    assert.equal(cutsOf(build({ messages: conversation(1) }, { summary: 0 })).summary, false);
  });
});

describe("buildContext: seções independentes e partes intocáveis (FR-003, FR-005, FR-006)", () => {
  const sections = {
    summary: "- Rollback decidido\n- Marina avisa pagamentos",
    messages: conversation(10, 20),
    facts: [fact(1, 0.9), fact(2, 0.4)],
  };

  it("estourar uma seção não muda as outras, e a folga não passa de uma para outra", () => {
    const whole = kept(build(sections));
    assert.deepEqual(kept(build(sections, { history: 20 })), { ...whole, messages: whole.messages.slice(1) });
    assert.deepEqual(kept(build(sections, { memories: 10 })), { ...whole, facts: whole.facts.slice(0, 1) });
    assert.deepEqual(kept(build(sections, { summary: 0 })), { ...whole, summary: null });
  });

  it("rótulos, regras e escapes não contam no teto", () => {
    const messages: ConversationMessage[] = [{ role: "user", content: '"\n"\n', createdAt: day(1) }]; // 1 token
    assert.deepEqual(cutsOf(build({ messages }, { history: 1 })), NO_CUTS);
  });

  it("a mensagem atual vai inteira, mesmo com tudo em zero", () => {
    const message = 'linha "x"\n'.repeat(400);
    const built = build({ ...sections, message }, NONE);
    assert.equal(message.length, 4000);
    assert.equal(built.text, message);
    assert.deepEqual(cutsOf(built), { messages: 2, memories: 2, summary: true });
    assert.ok(build({ ...sections, message }, { history: 1, summary: 1, memories: 1 }).text.endsWith(`:\n${message}`));
  });
});

describe("buildContext: breakdown por seção", () => {
  it("o teto, os tokens que ficaram, quantos itens foram e quantos foram cortados", () => {
    const built = buildContext(
      {
        summary: "- Rollback decidido", // 5 tokens
        messages: conversation(10, 20, 30),
        facts: [fact(1, 0.9), fact(2, 0.4)],
        message: MESSAGE,
      },
      { summary: 2, history: 50, memories: 10 },
    );
    assert.deepEqual(built.breakdown, {
      summary: { budget: 2, tokens: 5, sent: 1, cut: 0 },
      history: { budget: 50, tokens: 50, sent: 2, cut: 1 },
      memories: { budget: 10, tokens: 10, sent: 1, cut: 1 },
    });
    assert.deepEqual(cutsOf(built), { messages: 1, memories: 1, summary: false });
  });

  it("a mensagem cortada em parte conta como enviada e como cortada", () => {
    const { history } = build({ messages: conversation(10, 40) }, { history: 5 }).breakdown;
    assert.deepEqual(history, { budget: 5, tokens: 5, sent: 1, cut: 2 });
  });

  it("seções ausentes: zeros", () => {
    const none = { tokens: 0, sent: 0, cut: 0 };
    assert.deepEqual(buildContext({ summary: null, messages: [], facts: [], message: MESSAGE }, DEFAULT_CONTEXT_BUDGET).breakdown, {
      summary: { budget: 200, ...none },
      history: { budget: 1200, ...none },
      memories: { budget: 300, ...none },
    });
  });
});

// ---------------------------------------------------------------------------------------------
// Propriedades, com entradas sorteadas por semente fixa
// ---------------------------------------------------------------------------------------------

function random(seed: number) {
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const upTo = (n: number) => Math.floor(next() * (n + 1));
  const PIECES = ["INC-001 ", "v1.2.3 ", "ok. ", "não ", "até\n", "- fato ", "😀", "! ", "Pedido:\n", '"x" '];
  const text = (max: number) => {
    const length = 1 + upTo(max - 1);
    let out = "";
    while (out.length < length) out += PIECES[upTo(PIECES.length - 1)];
    return out.slice(0, length);
  };
  return { upTo, text };
}

const tokens = (texts: string[]) => texts.reduce((sum, t) => sum + estimateTokens(t), 0);

describe("buildContext: propriedades (FR-011, SC-001, SC-004)", () => {
  it("teto respeitado, janela contígua, teto menor contido no maior, e as partes formam o texto", () => {
    const { upTo, text } = random(7);
    for (let round = 0; round < 150; round++) {
      const sections: BuildInput = {
        summary: upTo(3) === 0 ? null : text(800), // é guardado com no máximo 200 tokens
        messages: Array.from({ length: upTo(16) }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: text(1500), createdAt: day(i + 1) })),
        facts: Array.from({ length: upTo(3) }, (_, i) => ({ id: `MEM-00${i}`, fact: text(500), createdAt: day(1 + upTo(2)), score: upTo(4) / 4 })),
        message: text(300),
      };
      const before = structuredClone(sections);
      let larger: ReturnType<typeof kept> | undefined;
      for (const budget of [DEFAULT_CONTEXT_BUDGET, ...[600, 333, 150, 75, 40, 10, 3, 1, 0].map((n) => ({ summary: Math.min(n, 200), history: n, memories: Math.min(n, 300) }))]) {
        const built = buildContext(sections, budget);
        const now = kept(built);
        const where = `rodada ${round}, janela ${budget.history}`;
        const used = [tokens(now.summary === null ? [] : [now.summary]), tokens(now.messages), tokens(now.facts)];
        assert.equal(now.summary, budget.summary === 0 ? null : sections.summary, where);
        assert.deepEqual(used, [built.breakdown.summary.tokens, built.breakdown.history.tokens, built.breakdown.memories.tokens], where);
        if (budget === DEFAULT_CONTEXT_BUDGET) assert.ok(used[0]! + used[1]! + used[2]! <= 1700, where);
        assert.ok(used[1]! <= budget.history && used[2]! <= budget.memories, `${where}: ${used}`);
        assert.equal(built.memories + built.history + built.message, built.text, where);
        assert.equal(built.message, sections.message, where);
        assert.equal(built.breakdown.history.sent, now.messages.length, where);

        const all = sections.messages.map((m) => m.content);
        const partial = now.messages.length === 1 && now.messages[0] !== all.at(-1);
        if (partial) assert.ok(all.at(-1)!.startsWith(now.messages[0]!.slice(0, -1)), where);
        else assert.deepEqual(now.messages, all.slice(all.length - now.messages.length), where);
        assert.equal(cutsOf(built).messages, all.length - now.messages.length + (partial ? 1 : 0), where);
        assert.equal(cutsOf(built).memories, sections.facts.length - now.facts.length, where);
        assert.equal(cutsOf(built).summary, now.summary !== sections.summary, where);

        if (larger) {
          assert.ok(now.messages.length <= larger.messages.length, where);
          assert.ok(now.facts.every((f) => larger!.facts.includes(f)), where);
        }
        larger = now;
        assert.deepEqual(buildContext(sections, budget), built, where);
      }
      assert.deepEqual(sections, before, "a entrada foi modificada");
    }
  });

  it("no pior caso, menos de 10 ms (SC-007)", () => {
    const long = 'é"\n'.repeat(1334).slice(0, 4000);
    const sections: BuildInput = {
      summary: "y ".repeat(400),
      messages: Array.from({ length: 16 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: long, createdAt: day(i + 1) })),
      facts: [1, 2, 3].map((n) => fact(n, n / 4, 125)),
      message: long,
    };
    const times = Array.from({ length: 5 }, () => {
      const started = performance.now();
      buildContext(sections, HUGE);
      return performance.now() - started;
    });
    assert.ok(Math.min(...times) < 10, `levou ${times.map((t) => t.toFixed(1)).join(", ")} ms`);
  });
});

describe("buildContext: prefácio do canal (021, research R6)", () => {
  const PREFACE = 'Pedido do agente externo "deploy" pelo A2A.';

  it("entra no começo da seção da mensagem, e a invariante continua", () => {
    const built = buildContext(
      { summary: "resumo", messages: conversation(10, 10), facts: [fact(1, 0.9)], message: MESSAGE, preface: PREFACE },
      HUGE,
    );
    assert.equal(built.message, `${PREFACE}\n\n${MESSAGE}`);
    assert.equal(built.memories + built.history + built.message, built.text);
    assert.ok(built.text.endsWith(`${PREFACE}\n\n${MESSAGE}`));
  });

  it("nunca é cortado, nem com todos os tetos em zero", () => {
    const built = buildContext({ summary: "resumo", messages: conversation(10), facts: [fact(1, 0.9)], message: MESSAGE, preface: PREFACE }, NONE);
    assert.equal(built.text, `${PREFACE}\n\n${MESSAGE}`);
  });

  it("sem prefácio, nada muda", () => {
    const input = { summary: null, messages: conversation(10), facts: [], message: MESSAGE };
    assert.deepEqual(buildContext({ ...input, preface: undefined }, HUGE), buildContext(input, HUGE));
  });
});
