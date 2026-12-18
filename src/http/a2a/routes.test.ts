// O A2A de ponta a ponta (021, contracts/a2a.md "Casos de teste"): servidor numa porta efêmera, cliente A2A mínimo, sem rede.
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import { createLearner } from "../../agents/learning.ts";
import { createModelSessions } from "../../agents/model-resilience.ts";
import { createSummarizer } from "../../agents/summary.ts";
import { callTool, reply, ScriptedModel } from "../../agents/testing/scripted-model.ts";
import { HAPPY, OPEN_CHECKOUT } from "../../team/testing/team-script.ts";
import { ROUTES } from "../../graph/routes.ts";
import { DEFAULT_CONTEXT_BUDGET } from "../../context/context-builder.ts";
import { SqliteMemoryStore } from "../../memory/memory-store.ts";
import { fakeEmbed } from "../../memory/testing/fake-embed.ts";
import { SqliteConversationStore } from "../../store/sqlite-conversation-store.ts";
import { SqliteRequestStore } from "../../store/sqlite-request-store.ts";
import { createApp, listen } from "../server.ts";
import { MESSAGE_MAX } from "../schemas.ts";
import { AgentCard, Task } from "./protocol.ts";
import { fixedRouter, gateOf, KEY_READ, KEY_WRITE, logLines, ORIGIN, rpc, send, startA2a, type A2aHarness } from "./testing/harness.ts";
import { prefaceFor } from "./routes.ts";

let h: A2aHarness | undefined;
const open = async (...args: Parameters<typeof startA2a>) => (h = await startA2a(...args));
afterEach(async () => {
  await h?.close();
  h = undefined;
});

const task = (reply: { body: any }): Task => Task.parse(reply.body.result.task);

describe("A2A desabilitado (caso 2)", () => {
  it("sem clientes, o cartão e o /a2a dão o 404 de sempre", async () => {
    const conversations = new SqliteConversationStore(":memory:");
    const requests = new SqliteRequestStore(":memory:");
    const memories = new SqliteMemoryStore(":memory:", { embed: fakeEmbed({}).embed });
    const model = new ScriptedModel([]);
    const app = createApp({
      router: fixedRouter("react"),
      sessions: createModelSessions({ primary: "p/a" }),
      deps: { model, tools: [] },
      conversations,
      requests,
      memories,
      learner: createLearner({ model, memories, log: () => {} }),
      summarizer: createSummarizer({ model, conversations, log: () => {} }),
      budget: DEFAULT_CONTEXT_BUDGET,
      origins: [],
      log: () => {},
      a2a: { config: { clients: [], tasksPerHour: 30, url: "http://127.0.0.1:3000/a2a" }, version: "1.0.0" },
    });
    const server: Server = await listen(app, { port: 0, host: "127.0.0.1" });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const card = await fetch(`${base}/.well-known/agent-card.json`);
      assert.equal(card.status, 404);
      assert.equal(((await card.json()) as any).error.code, "NOT_FOUND");
      const post = await fetch(`${base}/a2a`, { method: "POST", headers: { authorization: `Bearer ${KEY_READ}` } });
      assert.equal(post.status, 404);
    } finally {
      server.close();
      server.closeAllConnections();
      conversations.close();
      requests.close();
      memories.close();
    }
  });
});

describe("cartão (caso 1, pela rota)", () => {
  it("sem autenticação, com cache e no schema da 1.0", async () => {
    await open();
    const response = await fetch(`${h!.base}/.well-known/agent-card.json`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "public, max-age=300");
    const card = AgentCard.parse(await response.json());
    assert.equal(card.supportedInterfaces[0]!.url, "http://127.0.0.1:3000/a2a");
  });
});

