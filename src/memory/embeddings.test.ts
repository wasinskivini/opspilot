// Carga preguiçosa e única do modelo (feature 008, contracts/memory.md). Extrator falso: sem biblioteca,
// sem modelo e sem rede.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { createEmbed, EMBEDDING_SIZE, MODEL_CACHE_DIR, MODEL_ID, type Extractor } from "./embeddings.ts";

/** Extrator que devolve sempre o mesmo buffer, como uma biblioteca que reaproveita memória. */
function fakeExtractor() {
  const data = new Float32Array(EMBEDDING_SIZE);
  const calls: Array<{ text: string; options: unknown }> = [];
  const extractor: Extractor = async (text, options) => {
    calls.push({ text, options });
    data.fill(text.length);
    return { data };
  };
  return { extractor, calls };
}

describe("createEmbed", () => {
  it("só carrega no primeiro uso, e chamadas simultâneas carregam uma vez", async () => {
    const { extractor } = fakeExtractor();
    let loads = 0;
    const embed = createEmbed(async () => {
      loads += 1;
      return extractor;
    });
    assert.equal(loads, 0);
    await Promise.all([embed("a"), embed("b"), embed("c")]);
    await embed("d");
    assert.equal(loads, 1);
  });

  it("falha na carga não fica guardada: a chamada seguinte tenta de novo", async () => {
    const { extractor } = fakeExtractor();
    let loads = 0;
    const embed = createEmbed(async () => {
      loads += 1;
      if (loads === 1) throw new Error("sem rede");
      return extractor;
    });
    await assert.rejects(embed("a"), /sem rede/);
    assert.equal((await embed("a")).length, EMBEDDING_SIZE);
    assert.equal(loads, 2);
  });

  it("pede a média dos tokens e o vetor normalizado", async () => {
    const { extractor, calls } = fakeExtractor();
    await createEmbed(async () => extractor)("oi");
    assert.deepEqual(calls, [{ text: "oi", options: { pooling: "mean", normalize: true } }]);
  });

  it("devolve uma cópia: o cálculo seguinte não altera o vetor anterior", async () => {
    const { extractor } = fakeExtractor();
    const embed = createEmbed(async () => extractor);
    const first = await embed("a");
    await embed("abc");
    assert.equal(first[0], 1);
  });

  it("tamanho inesperado é erro", async () => {
    const embed = createEmbed(async () => async () => ({ data: new Float32Array(10) }));
    await assert.rejects(embed("a"), /10 posições.*384/);
  });
});

/** Roda `script` num processo novo: a biblioteca guarda estado global. Devolve o JSON impresso. */
function inProcess(script: string, cwd = process.cwd()): unknown {
  const args = ["--import", import.meta.resolve("tsx"), "--input-type=module", "-e", script];
  return JSON.parse(execFileSync(process.execPath, args, { encoding: "utf8", cwd }));
}

const MODULE = JSON.stringify(new URL("./embeddings.ts", import.meta.url).href);

describe("embeddings.ts", () => {
  it("importar o módulo não carrega a biblioteca", () => {
    const loaded = inProcess(`
      import { registerHooks } from "node:module";
      const seen = [];
      registerHooks({ resolve(s, c, next) { seen.push(s); return next(s, c); } });
      await import(${MODULE});
      console.log(JSON.stringify(seen.filter((s) => /huggingface|onnxruntime/.test(s))));
    `);
    assert.deepEqual(loaded, []);
  });

  /** Chama `loadModel` com a rede bloqueada: o erro (ou `null`), as URLs pedidas e o tamanho do vetor. */
  const loadOffline = (options: { localOnly?: boolean }, cwd?: string) =>
    inProcess(
      `
      const urls = [];
      globalThis.fetch = async (url) => { urls.push(String(url)); throw new TypeError("rede bloqueada"); };
      const { createEmbed, loadModel } = await import(${MODULE});
      const embed = createEmbed(() => loadModel(${JSON.stringify(options)}));
      const [size, error] = await embed("oi").then((v) => [v.length, null], (e) => [null, e.name]);
      console.log(JSON.stringify({ size, error, urls }));
    `,
      cwd,
    ) as { size: number | null; error: string | null; urls: string[] };

  function inTempDir(test: (dir: string) => void): void {
    const dir = mkdtempSync(join(tmpdir(), "opspilot-modelo-"));
    try {
      test(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("localOnly sem o modelo: ModelFileNotFoundError, sem acessar a rede nem criar arquivos", () => {
    inTempDir((dir) => {
      assert.deepEqual(loadOffline({ localOnly: true }, dir), { size: null, error: "ModelFileNotFoundError", urls: [] });
      assert.deepEqual(readdirSync(dir), []);
    });
  });

  it("sem o modelo e sem localOnly: tenta baixar do huggingface.co", () => {
    inTempDir((dir) => {
      const { error, urls } = loadOffline({}, dir);
      assert.ok(error !== null);
      assert.ok(urls.length > 0 && urls.every((u) => u.startsWith(`https://huggingface.co/${MODEL_ID}/`)), urls.join());
    });
  });

  // Com os arquivos reais, se já tiverem sido baixados.
  const cached = resolve(MODEL_CACHE_DIR, MODEL_ID);
  const revision = existsSync(cached) ? readdirSync(cached).find((name) => /^[0-9a-f]{40}$/.test(name)) : undefined;
  const skip = revision === undefined ? "modelo ausente em data/models: rode `npm run model`" : false;

  it("com o modelo em cache, funciona sem rede", { skip }, () => {
    assert.deepEqual(loadOffline({}), { size: EMBEDDING_SIZE, error: null, urls: [] });
  });

  it("cache sem o tokenizer (download interrompido) conta como modelo ausente", { skip }, () => {
    inTempDir((dir) => {
      const partial = join(dir, MODEL_CACHE_DIR, MODEL_ID, revision!);
      for (const file of ["config.json", "tokenizer_config.json", "onnx/model_quantized.onnx"]) {
        mkdirSync(dirname(join(partial, file)), { recursive: true });
        symlinkSync(join(cached, revision!, file), join(partial, file));
      }
      assert.equal(loadOffline({ localOnly: true }, dir).error, "ModelFileNotFoundError");
    });
  });
});
