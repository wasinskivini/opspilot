// Importar o ponto de entrada não sobe o servidor (guarda import.meta.main): se subisse, este
// arquivo tentaria ler o ambiente e escutar uma porta.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it, mock } from "node:test";
import { createLearner, type Learner } from "./agents/learning.ts";
import { gate, GatedModel } from "./agents/testing/gated-model.ts";
import { structured } from "./agents/testing/scripted-model.ts";
import { ConversationNotFoundError, RequestNotFoundError } from "./domain/errors.ts";
import { openStores, parseServerArgs, ServerUsageError, shutdown } from "./index.ts";
import { SqliteMemoryStore } from "./memory/memory-store.ts";
import { fakeEmbed } from "./memory/testing/fake-embed.ts";
import { StoreUnavailableError } from "./store/ops-store.ts";
import type { RequestRecord } from "./store/request-store.ts";
import { SqliteConversationStore } from "./store/sqlite-conversation-store.ts";
import { SqliteOpsStore } from "./store/sqlite-ops-store.ts";
import { textLog } from "./obs/logger.ts";

function usageError(argv: string[]): ServerUsageError {
  try {
    parseServerArgs(argv);
  } catch (e) {
    assert.ok(e instanceof ServerUsageError, `esperava ServerUsageError, veio ${String(e)}`);
    return e;
  }
  assert.fail("deveria ter lançado ServerUsageError");
}

describe("parseServerArgs", () => {
  it("sem flags, usa a base SQLite", () => {
    assert.deepEqual(parseServerArgs([]), { store: "sqlite" });
  });

  it("aceita --store memory", () => {
    assert.deepEqual(parseServerArgs(["--store", "memory"]), { store: "memory" });
  });

  it("--store inválido lista os valores válidos", () => {
    const e = usageError(["--store", "foo"]);
    assert.match(e.message, /--store/);
    assert.match(e.message, /Válidos: sqlite, memory/);
    assert.match(e.message, /uso: npm run dev -- \[--store sqlite\|memory\]/);
  });

  it("json e mysql deixaram de existir", () => {
    for (const store of ["json", "mysql"]) {
      assert.match(usageError(["--store", store]).message, new RegExp(`valor inválido "${store}". Válidos: sqlite, memory`));
    }
  });

  it("flag desconhecida lista as flags válidas", () => {
    const e = usageError(["--port", "8080"]);
    assert.match(e.message, /flag desconhecida "--port"/);
    assert.match(e.message, /--store/);
  });

  it("argumentos soltos são rejeitados", () => {
    const e = usageError(["memory"]);
    assert.match(e.message, /argumento inesperado "memory"/);
  });
});

describe("openStores: operações e conversas na mesma base (007, US2)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "opspilot-index-"));
  after(() => rm(dir, { recursive: true, force: true }));

  it("sqlite: a conversa e o incidente sobrevivem a fechar e reabrir", async () => {
    const path = join(dir, "ops.db");
    const first = openStores("sqlite", path);
    const id = await first.conversations.create();
    await first.conversations.append(id, [{ role: "user", content: "oi" }]);
    await first.store.openIncident({ title: "x", service: "auth", severity: "low" });
    first.close();

    const second = openStores("sqlite", path);
    try {
      assert.equal((await second.conversations.load(id)).messages[0]!.content, "oi");
      assert.equal((await second.store.listIncidents()).length, 1);
    } finally {
      second.close();
    }
  });

  it("memory: as conversas são descartadas ao fechar", async () => {
    const first = openStores("memory", ":memory:");
    const id = await first.conversations.create();
    await first.conversations.append(id, [{ role: "user", content: "oi" }]);
    first.close();
    const second = openStores("memory", ":memory:");
    await assert.rejects(second.conversations.load(id), ConversationNotFoundError);
    second.close();
  });

  it("tabela messages incompatível: StoreUnavailableError, e a conexão de operações é fechada", () => {
    const path = join(dir, "antiga.db");
    const raw = new DatabaseSync(path);
    raw.exec("CREATE TABLE messages (id INTEGER PRIMARY KEY, conversation_id TEXT, texto TEXT)");
    raw.close();
    const close = mock.method(SqliteOpsStore.prototype, "close");
    try {
      assert.throws(
        () => openStores("sqlite", path),
        (e) => e instanceof StoreUnavailableError && /estrutura incompatível \(tabela messages\)/.test(e.message),
      );
      assert.equal(close.mock.callCount(), 1);
    } finally {
      close.mock.restore();
    }
  });
});