describe("SendMessage (caso 5)", () => {
  it("uma consulta: tarefa concluída, com artefato, contexto, registro e X-Request-Id", async () => {
    await open();
    const before = await h!.store.listIncidents();
    const reply = await rpc(h!, "SendMessage", send("Algum alerta no checkout?", { messageId: "q-1" }), { id: "abc" });
    assert.equal(reply.status, 200);
    assert.equal(reply.body.jsonrpc, "2.0");
    assert.equal(reply.body.id, "abc");
    const t = task(reply);
    assert.equal(t.status.state, "TASK_STATE_COMPLETED");
    assert.equal(reply.headers.get("x-request-id"), t.id);
    assert.ok(t.contextId);
    assert.match(t.artifacts![0]!.parts[0]!.text, /^resposta: /);
    assert.equal(t.artifacts![0]!.parts[0]!.mediaType, "text/markdown");
    assert.deepEqual(t.metadata, { strategy: "react", stoppedBy: "answer", llmCalls: 1, modelUsed: "teste/modelo" });

    const record = await h!.requests.load(t.id);
    assert.equal(record.client, "deploy");
    assert.equal(record.messageId, "q-1");
    assert.equal(record.userId, null);
    assert.equal(record.conversationId, t.contextId);
    assert.deepEqual(await h!.store.listIncidents(), before);
    // O texto que a estratégia recebeu é a mensagem (o roteador decide; sem strategy, reflect nem userId).
    assert.match(h!.calls[0]!.input, /Algum alerta no checkout\?/);
    assert.ok(!h!.calls[0]!.tools.includes("forget_preference"));
  });

  it("várias partes de texto viram uma mensagem só", async () => {
    await open();
    const reply = await rpc(h!, "SendMessage", { message: { messageId: "p", role: "ROLE_USER", parts: [{ text: "parte um" }, { text: "parte dois" }] } });
    assert.equal(task(reply).status.state, "TASK_STATE_COMPLETED");
    assert.match(h!.calls[0]!.input, /parte um\n\nparte dois/);
  });

  it("o log conta a tarefa com o cliente, sem a mensagem nem o messageId", async () => {
    await open();
    await rpc(h!, "SendMessage", send("MARCA-4471 alertas?", { messageId: "MID-9932" }));
    const lines = logLines(h!);
    assert.ok(lines.some((l) => l.event === "request.start" && l.client === "deploy"));
    assert.ok(lines.some((l) => l.event === "request.end" && l.client === "deploy" && l.status === 200));
    const text = h!.stderr.join("\n");
    assert.doesNotMatch(text, /MARCA-4471|MID-9932/);
  });
});

describe("envelope e versão", () => {
  it("corpo que não é JSON: -32700 (400); envelope inválido: -32600 (400)", async () => {
    await open();
    const parse = await rpc(h!, "x", undefined, { raw: "{não é json" });
    assert.deepEqual([parse.status, parse.body.error.code, parse.body.id], [400, -32700, null]);
    for (const raw of [JSON.stringify({ jsonrpc: "1.0", id: 1, method: "SendMessage" }), "[]", '"texto"']) {
      const reply = await rpc(h!, "x", undefined, { raw });
      assert.deepEqual([reply.status, reply.body.error.code], [400, -32600], raw);
    }
  });

  it("corpo acima de 100 KB: -32600 com 413", async () => {
    await open();
    const reply = await rpc(h!, "SendMessage", send("a".repeat(110 * 1024)));
    assert.deepEqual([reply.status, reply.body.error.code], [413, -32600]);
  });

  it("versão ausente ou outra: -32009; pela query também vale", async () => {
    await open();
    for (const version of [null, "0.3", "2.0"]) {
      const reply = await rpc(h!, "SendMessage", send("oi"), { version });
      assert.deepEqual([reply.status, reply.body.error.code], [200, -32009], String(version));
    }
    const response = await fetch(`${h!.base}/a2a?A2A-Version=1.0`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${KEY_READ}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "SendMessage", params: send("oi") }),
    });
    assert.equal(((await response.json()) as any).result.task.status.state, "TASK_STATE_COMPLETED");
    assert.equal(h!.calls.length, 1);
  });

  it("método desconhecido: -32601; parâmetros inválidos: -32602 com fieldViolations", async () => {
    await open();
    const unknown = await rpc(h!, "message/send", send("oi"));
    assert.deepEqual([unknown.status, unknown.body.error.code], [200, -32601]);
    const invalid = await rpc(h!, "SendMessage", { message: { messageId: "x", role: "ROLE_USER", parts: [{ text: "a".repeat(MESSAGE_MAX + 1) }] } });
    assert.equal(invalid.body.error.code, -32602);
    assert.equal(invalid.body.error.data[0]["@type"], "type.googleapis.com/google.rpc.BadRequest");
    assert.equal(h!.calls.length, 0);
  });
});

