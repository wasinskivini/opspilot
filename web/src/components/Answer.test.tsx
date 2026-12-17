// Cada linha de specs/019-formatted-answer/contracts/answer.md.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertAccessible, render } from "../testing/render.ts";
import { HOSTILE_ANSWER } from "../testing/fake-api.ts";
import { Answer, safeHref } from "./Answer.tsx";

const show = (text: string) => {
  const { container } = render(
    <main>
      <Answer text={text} />
    </main>,
  );
  return container.querySelector<HTMLElement>(".answer")!;
};
const tags = (root: Element, selector: string) => [...root.querySelectorAll(selector)].map((e) => e.tagName.toLowerCase());

const TABLE = "| Severidade | Serviço | Alerta | Disparou |\n|---|---|---|---:|\n| critical | `checkout-api` | Latência p95 | 3 |";
const CODE = "```sh\nkubectl rollout undo deployment/checkout-api --namespace producao --to-revision=41\n```";

describe("Markdown → elemento", () => {
  it("parágrafos, ênfases e código em linha", () => {
    const answer = show("Um **forte**, um *leve* e um ~~riscado~~, com `checkout-api`.\n\nOutro parágrafo.");
    assert.deepEqual(tags(answer, ":scope > *"), ["p", "p"]);
    assert.equal(answer.querySelector("strong")!.textContent, "forte");
    assert.equal(answer.querySelector("em")!.textContent, "leve");
    assert.equal(answer.querySelector("del")!.textContent, "riscado");
    assert.equal(answer.querySelector("p > code")!.textContent, "checkout-api");
  });

  it("listas com e sem número, aninhadas, e lista de tarefas", () => {
    const answer = show("1. primeiro\n   - detalhe\n2. segundo\n\n- [x] feito\n- [ ] a fazer");
    assert.deepEqual(tags(answer, ":scope > *"), ["ol", "ul"]);
    assert.equal(answer.querySelector("ol > li > ul > li")!.textContent, "detalhe");
    const boxes = [...answer.querySelectorAll<HTMLInputElement>("ul input[type=checkbox]")];
    assert.deepEqual(boxes.map((b) => [b.checked, b.disabled]), [[true, true], [false, true]]);
  });

  it("tabela: dentro de um grupo rolável com foco e nome, com cabeçalho", () => {
    const answer = show(TABLE);
    const group = answer.querySelector<HTMLElement>(":scope > .answer-scroll")!;
    assert.equal(group.getAttribute("role"), "group");
    assert.equal(group.getAttribute("aria-label"), "Tabela: Severidade, Serviço, Alerta, Disparou");
    assert.equal(group.tabIndex, 0);
    assert.deepEqual([...group.querySelectorAll("thead th")].map((th) => th.textContent), ["Severidade", "Serviço", "Alerta", "Disparou"]);
    assert.equal(group.querySelector("tbody td code")!.textContent, "checkout-api");
  });

  it("célula curta nunca quebra; só texto longo quebra, entre palavras", () => {
    const long = "Pagamentos falhando por taxa de erro 5xx alta";
    const cells = [...show(`| ID | Título | Aberto em |\n|---|---|---|\n| INC-003 | ${long} | 2026-12-08T12:06:47.806Z |`).querySelectorAll("td")];
    assert.deepEqual(cells.map((td) => td.className), ["", "answer-cell-long", ""]);
  });

  it("bloco de código: pre com foco, sem realce", () => {
    const pre = show(CODE).querySelector<HTMLElement>(":scope > pre")!;
    assert.equal(pre.tabIndex, 0);
    assert.match(pre.querySelector("code")!.textContent!, /^kubectl rollout undo/);
    assert.equal(pre.querySelectorAll("span").length, 0);
  });

  it("citação e linha horizontal", () => {
    const answer = show("> cuidado com o deploy\n\n---\n\nfim");
    assert.deepEqual(tags(answer, ":scope > *"), ["blockquote", "hr", "p"]);
  });

  it("todo título vira h2 pequeno, de # a ######", () => {
    const answer = show([1, 2, 3, 4, 5, 6].map((n) => `${"#".repeat(n)} nível ${n}`).join("\n\n"));
    assert.deepEqual(tags(answer, ":scope > *"), ["h2", "h2", "h2", "h2", "h2", "h2"]);
    for (const h of answer.querySelectorAll("h2")) assert.equal(h.className, "answer-heading");
  });

  it("sem Markdown: o mesmo texto, com as quebras de linha", () => {
    const answer = show("linha 1\nlinha 2\n\nsegundo parágrafo");
    assert.deepEqual([...answer.querySelectorAll("p")].map((p) => p.textContent), ["linha 1\nlinha 2", "segundo parágrafo"]);
  });

  it("Markdown incompleto: nenhum texto perdido", () => {
    const answer = show("| a | b |\n|---|---|\n| um | dois\n\n**negrito sem fim e ```\ncódigo sem fecho");
    for (const word of ["um", "dois", "negrito sem fim", "código sem fecho"]) assert.ok(answer.textContent!.includes(word), word);
  });

  it("HTML em linha e em bloco aparece como texto", () => {
    const html = '<script>alert(1)</script> e <b onclick="x()">negrito?</b>';
    const answer = show(`antes ${html}\n\n<div onclick="y()">bloco</div>`);
    assert.ok(answer.textContent!.includes(html));
    assert.ok(answer.textContent!.includes('<div onclick="y()">bloco</div>'));
    assert.equal(answer.querySelectorAll("script, b, div:not(.answer-scroll)").length, 0);
  });

  for (const theme of ["light", "dark"]) {
    it(`acessível com tabela, código, lista de tarefas e títulos (tema ${theme})`, async () => {
      document.documentElement.dataset.theme = theme;
      show(`# Alertas\n\n${TABLE}\n\n${CODE}\n\n- [x] rollback\n- [ ] avisar\n\n> nota`);
      await assertAccessible();
    });
  }
});

