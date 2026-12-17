import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { createModel, createModels, OPENROUTER_BASE_URL } from "./model.ts";
import { textMessage, toolCallMessage } from "./testing/fake-openai.ts";
import { fakeProvider } from "./testing/fake-provider.ts";

const PRIMARY = "p/principal";
const RESERVE = "p/reserva";
const CONFIG = { apiKey: "sk-teste", model: PRIMARY };
const quick = { sleep: async () => {}, log: () => {} };

describe("createModel", () => {
  it("aponta para o OpenRouter, com o modelo configurado e temperatura 0", () => {
    for (const model of [
      createModel({ apiKey: "sk-teste", model: "openai/gpt-4o-mini" }),
      createModels({ apiKey: "sk-teste", model: "openai/gpt-4o-mini" }, { reserve: RESERVE }).model,
    ]) {
      assert.equal(model.model, "openai/gpt-4o-mini");
      assert.equal(model.temperature, 0);
      assert.equal(model.clientConfig.baseURL, OPENROUTER_BASE_URL);
    }
    assert.equal(OPENROUTER_BASE_URL, "https://openrouter.ai/api/v1");
  });

  it("sem reserva: um 503 ou um erro de rede gera 2 pedidos HTTP, e não os 7 das repetições do LangChain (014, R2)", async () => {
    for (const failure of [503, new TypeError("fetch failed")]) {
      const provider = fakeProvider(() => failure);
      await assert.rejects(createModel(CONFIG, { ...quick, fetch: provider.fetch }).invoke("oi"));
      assert.deepEqual(provider.models, [PRIMARY, PRIMARY]);
    }
  });

  it("por padrão, usa o fetch global do momento da chamada", async () => {
    const provider = fakeProvider(() => ({ message: textMessage("ok") }));
    const model = createModel(CONFIG);
    const original = globalThis.fetch;
    globalThis.fetch = provider.fetch;
    try {
      assert.equal((await model.invoke("oi")).content, "ok");
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("createModels: principal e reserva (014, US1)", () => {
  it("as sessões são as que o modelo lê: a troca vale até o fim do pedido, com ferramentas e saída estruturada", async () => {
    const provider = fakeProvider((model, body) => {
      if (model === PRIMARY) return 503;
      const names = (body.tools as Array<{ function: { name: string } }>).map((t) => t.function.name);
      return { message: toolCallMessage(names[0]!, names[0] === "route" ? { route: "react" } : {}), promptTokens: 3 };
    });
    const { model, sessions } = createModels(CONFIG, { ...quick, reserve: RESERVE, fetch: provider.fetch });
    const listAlerts = tool(async () => "[]", { name: "list_alerts", description: "Lista", schema: z.object({}) });

    const session = await sessions.run(async (current) => {
      const called = await model.bindTools([listAlerts]).invoke("oi");
      assert.deepEqual(called.tool_calls!.map((c) => c.name), ["list_alerts"]);
      assert.equal(called.usage_metadata!.input_tokens, 3);
      const chosen = await model
        .withStructuredOutput(z.object({ route: z.string() }), { name: "route", method: "functionCalling" })
        .invoke("oi");
      assert.deepEqual(chosen, { route: "react" });
      return current;
    });
    assert.deepEqual(provider.models, [PRIMARY, PRIMARY, RESERVE, RESERVE]);
    assert.equal(session.lastModel, RESERVE);
  });

  it("o sinal da chamada interrompe uma tentativa travada", async () => {
    const provider = fakeProvider(() => "hang");
    const { model } = createModels(CONFIG, { ...quick, reserve: RESERVE, fetch: provider.fetch });
    await assert.rejects(model.invoke("oi", { signal: AbortSignal.timeout(20) }));
    assert.deepEqual(provider.models, [PRIMARY]);
  });
});
