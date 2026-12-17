// Cada ação e situação de contracts/web-ui.md "Cartão de aprovação".
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertAccessible, render, screen, userEvent, within } from "../testing/render.ts";
import type { Failure } from "../api/client.ts";
import type { ApprovalItem, Decision } from "../chat/state.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";

const item = (over: Partial<ApprovalItem> = {}): ApprovalItem => ({
  kind: "approval",
  id: 2,
  at: 0,
  approvalId: "a-1",
  requestId: "r-1",
  action: "open_incident",
  args: { title: "Checkout lento", service: "checkout-api", severity: "critical" },
  status: "pending",
  decision: null,
  decidedAt: null,
  failure: null,
  ...over,
});
function show(over: Partial<ApprovalItem> = {}) {
  const decided: Decision[] = [];
  const view = render(<main><h1>t</h1><ApprovalCard item={item(over)} onDecide={(d) => decided.push(d)} /></main>);
  const card = screen.getByRole("group");
  const fields = () => [...card.querySelectorAll("dl:first-of-type > dt")].map((dt) => [dt.textContent, dt.nextElementSibling!.textContent]);
  return { view, card, fields, decided };
}
const settled = (status: ApprovalItem["status"], decision: Decision, failure: Failure | null = null) =>
  show({ status, decision, decidedAt: new Date(2026, 11, 16, 14, 3).getTime(), failure });
const refused = (status: number, over = {}): Failure => ({ kind: "api", status, code: "X", message: "da API", ...over });

describe("ApprovalCard", () => {
  it("abrir incidente: serviço, severidade e título", async () => {
    const { card, fields } = show();
    assert.ok(within(card).getByRole("heading", { name: "Abrir incidente" }));
    assert.deepEqual(fields(), [["Serviço", "checkout-api"], ["Severidade", "critical"], ["Título", "Checkout lento"]]);
    await assertAccessible();
  });

  it("resolver incidente: id e resumo, ou 'sem resumo'", () => {
    const first = show({ action: "resolve_incident", args: { id: "INC-001", summary: "Deploy revertido." } });
    assert.deepEqual(first.fields(), [["Incidente", "INC-001"], ["Resumo", "Deploy revertido."]]);
    first.view.unmount();
    assert.deepEqual(show({ action: "resolve_incident", args: { id: "INC-001" } }).fields()[1], ["Resumo", "sem resumo"]);
  });

  it("um argumento que a tela não conhece aparece com o nome original", () => {
    const { fields } = show({ args: { title: "T", service: "s", severity: "low", notificar: ["time-a"] } });
    assert.deepEqual(fields().at(-1), ["notificar", "time-a"]);
  });

  it("um argumento esperado que não veio é dito, não escondido", () => {
    assert.deepEqual(show({ args: { title: "T", service: "s" } }).fields()[1], ["Severidade", "sem valor"]);
  });

  it("ação desconhecida: o nome dela e todos os argumentos", async () => {
    const { card, fields } = show({ action: "restart_service", args: { service: "checkout-api", replicas: 3, opcoes: { forcar: true } } });
    assert.ok(within(card).getByRole("heading", { name: "Executar restart_service" }));
    assert.deepEqual(fields().slice(0, 2), [["service", "checkout-api"], ["replicas", "3"]]);
    assert.match(card.textContent!, /forcar.*sim/);
    await assertAccessible();
  });

  it("ação desconhecida sem argumentos: diz que não há", () => {
    assert.match(show({ action: "restart_all", args: {} }).card.textContent!, /sem argumentos/i);
  });

  it("pendente: as duas ações com o mesmo destaque, e nenhuma com o foco", async () => {
    const { card, decided } = show();
    const [approve, deny] = within(card).getAllByRole("button");
    assert.deepEqual([approve!.textContent, deny!.textContent], ["Aprovar", "Negar"]);
    assert.equal(approve!.className, deny!.className);
    assert.equal(document.activeElement, document.body);
    await userEvent.setup().click(deny!);
    assert.deepEqual(decided, ["deny"]);
  });

  it("enviando: os botões ficam desabilitados, e o cartão diz o que está em andamento", async () => {
    for (const [status, decision, text] of [["approving", "approve", /Enviando a aprovação/], ["denying", "deny", /Enviando a negativa/]] as const) {
      const { card, decided, view } = settled(status, decision);
      assert.match(card.textContent!, text);
      for (const button of within(card).getAllByRole("button")) {
        assert.equal(button.getAttribute("aria-disabled"), "true");
        await userEvent.setup().click(button);
      }
      assert.deepEqual(decided, []);
      await assertAccessible();
      view.unmount();
    }
  });

  const CASES: Array<[string, ApprovalItem["status"], Decision, Failure | null, RegExp]> = [
    ["aprovada", "approved", "approve", null, /^Aprovada às 14:03/],
    ["negada", "denied", "deny", null, /^Negada às 14:03/],
    ["404", "unavailable", "approve", refused(404), /não está mais disponível.*Aprovação enviada às 14:03/],
    ["400", "unavailable", "approve", refused(400), /recusou a decisão.*não valeu.*Nada foi executado.*Aprovação enviada às 14:03/],
    ["409 com a mesma decisão", "unavailable", "approve", refused(409, { decision: "approve" }), /já tinha sido decidida: aprovada.*Aprovação enviada às 14:03/],
    ["409 com a decisão contrária", "unavailable", "deny", refused(409, { decision: "approve" }), /já tinha sido decidida: aprovada.*Negativa enviada às 14:03/],
    ["409 sem dizer qual", "unavailable", "deny", refused(409), /já tinha sido decidida\..*Negativa enviada às 14:03/],
    ["sem confirmação ao aprovar", "unconfirmed", "approve", null, /Sem confirmação.*pode ter sido executada.*Aprovação enviada às 14:03/],
    ["sem confirmação ao negar", "unconfirmed", "deny", null, /Sem confirmação.*Nada é executado sem aprovação.*Negativa enviada às 14:03/],
  ];
  for (const [name, status, decision, failure, text] of CASES) {
    it(`${name}: o texto, a hora em <time> e nenhum botão`, async () => {
      const { card } = settled(status, decision, failure);
      const outcome = card.querySelector(".outcome")!.parentElement!;
      assert.match(outcome.textContent!, text);
      assert.ok(outcome.querySelector("time")!.getAttribute("datetime"));
      assert.equal(within(card).queryByRole("button"), null);
      await assertAccessible();
    });
  }

  it("ao negar, sem confirmação, não diz que a ação pode ter sido executada", () => {
    assert.doesNotMatch(settled("unconfirmed", "deny").card.textContent!, /pode ter sido/);
  });
});