describe("segurança", () => {
  it("safeHref: só http e https, sem diferenciar maiúsculas", () => {
    for (const url of ["http://exemplo.com", "https://www.githubstatus.com/x?y=1#z", "HTTPS://EXEMPLO.COM"]) assert.equal(safeHref(url), url);
    const refused = ["javascript:alert(1)", "JavaScript:alert(1)", " javascript:x", "data:text/html,x", "vbscript:msgbox", "file:///etc/passwd"];
    for (const url of [...refused, "mailto:a@b.c", "/opspilot/", "relativo", "#ancora", "//exemplo.com", "", " https://x.com", "https:x"]) {
      assert.equal(safeHref(url), undefined, url);
    }
  });

  it("link permitido: abre em outra aba, sem acesso à tela nem origem, e avisa o leitor de tela", () => {
    const link = show("veja [o status](https://www.githubstatus.com)").querySelector("a")!;
    assert.equal(link.getAttribute("href"), "https://www.githubstatus.com");
    assert.equal(link.target, "_blank");
    assert.equal(link.rel, "noopener noreferrer");
    assert.equal(link.querySelector(".visually-hidden")!.textContent, " (abre em outra aba)");
    assert.match(link.textContent!, /^o status/);
  });

  it("links automáticos passam pela mesma regra", () => {
    const links = [...show("<https://a.com> e www.b.com").querySelectorAll("a")];
    assert.deepEqual(links.map((a) => a.getAttribute("href")), ["https://a.com", "http://www.b.com"]);
  });

  it("link recusado: o texto, sem destino", () => {
    const answer = show("[um](javascript:alert(1)) [dois](data:text/html,x) [três](/opspilot/) [quatro](mailto:a@b.c)");
    assert.equal(answer.querySelectorAll("a").length, 0);
    assert.equal(answer.textContent, "um dois três quatro");
  });

  it("imagem: só o texto alternativo, sem img nem preload", () => {
    const answer = show("antes ![gráfico de erros](https://exemplo.invalid/x.png) depois");
    assert.equal(answer.textContent, "antes gráfico de erros depois");
    assert.equal(document.querySelectorAll("img, link").length, 0);
  });

  it("as amostras hostis: nenhum elemento, atributo ou destino proibido (SC-002)", () => {
    const answer = show(HOSTILE_ANSWER);
    assert.equal(document.querySelectorAll("script, img, iframe, style, link, object, embed").length, 0);
    const handlers = [...document.querySelectorAll("*")].flatMap((e) => e.getAttributeNames().filter((n) => n.startsWith("on")));
    assert.deepEqual(handlers, []);
    for (const a of answer.querySelectorAll("a")) assert.match(a.getAttribute("href")!, /^https?:\/\//);
    for (const text of ["<script>alert('script')</script>", "<iframe", "<style>", "<div onclick", "<a href=\"javascript:"]) {
      assert.ok(answer.textContent!.includes(text), text);
    }
  });
});