describe("o que não é suportado (caso 12), sem chamar o modelo", () => {
  const cases: Array<[string, string, unknown, number]> = [
    ["parte de dados", "SendMessage", send("oi", { parts: [{ text: "oi" }, { data: { a: 1 } }] }), -32005],
    ["parte de arquivo", "SendMessage", send("oi", { parts: [{ url: "https://x/y.png" }] }), -32005],
    ["saída que não é texto", "SendMessage", { ...send("oi"), configuration: { acceptedOutputModes: ["image/png"] } }, -32005],
    ["returnImmediately", "SendMessage", { ...send("oi"), configuration: { returnImmediately: true } }, -32004],
    ["push na configuração", "SendMessage", { ...send("oi"), configuration: { taskPushNotificationConfig: { url: "https://x" } } }, -32003],
    ["mensagem para tarefa", "SendMessage", send("oi", { taskId: "t-1" }), -32004],
    ["streaming", "SendStreamingMessage", send("oi"), -32004],
    ["subscribe", "SubscribeToTask", { id: "t" }, -32004],
    ["listar", "ListTasks", {}, -32004],
    ["cancelar", "CancelTask", { id: "t" }, -32002],
    ["push", "CreateTaskPushNotificationConfig", {}, -32003],
    ["cartão estendido", "GetExtendedAgentCard", {}, -32007],
  ];
  for (const [label, method, params, code] of cases) {
    it(label, async () => {
      h ??= await startA2a();
      const reply = await rpc(h, method, params);
      assert.deepEqual([reply.status, reply.body.error.code], [200, code]);
      assert.equal(h.calls.length, 0);
      assert.ok(logLines(h).some((l) => l.event === "a2a.refused" && l.client === "deploy"));
      await h.close();
      h = undefined;
    });
  }
});

describe("falhas da execução (caso 13)", () => {
  it("sem modelo: tarefa que falhou, registrada, com os modelos e as ferramentas", async () => {
    await open();
    const reply = await rpc(h!, "SendMessage", send("alertas? #503"));
    assert.equal(reply.status, 200);
    const t = task(reply);
    assert.equal(t.status.state, "TASK_STATE_FAILED");
    assert.deepEqual(t.metadata, { error: { code: "MODEL_UNAVAILABLE", models: ["teste/modelo"], toolsExecuted: ["list_alerts"] } });
    assert.equal(t.status.message!.parts[0]!.text, "Nenhum modelo respondeu.");
    const record = await h!.requests.load(t.id);
    assert.deepEqual([record.outcome, record.status, record.errorCode, record.client], ["failed", 503, "MODEL_UNAVAILABLE", "deploy"]);
  });

  it("prazo: TIMEOUT, registrado", async () => {
    await open({ timeoutMs: 50 });
    const t = task(await rpc(h!, "SendMessage", send("alertas? #lento")));
    assert.equal(t.status.state, "TASK_STATE_FAILED");
    assert.equal((t.metadata!.error as { code: string }).code, "TIMEOUT");
    assert.equal((await h!.requests.load(t.id)).errorCode, "TIMEOUT");
  });
});

