// conversa-longa.sh (feature 010): specs/010-context-metrics/contracts/conversa-longa.md. O script roda como
// processo filho contra um servidor HTTP falso, em porta efêmera.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { ChatRequest } from "../http/schemas.ts";

const SCRIPT = fileURLToPath(new URL("conversa-longa.sh", import.meta.url));

interface Run {
  code: number;
  /** Linhas impressas, com os espaços reduzidos a um. */
  lines: string[];
  stderr: string;
}

function run(args: string[], env: NodeJS.ProcessEnv = process.env): Promise<Run> {
  return new Promise((resolve) => {
    execFile("/bin/bash", [SCRIPT, ...args], { env }, (error, stdout, stderr) => {
      const lines = stdout.split("\n").flatMap((line) => line.trim().replace(/ +/g, " ") || []);
      resolve({ code: error ? Number(error.code) : 0, lines, stderr });
    });
  });
}

type Body = Record<string, unknown>;
interface Answer {
  status?: number;
  /** Texto vai como está. */
  body: unknown;
}

/** Mensagens por inteiro no turno `n`: até 14; a partir do 9º, volta a 8 a cada resumo (011). */
const literals = (n: number) => (n <= 8 ? 2 * (n - 1) : 8 + 2 * ((n - 9) % 4));

/** O que o `/chat` devolveria no turno `n`, a partir de 1. */
const ok = (n: number, over: Body = {}, metrics: Body = {}): Answer => ({
  body: {
    answer: "há 3 alertas\n\"ALT-001\" 100%",
    stoppedBy: "answer",
    conversationId: "conversa-1",
    metrics: {
      llmCalls: 2,
      latencyMs: 1,
      historyMessages: literals(n),
      promptTokens: 1000 + n,
      contextBreakdown: { instructions: 1, tools: 2, history: n, memories: 0, message: 3, execution: 4 },
      ...metrics,
    },
    ...over,
  },
});

/** Sobe o servidor falso, roda `work` com a url e devolve os corpos recebidos. */
async function withChat(answer: (n: number) => Answer, work: (url: string) => Promise<void>): Promise<Body[]> {
  const bodies: Body[] = [];
  const server = createServer((req, res) => {
    let text = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => (text += chunk));
    req.on("end", () => {
      assert.equal(`${req.method} ${req.url} ${req.headers["content-type"]}`, "POST /chat application/json");
      bodies.push(JSON.parse(text) as Body);
      const { status = 200, body } = answer(bodies.length);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await work(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  return bodies;
}

const HEADER = "turno promptTokens estimativa llmCalls historyMessages";

describe("conversa-longa.sh", () => {
  it("8 turnos na mesma conversa, uma linha por turno", async () => {
    const bodies = await withChat(ok, async (url) => {
      const { code, lines, stderr } = await run(["8", url]);
      assert.deepEqual([code, stderr], [0, ""]);
      const rows = [0, 2, 4, 6, 8, 10, 12, 14].map((history, i) => `${i + 1} ${1001 + i} ${11 + i} 2 ${history}`);
      assert.deepEqual(lines, [HEADER, ...rows]);
    });
    assert.equal(bodies[0]!.conversationId, undefined);
    assert.ok(bodies.slice(1).every((b) => b.conversationId === "conversa-1"));
    for (const body of bodies) {
      assert.ok(ChatRequest.safeParse(body).success, JSON.stringify(body));
      assert.equal(body.userId, undefined); // não gera aprendizado
      assert.doesNotMatch(String(body.message), /\b(abr[aei]|resolv|encerr|cri[ae]|fech)/i); // só consulta
    }
    assert.equal(new Set(bodies.map((b) => b.message)).size, 8);
  });

  it("10 turnos: mostra o histórico voltar a 8 quando a conversa é resumida (011)", async () => {
    await withChat(ok, async (url) => {
      const { code, lines } = await run(["10", url]);
      assert.equal(code, 0);
      assert.deepEqual(lines.slice(8), ["8 1008 18 2 14", "9 1009 19 2 8", "10 1010 20 2 10"]);
    });
  });

  it("com mais turnos que mensagens, a lista recomeça; barra no fim da url não atrapalha", async () => {
    const bodies = await withChat(ok, async (url) => {
      assert.equal((await run(["20", `${url}/`])).code, 0);
    });
    assert.equal(bodies.length, 20);
    assert.ok(bodies.every((b) => typeof b.message === "string" && b.message !== ""));
  });

  it("uso não informado aparece como -, sem interromper; parcial por limite também segue", async () => {
    await withChat(
      (n) => ok(n, n === 2 ? { stoppedBy: "iteration-limit" } : {}, n === 1 ? { promptTokens: null } : {}),
      async (url) => {
        const { code, lines } = await run(["2", url]);
        assert.equal(code, 0);
        assert.deepEqual(lines.slice(1), ["1 - 11 2 0", "2 1002 12 2 2"]);
      },
    );
  });

  const failures: Array<[name: string, answer: Answer, stderr: RegExp]> = [
    ["erro do /chat", { status: 504, body: { error: { code: "TIMEOUT", message: "Tempo esgotado." } } }, /turno 3.*504.*TIMEOUT.*Tempo esgotado\./],
    ["falha do modelo", ok(3, { stoppedBy: "error", error: "429 cota esgotada" }), /turno 3.*429 cota esgotada/],
    ["resposta que não é JSON", { body: "<html>" }, /turno 3.*resposta inesperada/],
    ["JSON que não é do /chat", { body: { ok: true } }, /turno 3.*resposta inesperada/],
    ["erro que não é JSON", { status: 502, body: "<html>" }, /turno 3.*502/],
  ];
  for (const [name, failure, expected] of failures) {
    it(`${name} no 3º turno: para ali, com código 1, e mantém as linhas já impressas`, async () => {
      const bodies = await withChat((n) => (n === 3 ? failure : ok(n)), async (url) => {
        const { code, lines, stderr } = await run(["8", url]);
        assert.equal(code, 1);
        assert.equal(lines.length, 3);
        assert.match(stderr, expected);
      });
      assert.equal(bodies.length, 3);
    });
  }

  it("servidor fora do ar: código 1 e o que fazer", async () => {
    let closed = "";
    await withChat(ok, async (url) => void (closed = url));
    const { code, stderr } = await run(["8", closed]);
    assert.equal(code, 1);
    assert.match(stderr, /^turno 1: sem resposta de \S+ \(.*connect.*\)\n.*npm run dev\n$/);
  });

  it("argumento inválido: código 2, com o uso, sem chamar o servidor", async () => {
    for (const args of [["0"], ["abc"], ["100"], ["-1"], ["1.5"], ["8", "localhost"], ["8", "http://x", "y"]]) {
      const { code, lines, stderr } = await run(args);
      assert.deepEqual([code, lines], [2, []], args.join(" "));
      assert.match(stderr, /uso: npm run conversa-longa/);
    }
  });

  it("sem jq ou sem curl no PATH: código 2, dizendo qual falta", async () => {
    const dir = await mkdtemp(join(tmpdir(), "opspilot-conversa-"));
    try {
      assert.match((await run([], { PATH: dir })).stderr, /falta .*curl/);
      await symlink("/usr/bin/curl", join(dir, "curl"));
      const { code, stderr } = await run([], { PATH: dir });
      assert.equal(code, 2);
      assert.match(stderr, /falta .*jq/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
