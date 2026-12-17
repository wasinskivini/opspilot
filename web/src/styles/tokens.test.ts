// O que dá para provar dos temas sem navegador: contraste AA de cada par, escala de espaço e nada fora dos tokens (T004).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const tokens = withoutComments(read("./tokens.css"));
const app = withoutComments(read("./app.css"));

const colors = new Map(
  [...tokens.matchAll(/--color-([\w-]+):\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\);/g)].map(
    ([, name, light, dark]) => [name!, { light: light!, dark: dark! }],
  ),
);

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
}

const SEVERITIES = ["severity-critical", "severity-high", "severity-medium", "severity-low"];
const TEXT = ["text", "text-muted", "accent", "danger", "success", ...SEVERITIES];
const SURFACES = ["bg", "surface"];
const PAIRS: Array<[front: string, back: string, minimum: number]> = [
  ...TEXT.flatMap((front) => SURFACES.map((back): [string, string, number] => [front, back, 4.5])),
  ["on-accent", "accent", 4.5],
  ...["border", "focus"].flatMap((front) => SURFACES.map((back): [string, string, number] => [front, back, 3])),
];

describe("tokens", () => {
  it("toda cor das instruções de design existe, com valor nos dois temas", () => {
    for (const name of [...TEXT, ...SURFACES, "border", "focus"]) assert.ok(colors.has(name), `falta --color-${name}`);
    const declared = [...tokens.matchAll(/--color-([\w-]+):/g)].map(([, name]) => name);
    assert.deepEqual(declared, [...colors.keys()], "toda cor usa light-dark(#claro, #escuro)");
  });

  for (const theme of ["light", "dark"] as const) {
    it(`contraste AA no tema ${theme}`, () => {
      for (const [front, back, minimum] of PAIRS) {
        const ratio = contrast(colors.get(front)![theme], colors.get(back)![theme]);
        assert.ok(ratio >= minimum, `${front} sobre ${back}: ${ratio.toFixed(2)}, mínimo ${minimum}`);
      }
    });
  }

  it("no escuro, a superfície elevada é mais clara que o fundo", () => {
    assert.ok(luminance(colors.get("surface")!.dark) > luminance(colors.get("bg")!.dark));
  });

  it("o espaço é a escala de oito valores", () => {
    const spaces = Object.fromEntries([...tokens.matchAll(/--space-(\d+):\s*([\d.]+)rem;/g)].map(([, k, v]) => [k, Number(v)]));
    assert.deepEqual(spaces, { 1: 0.25, 2: 0.5, 3: 0.75, 4: 1, 6: 1.5, 8: 2, 12: 3, 16: 4 });
  });

  it("o tema escolhido fixa o color-scheme, e sem escolha vale o do sistema", () => {
    assert.match(tokens, /:root\s*{[^}]*color-scheme:\s*light dark;/);
    for (const theme of ["light", "dark"]) {
      assert.match(tokens, new RegExp(`:root\\[data-theme="${theme}"\\]\\s*{\\s*color-scheme:\\s*${theme};`));
    }
  });
});

describe("app.css e componentes", () => {
  it("app.css tem regras, e só usa tokens que existem", () => {
    const used = [...app.matchAll(/var\((--[\w-]+)/g)].map(([, name]) => name!);
    assert.ok(used.length > 0);
    for (const name of used) assert.ok(tokens.includes(`${name}:`), `${name} não existe`);
  });

  it("nenhum valor de cor fora de tokens.css", () => {
    const components = new URL("../components/", import.meta.url);
    const sources = readdirSync(components).map((name) => [name, read(`../components/${name}`)] as const);
    for (const [name, text] of [["app.css", app] as const, ...sources]) {
      assert.doesNotMatch(text, /#[0-9a-f]{3,8}\b(?=[;,\s)"])|\b(?:rgba?|hsla?|oklch|oklab)\(/i, name);
    }
  });

  it("margin, padding e gap só usam a escala", () => {
    for (const [, property, value] of app.matchAll(/(?:^|[\s;{])((?:margin|padding|gap|row-gap|column-gap)[\w-]*):\s*([^;]+);/g)) {
      for (const part of value!.split(/\s+(?![^(]*\))/)) {
        assert.match(part, /^(?:0|auto|var\(--space-\d+\))$/, `${property}: ${value}`);
      }
    }
  });

  it("tamanho e peso de texto só usam tokens", () => {
    for (const [, property, value] of app.matchAll(/(font-size|font-weight):\s*([^;]+);/g)) {
      assert.match(value!, /^(?:inherit|var\(--(?:text|weight)-[\w-]+\))$/, `${property}: ${value}`);
    }
  });
});