describe("um cliente A2A mínimo (caso 16)", () => {
  it("cartão → SendMessage → GetTask, só com o contrato", async () => {
    await open();
    const card = AgentCard.parse(await (await fetch(`${h!.base}/.well-known/agent-card.json`)).json());
    const endpoint = new URL(card.supportedInterfaces[0]!.url);
    assert.equal(endpoint.pathname, "/a2a");
    assert.ok(card.securitySchemes.bearer);
    const call = async (method: string, params: unknown) =>
      (await fetch(`${h!.base}${endpoint.pathname}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${KEY_READ}`, "A2A-Version": card.supportedInterfaces[0]!.protocolVersion },
        body: JSON.stringify({ jsonrpc: "2.0", id: method, method, params }),
      }).then((r) => r.json())) as any;
    const sent = await call("SendMessage", { message: { messageId: "cli-1", role: "ROLE_USER", parts: [{ text: "Quais incidentes abertos?" }] } });
    const created = Task.parse(sent.result.task);
    assert.equal(created.status.state, "TASK_STATE_COMPLETED");
    const fetched = await call("GetTask", { id: created.id });
    const { status: _a, ...again } = Task.parse(fetched.result.task);
    const { status: _b, ...first } = created;
    assert.deepEqual(again, first);
  });
});

describe("agente desconhecido não entra (US2, casos 3 e 4)", () => {
  const unauthenticated = [
    ["sem chave", { key: null }],
    ["chave errada", { key: "errada-0123456789abcdef0123456789abcdef" }],
    ["Bearer vazio", { key: null, headers: { authorization: "Bearer " } }],
    ["Basic", { key: null, headers: { authorization: `Basic ${KEY_READ}` } }],
  ] as const;
  for (const [label, options] of unauthenticated) {
    it(`${label}: 401 com desafio, sem modelo, sem registro e sem ler o corpo`, async () => {
      await open();
      // Corpo malformado de propósito: sem chave, ele nem é lido, e a resposta é o 401, não o -32700.
      const reply = await rpc(h!, "SendMessage", undefined, { ...options, raw: "{não é json" });
      assert.equal(reply.status, 401);
      assert.equal(reply.headers.get("www-authenticate"), 'Bearer realm="opspilot"');
      assert.deepEqual(reply.body, { jsonrpc: "2.0", id: null, error: { code: -32000, message: "Não autenticado." } });
      assert.equal(reply.headers.get("x-request-id"), null);
      assert.equal(h!.calls.length, 0);
      assert.equal(h!.requests._db.prepare("SELECT COUNT(*) AS n FROM requests").get()!.n, 0);
      const refused = logLines(h!).filter((l) => l.event === "a2a.refused");
      assert.deepEqual(refused.map(({ reason, client }) => ({ reason, client })), [{ reason: "unauthenticated", client: undefined }]);
    });
  }

  it("origem fora da lista: 403 antes da autenticação; a permitida não libera Authorization", async () => {
    await open();
    const refused = await rpc(h!, "SendMessage", send("oi"), { key: null, headers: { origin: "https://malicioso.exemplo" } });
    assert.equal(refused.status, 403);
    assert.equal(refused.body.error.code, "ORIGIN_NOT_ALLOWED");
    const preflight = await fetch(`${h!.base}/a2a`, {
      method: "OPTIONS",
      headers: { origin: ORIGIN, "access-control-request-method": "POST", "access-control-request-headers": "authorization" },
    });
    assert.doesNotMatch(preflight.headers.get("access-control-allow-headers") ?? "", /authorization/i);
    assert.equal(h!.calls.length, 0);
  });
});