describe("openStores: memórias na mesma base (008, US1)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "opspilot-index-memorias-"));
  after(() => rm(dir, { recursive: true, force: true }));
  const { embed } = fakeEmbed();

  it("sqlite: o fato sobrevive a fechar e reabrir", async () => {
    const path = join(dir, "ops.db");
    const first = openStores("sqlite", path, embed);
    await first.memories.remember("vini", "Moro em Lisboa");
    first.close();

    const second = openStores("sqlite", path, embed);
    try {
      assert.deepEqual((await second.memories.recall("vini", "Moro em Lisboa")).map((m) => m.fact), ["Moro em Lisboa"]);
    } finally {
      second.close();
    }
  });

  it("memory: os fatos são descartados ao fechar", async () => {
    const first = openStores("memory", ":memory:", embed);
    await first.memories.remember("vini", "Moro em Lisboa");
    first.close();
    const second = openStores("memory", ":memory:", embed);
    assert.deepEqual(await second.memories.recall("vini", "Moro em Lisboa"), []);
    second.close();
  });

  it("tabela memories incompatível: StoreUnavailableError, e as duas conexões abertas são fechadas", () => {
    const path = join(dir, "antiga.db");
    const raw = new DatabaseSync(path);
    raw.exec("CREATE TABLE memories (id INTEGER PRIMARY KEY, user_id TEXT, texto TEXT)");
    raw.close();
    const closes = [SqliteOpsStore, SqliteConversationStore].map((c) => mock.method(c.prototype, "close"));
    try {
      assert.throws(
        () => openStores("sqlite", path, embed),
        (e) => e instanceof StoreUnavailableError && /estrutura incompatível \(tabela memories\)/.test(e.message),
      );
      assert.deepEqual(closes.map((c) => c.mock.callCount()), [1, 1]);
    } finally {
      for (const c of closes) c.mock.restore();
    }
  });
});

describe("openStores: pedidos na mesma base (015, US1)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "opspilot-index-pedidos-"));
  after(() => rm(dir, { recursive: true, force: true }));
  const ID = "11111111-1111-4111-8111-111111111111";
  const RECORD: RequestRecord = {
    id: ID,
    startedAt: "2026-12-15T18:40:02.113Z",
    durationMs: 10,
    outcome: "failed",
    status: 504,
    errorCode: "TIMEOUT",
    conversationId: null,
    userId: null,
    message: "oi",
    route: null,
    stoppedBy: null,
    metrics: null,
    events: [{ node: "contexto", type: "summarize", summary: "x" }],
  };

  it("sqlite: o registro sobrevive a fechar, ao seed e a reabrir", async () => {
    const path = join(dir, "ops.db");
    const first = openStores("sqlite", path);
    await first.requests.save(RECORD);
    first.close();
    await assert.rejects(first.requests.load(ID), /finalized|not open/); // a conexão também é fechada

    const seeded = new SqliteOpsStore(path); // o que o npm run seed faz
    await seeded.reset();
    seeded.close();

    const second = openStores("sqlite", path);
    try {
      assert.deepEqual(await second.requests.load(ID), RECORD);
    } finally {
      second.close();
    }
  });

  it("memory: os registros são descartados ao fechar", async () => {
    const first = openStores("memory", ":memory:");
    await first.requests.save(RECORD);
    first.close();
    const second = openStores("memory", ":memory:");
    await assert.rejects(second.requests.load(ID), RequestNotFoundError);
    second.close();
  });

  it("tabela requests incompatível: StoreUnavailableError, e as conexões abertas são fechadas", () => {
    const path = join(dir, "antiga.db");
    const raw = new DatabaseSync(path);
    raw.exec("CREATE TABLE requests (id TEXT PRIMARY KEY, started_at TEXT, outcome TEXT, conversation_id TEXT, status INTEGER, error_code TEXT, duration_ms REAL)");
    raw.close();
    const closes = [SqliteOpsStore, SqliteConversationStore, SqliteMemoryStore].map((c) => mock.method(c.prototype, "close"));
    try {
      assert.throws(
        () => openStores("sqlite", path),
        (e) => e instanceof StoreUnavailableError && /estrutura incompatível \(tabela requests\)/.test(e.message),
      );
      assert.deepEqual(closes.map((c) => c.mock.callCount()), [1, 1, 1]);
    } finally {
      for (const c of closes) c.mock.restore();
    }
  });
});

