import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertAccessible, render, screen, within } from "../testing/render.ts";
import { DataView } from "./DataView.tsx";

const show = (value: unknown) => render(<main><DataView value={value} label="Resultado" /></main>).container;

describe("DataView", () => {
  it("objeto: cada campo com o nome original e o valor", () => {
    const view = show({ service: "checkout-api", replicas: 3, ativo: true });
    assert.deepEqual([...view.querySelectorAll("dt")].map((e) => e.textContent), ["service", "replicas", "ativo"]);
    assert.deepEqual([...view.querySelectorAll("dd")].map((e) => e.textContent), ["checkout-api", "3", "sim"]);
  });

  it("lista de objetos: tabela, com a união dos campos e os ausentes ditos em texto", async () => {
    show([{ id: "A", total: 1 }, { id: "B", nota: "x" }]);
    const table = screen.getByRole("table");
    assert.deepEqual(within(table).getAllByRole("columnheader").map((e) => e.textContent), ["id", "total", "nota"]);
    const rows = within(table).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell").map((c) => c.textContent));
    assert.deepEqual(rows, [["A", "1", "sem valor"], ["B", "sem valor", "x"]]);
    await assertAccessible();
  });

  it("lista de valores: lista", () => {
    show(["a", "b"]);
    assert.deepEqual(screen.getAllByRole("listitem").map((e) => e.textContent), ["a", "b"]);
  });

  it("vazios e nulo são ditos, nunca um espaço em branco", () => {
    for (const [value, text] of [[[], "nenhum item"], [{}, "sem campos"], [null, "sem valor"], [undefined, "sem valor"], ["", "texto vazio"], [0, "0"], [false, "não"]] as const) {
      const view = render(<DataView value={value} />);
      assert.equal(view.container.textContent, text);
      view.unmount();
    }
  });

  it("aninhado: a lista de dentro também vira tabela", async () => {
    const view = show({ alerts: [{ id: "ALT-001", tags: ["p95"] }], total: 1 });
    assert.ok(within(view.querySelector("dd")!).getByRole("table"));
    await assertAccessible();
  });

  it("com rótulo, rola no próprio quadro e se alcança pelo teclado; um valor simples, não", () => {
    show({ a: 1 });
    assert.equal(screen.getByRole("group", { name: "Resultado" }).tabIndex, 0);
    const simple = render(<DataView value="x" label="Outro" />);
    assert.equal(simple.queryByRole("group", { name: "Outro" }), null);
  });

  it("um texto muito longo também rola no próprio quadro", () => {
    show("linha\n".repeat(200));
    assert.ok(screen.getByRole("group", { name: "Resultado" }));
  });

  it("HTML aparece como texto", () => {
    const view = show({ nota: "<img src=x>" });
    assert.equal(view.querySelector("img"), null);
    assert.equal(view.querySelector("dd")!.textContent, "<img src=x>");
  });
});
