// Roteador do /chat (013, contracts/router.md): saída estruturada { route, reason }, com a tabela de rotas no prompt.
// Sem rede: `ScriptedModel` e o `ChatOpenAI` real com a rede trocada (`fakeOpenAi`).
import assert from "node:assert/strict";
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import { describe, it } from "node:test";
import { contextParts, splitContext, type ContextParts } from "../agents/context-meter.ts";
import { fakeOpenAi, toolCallMessage, type SentBody } from "../agents/testing/fake-openai.ts";
import { gate, GatedModel } from "../agents/testing/gated-model.ts";
import { reply as say, ScriptedModel, structured, type ScriptStep } from "../agents/testing/scripted-model.ts";
import { buildContext, DEFAULT_CONTEXT_BUDGET } from "../context/context-builder.ts";
import type { ContextSource } from "../context/tokens.ts";
import { createRouter, ROUTER_TIMEOUT_MS, routerPrompt } from "./router.ts";
import { ROUTES, type RouteCatalog } from "./routes.ts";
import { textLog } from "../obs/logger.ts";

const PROMPT = `Você é o roteador do OpsPilot, copiloto de plantão que gerencia alertas e incidentes de produção. Escolha a estratégia que vai
atender a mensagem atual do plantonista. Use o resumo, a conversa anterior e os fatos só para entender a que ela se refere.
Não responda à mensagem nem execute nada.

| rota | quando usar |
|---|---|
| react | consultas e ações simples, com uma ou poucas ferramentas: listar ou contar alertas e incidentes, ver o status de um provedor, abrir ou resolver um incidente, perguntas de acompanhamento |
| plan-and-execute | pedidos com várias etapas ou vários itens que dependem uns dos outros: abrir incidentes para vários alertas, comparar serviços, seguir um runbook passo a passo |
| reflection | só quando o plantonista pede para conferir ou confirmar antes de agir ou de reportar: checar se o que foi aberto ou resolvido está certo, números que vão para um relatório |
| team | investigar antes de agir: descobrir o que está acontecendo com um serviço, decidir o que fazer e abrir ou resolver incidentes com base no que foi encontrado |

Responda com a rota, exatamente um dos nomes da tabela, e o motivo em uma frase curta, em português. Na dúvida, use react.`;

/** Relógio que avança `step` ms a cada leitura. */
const clock = (step: number) => {
  let t = 0;
  return () => (t += step) - step;
};

const choose = (route: string, reason = "motivo") => structured("route", { route, reason });

describe("routerPrompt", () => {
  it("é o texto do contrato, com a tabela na ordem do catálogo e a rota padrão no fim", () => {
    assert.equal(routerPrompt(ROUTES), PROMPT);
    assert.equal(ROUTER_TIMEOUT_MS, 10_000);
  });

  it("uma linha por rota de qualquer catálogo", () => {
    const routes: RouteCatalog = {
      b: { create: () => assert.fail(), when: "quando b" },
      a: { create: () => assert.fail(), when: "quando a" },
    };
    const table = routerPrompt(routes).split("\n").filter((line) => line.startsWith("| ") && !line.startsWith("| rota"));
    assert.deepEqual(table, ["| b | quando b |", "| a | quando a |"]);
  });
});