describe("shutdown (009, US3)", () => {
  const FACT = "Prefiro ser chamado de Vini";

  /** Servidor numa porta efêmera e um refletor com a análise parada em `slow`. */
  async function running() {
    const server = createServer((_req, res) => res.end("ok"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const memories = new SqliteMemoryStore(":memory:", { embed: fakeEmbed().embed });
    const model = new GatedModel([structured("learning", { hasLearning: true, fact: FACT })]);
    const slow = gate();
    model.gates.push(slow.promise);
    const lines: string[] = [];
    const learner = createLearner({ model, memories, log: textLog((line) => void lines.push(line)) });
    return { server, memories, learner, slow, lines };
  }

  it("a base só é fechada depois do aprendizado em curso, que é gravado", async () => {
    const { server, memories, learner, slow } = await running();
    const atClose: string[][] = [];
    learner.learn("vini", "me chame de Vini");
    const stopped = shutdown({ server, learner, close: () => void atClose.push(memories._all("vini").map((m) => m.fact)) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(atClose, []);
    slow.open();
    await stopped;
    assert.deepEqual(atClose, [[FACT]]);
    memories.close();
  });

  it("aprendizado travado: termina no limite, e nada é gravado nem tentado com a base fechada", async () => {
    const { server, memories, learner, slow, lines } = await running();
    learner.learn("vini", "me chame de Vini");
    await shutdown({ server, learner, close: () => memories.close(), drainMs: 20 });
    slow.open();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(lines, ["[ops-pilot] aprendizado: falhou na análise (AbortError)"]);
  });

  it("ordem: servidor, refletor, base", async () => {
    const { server, memories } = await running();
    const { port } = server.address() as AddressInfo;
    const order: string[] = [];
    const learner: Learner = {
      learn: () => {},
      async drain() {
        await assert.rejects(fetch(`http://127.0.0.1:${port}`)); // já não aceita pedidos
        order.push("refletor");
      },
    };
    server.once("close", () => order.push("servidor"));
    await shutdown({ server, learner, close: () => void order.push("base") });
    assert.deepEqual(order, ["servidor", "refletor", "base"]);
    memories.close();
  });
});

describe("subida com OPENROUTER_MODEL_FALLBACK (014, US5)", () => {
  async function freePort(): Promise<number> {
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const { port } = probe.address() as AddressInfo;
    await new Promise((resolve) => probe.close(resolve));
    return port;
  }

  /**
   * O ponto de entrada num processo à parte, só com o ambiente dado: sem `.env`, base em memória, sem rede. Devolve o código de
   * saída, ou "no ar" se ele subiu; o processo é sempre encerrado.
   */
  async function boot(
    env: Record<string, string>,
    { preload = [], use }: { preload?: string[]; use?: (base: string) => Promise<void> } = {},
  ): Promise<{ outcome: number | null | "no ar"; stderr: string }> {
    const port = await freePort();
    const child = spawn(process.execPath, ["--import", "tsx", ...preload, "src/index.ts", "--store", "memory"], {
      env: { PATH: process.env.PATH, OPENROUTER_API_KEY: "chave-falsa", HOST: "127.0.0.1", PORT: String(port), ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => void (stderr += chunk));
    const closed = new Promise<number | null>((resolve) => child.once("close", resolve));
    const listening = new Promise<"no ar">((resolve) =>
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        stdout += chunk;
        if (stdout.includes("OpsPilot ouvindo")) resolve("no ar");
      }),
    );
    try {
      const outcome = await Promise.race([listening, closed]);
      if (outcome === "no ar") await use?.(`http://127.0.0.1:${port}`);
      return { outcome, stderr };
    } finally {
      child.kill("SIGTERM");
      await closed;
    }
  }

  it("fora do formato ou igual ao principal: sai com código 2, nomeando a variável", async () => {
    const cases = [
      ["abc", /OPENROUTER_MODEL_FALLBACK: deve ser um id do OpenRouter/],
      ["p/principal", /OPENROUTER_MODEL_FALLBACK: igual a OPENROUTER_MODEL;/],
    ] as const;
    for (const [fallback, message] of cases) {
      const { outcome, stderr } = await boot({ OPENROUTER_MODEL: "p/principal", OPENROUTER_MODEL_FALLBACK: fallback });
      assert.equal(outcome, 2);
      assert.match(stderr, message);
      assert.doesNotMatch(stderr, /chave-falsa/);
    }
  });

  it("OPSPILOT_CORS_ORIGINS inválida: sai com código 2; válida: a origem é aceita (017, US5)", async () => {
    const refused = await boot({ OPSPILOT_CORS_ORIGINS: "*" });
    assert.equal(refused.outcome, 2);
    assert.match(refused.stderr, /OPSPILOT_CORS_ORIGINS: o item 1 /);
    const { outcome, stderr } = await boot(
      { OPSPILOT_CORS_ORIGINS: "https://exemplo.github.io" },
      {
        use: async (base) => {
          const statusFor = async (origin: string) => (await fetch(`${base}/stats`, { headers: { origin } })).status;
          assert.deepEqual([await statusFor("https://exemplo.github.io"), await statusFor("http://localhost:5173")], [200, 403]);
        },
      },
    );
    assert.equal(outcome, "no ar", stderr);
  });

  it("vazia ou válida: sobe", async () => {
    for (const fallback of ["", "p/reserva"]) {
      const { outcome, stderr } = await boot({ OPENROUTER_MODEL: "p/principal", OPENROUTER_MODEL_FALLBACK: fallback });
      assert.equal(outcome, "no ar", stderr);
    }
  });

  it("a reserva configurada atende quando o principal cai", async () => {
    // Troca a rede do processo filho: o principal não existe, e a reserva responde.
    const provider = `globalThis.fetch = async (_url, init) => {
      const { model } = JSON.parse(init.body);
      const message = { role: "assistant", content: "ok" };
      const ok = { id: "r", object: "chat.completion", created: 1, model, choices: [{ index: 0, finish_reason: "stop", message }] };
      const body = model === "p/reserva" ? ok : { error: { message: "não existe", code: 404 } };
      return new Response(JSON.stringify(body), { status: body === ok ? 200 : 404, headers: { "content-type": "application/json" } });
    };`;
    const { outcome, stderr } = await boot(
      { OPENROUTER_MODEL: "p/principal", OPENROUTER_MODEL_FALLBACK: "p/reserva" },
      {
        preload: ["--import", `data:text/javascript,${encodeURIComponent(provider)}`],
        use: async (base) => {
          const response = await fetch(`${base}/chat`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ message: "oi", strategy: "react" }),
          });
          const { answer, metrics } = (await response.json()) as { answer: string; metrics: { modelUsed: string } };
          assert.deepEqual([response.status, answer, metrics.modelUsed], [200, "ok", "p/reserva"]);
        },
      },
    );
    assert.equal(outcome, "no ar");
    // 015: fora o aviso do node:sqlite, o stderr é só JSON, do modelo ao servidor, com o id do pedido.
    const lines = stderr.split("\n").filter((line) => line !== "" && !/ExperimentalWarning|--trace-warnings/.test(line));
    const events = lines.map((line) => JSON.parse(line) as { event: string; requestId?: string });
    assert.deepEqual(events.map((e) => e.event), ["request.start", "model.fallback", "trace", "trace", "trace", "request.end"]);
    assert.equal(new Set(events.map((e) => e.requestId)).size, 1);
  });
});
