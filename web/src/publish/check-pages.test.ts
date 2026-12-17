import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkPages } from "./check-pages.ts";

// Como a geração produz hoje (specs/018-web-pages-deploy/research.md, R4).
const FILES = ["index.html", "favicon.svg", "assets/index-Dwx072Gv.js", "assets/index-DhdPnDQ_.css"];
const html = (base = "/opspilot/") => `<!doctype html>
<html lang="pt-BR">
  <head>
    <link rel="icon" type="image/svg+xml" href="${base}favicon.svg" />
    <script type="module" crossorigin src="${base}assets/index-Dwx072Gv.js"></script>
    <link rel="stylesheet" crossorigin href="${base}assets/index-DhdPnDQ_.css">
  </head>
  <body><div id="root"></div></body>
</html>`;

describe("checkPages", () => {
  it("o pacote gerado para /opspilot/, servido em /opspilot/, está pronto", () => {
    assert.deepEqual(checkPages({ files: FILES, indexHtml: html() }, "/opspilot/"), []);
  });

  it("servido em outro caminho: um problema só, com os dois caminhos", () => {
    const problems = checkPages({ files: FILES, indexHtml: html() }, "/ops-pilot/");
    assert.equal(problems.length, 1);
    assert.match(problems[0]!, /\/opspilot\//);
    assert.match(problems[0]!, /\/ops-pilot\//);
  });

  it("gerado na raiz e servido sob um caminho também é recusado", () => {
    const problems = checkPages({ files: FILES, indexHtml: html("/") }, "/opspilot/");
    assert.equal(problems.length, 1);
    assert.match(problems[0]!, /gerada para \/, mas será servida em \/opspilot\//);
  });

  it("sem index.html", () => {
    assert.deepEqual(checkPages({ files: FILES.slice(1), indexHtml: undefined }, "/opspilot/"), ["index.html ausente"]);
  });

  it("um arquivo referenciado que não está no pacote", () => {
    const files = FILES.filter((file) => !file.endsWith(".css"));
    assert.deepEqual(checkPages({ files, indexHtml: html() }, "/opspilot/"), [
      "assets/index-DhdPnDQ_.css referenciado e ausente",
    ]);
  });

  it("a referência com query ou fragmento aponta para o arquivo sem eles", () => {
    const indexHtml = html().replace("favicon.svg", "favicon.svg?v=2#x");
    assert.deepEqual(checkPages({ files: FILES, indexHtml }, "/opspilot/"), []);
  });

  it("mapa de fontes no pacote, mesmo sem ser referenciado", () => {
    const files = [...FILES, "assets/index-Dwx072Gv.js.map"];
    assert.deepEqual(checkPages({ files, indexHtml: html() }, "/opspilot/"), [
      "mapa de fontes no pacote: assets/index-Dwx072Gv.js.map",
    ]);
  });

  it("um index.html sem nenhuma referência local não é o da tela", () => {
    const indexHtml = "<!doctype html><title>outra</title><a href='https://exemplo.com'>x</a>";
    assert.deepEqual(checkPages({ files: FILES, indexHtml }, "/opspilot/"), [
      "nenhum recurso referenciado: o index.html não é o da tela",
    ]);
  });

  it("endereços com esquema, de protocolo relativo e âncoras são ignorados", () => {
    const indexHtml = html().replace(
      "</head>",
      `<link href="https://fonts.example/a.css"><script src="//cdn.example/b.js"></script><a href="#conteudo">ir</a></head>`,
    );
    assert.deepEqual(checkPages({ files: FILES, indexHtml }, "/opspilot/"), []);
  });

  it("um link para a raiz do caminho aponta para o index.html", () => {
    const indexHtml = html().replace("</body>", `<a href="/opspilot/">início</a></body>`);
    assert.deepEqual(checkPages({ files: FILES, indexHtml }, "/opspilot/"), []);
  });

  it("aceita aspas simples e espaços em volta do =", () => {
    const indexHtml = html().replace(`src="/opspilot/assets/index-Dwx072Gv.js"`, `src = '/outro/assets/index-Dwx072Gv.js'`);
    const problems = checkPages({ files: FILES, indexHtml }, "/opspilot/");
    assert.equal(problems.length, 1);
    assert.match(problems[0]!, /gerada para \/outro\//);
  });

  it("vários problemas saem juntos, um por linha", () => {
    const files = ["index.html", "favicon.svg", "assets/a.js.map"];
    assert.deepEqual(checkPages({ files, indexHtml: html() }, "/opspilot/"), [
      "assets/index-Dwx072Gv.js referenciado e ausente",
      "assets/index-DhdPnDQ_.css referenciado e ausente",
      "mapa de fontes no pacote: assets/a.js.map",
    ]);
  });
});