describe("createRouter: rota escolhida (US1)", () => {
  it("cada rota válida volta com o motivo, source router, 1 chamada e o tempo do relógio", async () => {
    for (const route of Object.keys(ROUTES)) {
      const model = new ScriptedModel([choose(route, "  porque sim  ")]);
      const router = createRouter({ model, routes: ROUTES, now: clock(4) });
      assert.deepEqual(await router.route("oi", {}), { route, reason: "porque sim", source: "router", llmCalls: 1, latencyMs: 4 });
    }
  });

  it("envia o prompt como sistema e o texto montado como usuário, sem mudança", async () => {
    const model = new ScriptedModel([choose("react")]);
    const text = buildContext({ summary: "- decisão A", messages: [], facts: [], message: "resolva ele" }, DEFAULT_CONTEXT_BUDGET).text;
    await createRouter({ model, routes: ROUTES }).route(text, {});
    const [system, user] = model.received[0]!;
    assert.deepEqual([system!.getType(), system!.content], ["system", PROMPT]);
    assert.deepEqual([user!.getType(), user!.content], ["human", text]);
    assert.equal(model.received[0]!.length, 2);
  });

  it("motivo longo é cortado em 200 caracteres", async () => {
    const model = new ScriptedModel([choose("react", `  ${"x".repeat(500)}  `)]);
    const { reason } = await createRouter({ model, routes: ROUTES }).route("oi", {});
    assert.equal(reason.length, 200);
    assert.ok(reason.startsWith("xxx"));
    assert.ok(reason.endsWith("…"));
  });

  it("repassa os callbacks à chamada", async () => {
    class Spy extends BaseCallbackHandler {
      name = "spy";
      starts = 0;
      constructor() {
        super();
        this.awaitHandlers = true;
      }
      override handleChatModelStart() {
        this.starts += 1;
      }
    }
    const spy = new Spy();
    await createRouter({ model: new ScriptedModel([choose("react")]), routes: ROUTES }).route("oi", { callbacks: [spy] });
    assert.equal(spy.starts, 1);
  });

  it("no corpo enviado: a ferramenta route com as rotas como enum, e a medição soma o corpo inteiro", async () => {
    const { model, bodies } = fakeOpenAi({ message: toolCallMessage("route", { route: "plan-and-execute", reason: "várias etapas" }), promptTokens: 1 });
    const context = buildContext({ summary: "- decisão A", messages: [], facts: [], message: "abra um para cada" }, DEFAULT_CONTEXT_BUDGET);
    const parts = contextParts(context, []);
    const splitter = new Splitter(parts);
    const decision = await createRouter({ model, routes: ROUTES }).route(context.text, { callbacks: [splitter] });

    assert.equal(decision.route, "plan-and-execute");
    const sent = JSON.stringify(bodies[0]!.tools);
    assert.match(sent, /"name":"route"/);
    assert.match(sent, /"enum":\["react","plan-and-execute","reflection","team"\]/);
    const [sources] = splitter.calls;
    assert.equal(Object.values(sources!).join("").length, charsOf(bodies[0]!));
    assert.equal(sources!.message, "abra um para cada");
    assert.equal(sources!.instructions, PROMPT);
    assert.match(sources!.tools, /"route"/);
  });
});