describe("permissão (US3, casos 6 e 7)", () => {
  const WRITE = ["open_incident", "resolve_incident"];
  const textOf = (model: ScriptedModel) =>
    model.received.flat().map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");

  for (const route of Object.keys(ROUTES)) {
    it(`${route}: quem só lê recebe as ferramentas sem as de escrita; quem escreve, todas`, async () => {
      await open({ route });
      await rpc(h!, "SendMessage", send("abra um incidente para o checkout"));
      await rpc(h!, "SendMessage", send("abra um incidente para o checkout"), { key: KEY_WRITE });
      const [read, write] = h!.calls;
      assert.equal(read!.route, route);
      assert.deepEqual(read!.tools.filter((t) => WRITE.includes(t)), []);
      assert.ok(read!.tools.includes("list_alerts"));
      assert.deepEqual(write!.tools.filter((t) => WRITE.includes(t)), WRITE);
      assert.ok(!read!.tools.includes("forget_preference") && !write!.tools.includes("forget_preference"));
      assert.ok(read!.input.startsWith(prefaceFor({ name: "deploy", permission: "read", key: KEY_READ })));
      assert.ok(write!.input.startsWith('Pedido do agente externo "orquestrador" pelo A2A.'));
    });
  }

  it("react de verdade: o modelo pede open_incident, a ferramenta não existe e o store não muda", async () => {
    const model = new ScriptedModel([callTool("open_incident", OPEN_CHECKOUT), reply("Esta credencial não pode agir.")]);
    await open({ real: true, route: "react", model });
    const before = await h!.store.listIncidents("all");
    const t = task(await rpc(h!, "SendMessage", send("abra um incidente para o checkout")));
    assert.equal(t.status.state, "TASK_STATE_COMPLETED");
    assert.deepEqual(await h!.store.listIncidents("all"), before);
    assert.match(textOf(model), /permissão só de leitura/);
    // A conversa gravada tem a mensagem, sem o prefácio.
    const saved = await h!.conversations.load(t.contextId!);
    assert.deepEqual(saved.messages.map((m) => m.content), ["abra um incidente para o checkout", "Esta credencial não pode agir."]);
  });

  it("equipe de verdade: o executor fica sem ferramentas com leitura, e abre o incidente com escrita", async () => {
    const readModel = new ScriptedModel([...HAPPY]);
    await open({ real: true, route: "team", model: readModel });
    const before = await h!.store.listIncidents("all");
    const readTask = task(await rpc(h!, "SendMessage", send("o checkout está instável: abra o que for preciso")));
    assert.equal(readTask.status.state, "TASK_STATE_COMPLETED");
    assert.deepEqual(await h!.store.listIncidents("all"), before);
    await h!.close();

    const writeModel = new ScriptedModel([...HAPPY]);
    await open({ real: true, route: "team", model: writeModel });
    const writeTask = task(await rpc(h!, "SendMessage", send("o checkout está instável: abra o que for preciso"), { key: KEY_WRITE }));
    const opened = await h!.store.listIncidents("all");
    assert.deepEqual(opened.map((i) => i.service), [OPEN_CHECKOUT.service]);
    const record = await h!.requests.load(writeTask.id);
    assert.equal(record.client, "orquestrador");
    assert.ok(record.events.some((e) => e.type === "observation" && e.tool === "open_incident" && !("error" in e)));
  });
});

