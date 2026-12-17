import "../testing/render.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { DEFAULT_API_URL } from "./api-url.ts";
import { applyTheme, canPersist, KEYS, loadSettings, saveApiUrl, saveTheme } from "./storage.ts";

const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
function withStorage(get: () => unknown, use: () => void) {
  Object.defineProperty(globalThis, "localStorage", { get, configurable: true });
  try {
    use();
  } finally {
    Object.defineProperty(globalThis, "localStorage", original);
  }
}

const DEFAULTS = { apiUrl: DEFAULT_API_URL, theme: null };

describe("configuração no navegador", () => {
  it("sem nada guardado: a URL padrão e o tema do sistema", () => {
    assert.deepEqual(loadSettings(), DEFAULTS);
    assert.equal(DEFAULT_API_URL, "http://127.0.0.1:3000");
  });

  it("grava e lê; o tema do sistema não guarda nada", () => {
    saveApiUrl("http://127.0.0.1:3001");
    saveTheme("dark");
    assert.deepEqual(loadSettings(), { apiUrl: "http://127.0.0.1:3001", theme: "dark" });
    assert.deepEqual(KEYS, { apiUrl: "opspilot.apiUrl", theme: "opspilot.theme" });
    saveTheme(null);
    assert.equal(localStorage.getItem(KEYS.theme), null);
    assert.equal(loadSettings().theme, null);
  });

  it("um valor inválido guardado cai no padrão", () => {
    localStorage.setItem(KEYS.apiUrl, "javascript:alert(1)");
    localStorage.setItem(KEYS.theme, "roxo");
    assert.deepEqual(loadSettings(), DEFAULTS);
  });

  it("sem armazenamento, ou com um que lança: nada quebra, e a tela pode avisar", () => {
    assert.equal(canPersist(), true);
    const throwing = () => {
      throw new Error("bloqueado");
    };
    for (const get of [() => undefined, throwing, () => ({ getItem: throwing, setItem: throwing, removeItem: throwing })]) {
      withStorage(get, () => {
        assert.equal(canPersist(), false);
        assert.deepEqual(loadSettings(), DEFAULTS);
        saveApiUrl("http://127.0.0.1:3001");
        saveTheme("dark");
      });
    }
  });

  it("applyTheme fixa o tema no <html>, ou o devolve ao sistema", () => {
    applyTheme("dark");
    assert.equal(document.documentElement.dataset.theme, "dark");
    applyTheme(null);
    assert.equal(document.documentElement.hasAttribute("data-theme"), false);
  });
});

describe("o script do index.html, antes da primeira pintura", () => {
  const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;
  const run = () => new Function(script)();

  it("aplica só um tema válido, e não quebra sem armazenamento", () => {
    assert.ok(html.indexOf("<script>") < html.indexOf('type="module"'));
    localStorage.setItem(KEYS.theme, "dark");
    run();
    assert.equal(document.documentElement.dataset.theme, "dark");
    applyTheme(null);
    localStorage.setItem(KEYS.theme, "roxo");
    run();
    withStorage(() => {
      throw new Error("bloqueado");
    }, run);
    assert.equal(document.documentElement.hasAttribute("data-theme"), false);
  });
});