describe("createRouter: rota padrão quando o roteador falha (US4)", () => {
  const SECRET = "senha=hunter2";
  /** Um roteador sobre `model`, com o log capturado e 7 ms por chamada. */
  function failing(model: ScriptedModel, over: { timeoutMs?: number } = {}) {
    const lines: string[] = [];
    const router = createRouter({ model, routes: ROUTES, now: clock(7), log: textLog((line) => void lines.push(line)), ...over });
    return { router, lines };
  }
  const fallback = (failure: string) => ({
    route: "react",
    reason: "rota padrão: o roteador falhou",
    source: "fallback",
    failure,
    llmCalls: 1,
    latencyMs: 7,
  });

  it("erro do modelo: react, com o tipo do erro, sem a mensagem no log", async () => {
    const { router, lines } = failing(new ScriptedModel([new Error(`provedor fora do ar ${SECRET}`)]));
    assert.deepEqual(await router.route(`mensagem ${SECRET}`, {}), fallback("Error"));
    assert.deepEqual(lines, ["[ops-pilot] roteador: falhou (Error)"]);
  });

  it("erro do provedor com status: o tipo traz o status", async () => {
    const error = Object.assign(new Error(SECRET), { name: "RateLimitError", status: 429 });
    const { router, lines } = failing(new ScriptedModel([error]));
    assert.deepEqual(await router.route("oi", {}), fallback("RateLimitError 429"));
    assert.deepEqual(lines, ["[ops-pilot] roteador: falhou (RateLimitError 429)"]);
  });

  it("mais que o prazo: react com TIMEOUT", async () => {
    const model = new GatedModel([choose("plan-and-execute")]);
    const stuck = gate();
    model.gates[0] = stuck.promise;
    try {
      const { router, lines } = failing(model, { timeoutMs: 20 });
      assert.deepEqual(await router.route("oi", {}), fallback("TIMEOUT"));
      assert.deepEqual(lines, ["[ops-pilot] roteador: falhou (TIMEOUT)"]);
    } finally {
      stuck.open();
    }
  });

  const invalid: Array<[string, ScriptStep, string]> = [
    ["rota fora da lista", choose("debug", SECRET), "ZodError"],
    ["rota com outra grafia", choose("React", SECRET), "ZodError"],
    ["motivo vazio", choose("plan-and-execute", "   "), "ZodError"],
    ["campo faltando", structured("route", { route: "reflection" }), "ZodError"],
    // sem a chamada de ferramenta, quem recusa é o parser do LangChain
    ["texto em vez da saída estruturada", say(`use plan-and-execute ${SECRET}`), "Error"],
  ];
  for (const [what, step, type] of invalid) {
    it(`saída inválida (${what}): react, com o tipo do erro de validação`, async () => {
      const { router, lines } = failing(new ScriptedModel([step]));
      assert.deepEqual(await router.route("oi", {}), fallback(type));
      assert.deepEqual(lines, [`[ops-pilot] roteador: falhou (${type})`]);
    });
  }

  it("sinal abortado antes: lança o motivo, sem chamar o modelo nem registrar", async () => {
    const model = new ScriptedModel([choose("react")]);
    const { router, lines } = failing(model);
    const reason = new Error("cliente saiu");
    await assert.rejects(router.route("oi", { signal: AbortSignal.abort(reason) }), (e) => e === reason);
    assert.equal(model.callCount, 0);
    assert.deepEqual(lines, []);
  });

  it("sinal abortado durante: lança o motivo, sem registrar", async () => {
    const model = new GatedModel([choose("react")]);
    const stuck = gate();
    model.gates[0] = stuck.promise;
    const controller = new AbortController();
    const { router, lines } = failing(model);
    const reason = new Error("prazo do pedido");
    try {
      const pending = router.route("oi", { signal: controller.signal });
      await new Promise((resolve) => setImmediate(resolve));
      controller.abort(reason);
      await assert.rejects(pending, (e) => e === reason);
      assert.deepEqual(lines, []);
    } finally {
      stuck.open();
    }
  });

  it("saída válida não registra nada", async () => {
    const { router, lines } = failing(new ScriptedModel([choose("reflection")]));
    assert.equal((await router.route("oi", {})).source, "router");
    assert.deepEqual(lines, []);
  });
});

/** Cada chamada separada por fonte, como em src/agents/context-meter.test.ts. */
class Splitter extends BaseCallbackHandler {
  name = "splitter";
  readonly calls: Array<Record<ContextSource, string>> = [];
  constructor(readonly parts: ContextParts) {
    super();
    this.awaitHandlers = true;
  }
  override handleChatModelStart(...[, messages, , , extra]: Parameters<NonNullable<BaseCallbackHandler["handleChatModelStart"]>>) {
    const { tools: sent } = (extra?.invocation_params ?? {}) as { tools?: unknown };
    this.calls.push(splitContext(messages[0]!, sent, this.parts));
  }
}

const charsOf = (body: SentBody): number =>
  (body.tools ? JSON.stringify(body.tools).length : 0) +
  body.messages.flatMap((m) => [m.content ?? "", ...(m.tool_calls ?? []).flatMap((c) => [c.function.name, c.function.arguments])]).join("").length;