describe("contexto, GetTask e repetição (US4, casos 8, 9 e 14)", () => {
  it("o mesmo contexto continua a conversa; o de outro, de uma conversa do /chat ou inexistente dá o mesmo -32602", async () => {
    await open();
    const first = task(await rpc(h!, "SendMessage", send("e o checkout?")));
    const second = task(await rpc(h!, "SendMessage", send("e o pagamentos?", { contextId: first.contextId })));
    assert.equal(second.contextId, first.contextId);
    assert.match(h!.calls[1]!.input, /e o checkout\?/); // o histórico foi junto

    await h!.conversations.append("conversa-do-chat", [{ role: "user", content: "oi" }]);
    const refusals = [
      await rpc(h!, "SendMessage", send("x", { contextId: first.contextId }), { key: KEY_WRITE }),
      await rpc(h!, "SendMessage", send("x", { contextId: "conversa-do-chat" })),
      await rpc(h!, "SendMessage", send("x", { contextId: "nao-existe" })),
    ];
    for (const reply of refusals) {
      assert.equal(reply.body.error.code, -32602);
      assert.deepEqual(reply.body.error.data[0].fieldViolations, [{ field: "message.contextId", description: "contextId desconhecido" }]);
    }
    assert.equal(new Set(refusals.map((r) => JSON.stringify(r.body.error))).size, 1);
    assert.equal(h!.calls.length, 2);
  });

  it("a mesma mensagem duas vezes executa uma vez só e devolve a mesma tarefa", async () => {
    await open();
    const params = send("abra um incidente", { messageId: "repetida" });
    const first = task(await rpc(h!, "SendMessage", params));
    const again = await rpc(h!, "SendMessage", params);
    const { status: _a, ...a } = first;
    const { status: _b, ...b } = task(again);
    assert.deepEqual(b, a);
    assert.equal(h!.calls.length, 1);
    assert.ok(logLines(h!).some((l) => l.event === "a2a.replayed" && l.client === "deploy"));
    // Outro cliente com o mesmo messageId é outra mensagem.
    task(await rpc(h!, "SendMessage", params, { key: KEY_WRITE }));
    assert.equal(h!.calls.length, 2);
  });

  it("GetTask: a própria tarefa; a de outro cliente e a do /chat não existem", async () => {
    await open();
    const own = task(await rpc(h!, "SendMessage", send("alertas?")));
    const fetched = await rpc(h!, "GetTask", { id: own.id });
    assert.equal(task(fetched).id, own.id);
    const other = await rpc(h!, "GetTask", { id: own.id }, { key: KEY_WRITE });
    assert.deepEqual([other.status, other.body.error.code], [200, -32001]);
    const chat = await fetch(`${h!.base}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "oi" }),
    });
    const chatId = ((await chat.json()) as { requestId: string }).requestId;
    assert.equal((await rpc(h!, "GetTask", { id: chatId })).body.error.code, -32001);
    assert.equal((await rpc(h!, "GetTask", { id: "nao-existe" })).body.error.code, -32001);
    assert.equal((await rpc(h!, "GetTask", {})).body.error.code, -32602);
  });

  it("GetTask de uma tarefa cujo cliente saiu: falhou, com CLIENT_CLOSED", async () => {
    await open({ timeoutMs: 5_000 });
    const controller = new AbortController();
    const pending = rpc(h!, "SendMessage", send("demora #lento", { messageId: "caiu" }), { signal: controller.signal }).catch(() => null);
    while (h!.calls.length === 0) await new Promise((r) => setTimeout(r, 5));
    controller.abort();
    await pending;
    let id: string | null = null;
    for (let i = 0; i < 100 && id === null; i++) {
      id = await h!.requests.findByMessage("deploy", "caiu");
      if (id === null) await new Promise((r) => setTimeout(r, 10));
    }
    assert.ok(id);
    const t = task(await rpc(h!, "GetTask", { id }));
    assert.equal(t.status.state, "TASK_STATE_FAILED");
    assert.deepEqual(t.metadata, { error: { code: "CLIENT_CLOSED" } });
    // E a repetição da mesma mensagem devolve essa tarefa, sem executar de novo.
    const replay = task(await rpc(h!, "SendMessage", send("demora #lento", { messageId: "caiu" })));
    assert.equal(replay.id, id);
    assert.equal(h!.calls.length, 1);
  });
});

describe("admissão (US5, casos 10 e 11)", () => {
  it("a segunda tarefa simultânea do mesmo cliente dá -31001; outro cliente, ao mesmo tempo, passa", async () => {
    await open();
    const gate = gateOf();
    h!.setGate(gate);
    const held = rpc(h!, "SendMessage", send("segura #porta"));
    await gate.waiting;
    const busy = await rpc(h!, "SendMessage", send("outra"));
    assert.equal(busy.status, 429);
    assert.equal(busy.body.error.code, -31001);
    assert.equal(busy.headers.get("retry-after"), null);
    h!.setGate(undefined);
    task(await rpc(h!, "SendMessage", send("de outro"), { key: KEY_WRITE }));
    gate.open();
    task(await held);
    // Liberada a primeira, o mesmo cliente volta a passar.
    task(await rpc(h!, "SendMessage", send("de novo")));
    assert.equal(h!.calls.length, 3);
    const refused = logLines(h!).filter((l) => l.event === "a2a.refused");
    assert.deepEqual(refused.map((l) => [l.reason, l.client]), [["busy", "deploy"]]);
  });

  it("a tarefa N+1 na janela dá -31002 com Retry-After, sem chamar o modelo; a falha também libera a vaga", async () => {
    let now = Date.parse("2026-12-18T12:00:00.000Z");
    await open({ tasksPerHour: 2, now: () => now });
    task(await rpc(h!, "SendMessage", send("um")));
    now += 10 * 60_000;
    task(await rpc(h!, "SendMessage", send("dois #503"))); // falhou, mas conta e libera
    now += 5 * 60_000;
    const limited = await rpc(h!, "SendMessage", send("três"));
    assert.equal(limited.status, 429);
    assert.equal(limited.body.error.code, -31002);
    assert.deepEqual(limited.body.error.data, { retryAfterSeconds: 45 * 60 });
    assert.equal(limited.headers.get("retry-after"), String(45 * 60));
    assert.equal(h!.calls.length, 2);
    // Outro cliente tem a sua janela; e a repetição de uma mensagem já feita não conta.
    task(await rpc(h!, "SendMessage", send("dele"), { key: KEY_WRITE }));
    assert.equal(h!.calls.length, 3);
    assert.ok(logLines(h!).some((l) => l.event === "a2a.refused" && l.reason === "rate_limited" && l.client === "deploy"));
    // Passada a hora da primeira, abre uma vaga.
    now += 45 * 60_000;
    task(await rpc(h!, "SendMessage", send("quatro")));
    assert.equal(h!.calls.length, 4);
  });

  it("a recusa por admissão não registra nada", async () => {
    let now = Date.parse("2026-12-18T12:00:00.000Z");
    await open({ tasksPerHour: 1, now: () => now });
    task(await rpc(h!, "SendMessage", send("um")));
    const before = (await h!.requests.listSince("2000-01-01T00:00:00.000Z")).length;
    assert.equal((await rpc(h!, "SendMessage", send("dois"))).status, 429);
    assert.equal((await h!.requests.listSince("2000-01-01T00:00:00.000Z")).length, before);
  });

  it("GET /requests/:id traz o cliente, e /stats divide por canal e por cliente (contracts/http.md)", async () => {
    await open();
    const own = task(await rpc(h!, "SendMessage", send("alertas?")));
    task(await rpc(h!, "SendMessage", send("e agora?"), { key: KEY_WRITE }));
    task(await rpc(h!, "SendMessage", send("de novo?"), { key: KEY_WRITE }));
    await fetch(`${h!.base}/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "oi" }) });
    const record = (await (await fetch(`${h!.base}/requests/${own.id}`)).json()) as Record<string, unknown>;
    assert.equal(record.client, "deploy");
    assert.equal("messageId" in record, false);
    const stats = (await (await fetch(`${h!.base}/stats`)).json()) as {
      byChannel: Array<{ channel: string; total: number }>;
      byClient: Array<{ client: string; total: number }>;
    };
    assert.deepEqual(stats.byChannel.map((g) => [g.channel, g.total]), [["chat", 1], ["a2a", 3]]);
    assert.deepEqual(stats.byClient.map((g) => [g.client, g.total]), [["orquestrador", 2], ["deploy", 1]]);
  });
});
