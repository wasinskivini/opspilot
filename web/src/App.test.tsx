// A tela inteira, com a API falsa no lugar do `fetch`.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { act, assertAccessible, fireEvent, render, screen, userEvent, waitFor, within } from "./testing/render.ts";
import { App } from "./App.tsx";
import { createFakeApi } from "./testing/fake-api.ts";

/** A tela com uma API falsa que só responde quando `release` é chamado, se `held`. */
function open({ held = false } = {}) {
  let release = () => {};
  const wait = held ? () => new Promise<void>((resolve) => (release = resolve)) : undefined;
  const api = createFakeApi(wait ? { wait } : {});
  const view = render(<App fetch={api.fetch} />);
  return { api, view, user: userEvent.setup(), release: () => act(async () => release()) };
}
const field = () => screen.getByRole("textbox", { name: "Mensagem" }) as HTMLTextAreaElement;
const log = () => screen.getByRole("log");
const ask = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
  await user.type(field(), text);
  await user.keyboard("{Enter}");
};
/** A resposta em si; o mesmo texto está também no raciocínio, recolhido. */
const ANSWER = { selector: ".entry-body > .answer > p" };
const answered = () => within(log()).findByText(/Há 2 alertas disparando/, ANSWER);
const chats = (api: ReturnType<typeof createFakeApi>) => api.received.filter((r) => r.url.endsWith("/chat"));

describe("US1: conversar", () => {
  it("ao abrir: um h1, o que dá para pedir e de 2 a 3 exemplos", async () => {
    open();
    assert.equal(screen.getAllByRole("heading", { level: 1 }).length, 1);
    const examples = within(screen.getByRole("list", { name: "Exemplos" })).getAllByRole("button");
    assert.ok(examples.length >= 2 && examples.length <= 3);
    await assertAccessible();
  });

  it("um exemplo envia a própria pergunta", async () => {
    const { api, user } = open();
    const example = within(screen.getByRole("list", { name: "Exemplos" })).getAllByRole("button")[0]!;
    const text = example.textContent;
    await user.click(example);
    await answered();
    assert.deepEqual(chats(api).map((r) => r.body), [{ message: text }]);
  });

  it("a mensagem aparece na hora, com o andamento e o tempo; a resposta entra depois dela", async () => {
    const { user, release } = open({ held: true });
    await ask(user, "o que está disparando?");
    assert.ok(within(log()).getByText("o que está disparando?"));
    assert.ok(screen.getByRole("status").textContent);
    assert.match(screen.getByRole("timer").textContent!, /^\d+:\d\d$/);
    assert.ok(!log().contains(screen.getByRole("timer")), "o tempo fica fora da região anunciada");
    assert.equal(field().value, "");
    await assertAccessible();
    await release();
    await answered();
    assert.equal(screen.queryByRole("timer"), null);
    const [question, answer] = log().querySelectorAll(".entries > li");
    assert.match(question!.textContent!, /o que está disparando/);
    assert.match(answer!.textContent!, /Há 2 alertas/);
    await assertAccessible();
  });

  it("a segunda mensagem continua a conversa; depois de 'Nova conversa', não leva nada", async () => {
    const { api, user } = open();
    await ask(user, "primeira");
    await answered();
    await ask(user, "segunda");
    await waitFor(() => assert.equal(within(log()).getAllByText(/Há 2 alertas/, ANSWER).length, 2));
    await user.click(screen.getByRole("button", { name: "Nova conversa" }));
    assert.ok(screen.getByRole("list", { name: "Exemplos" }));
    assert.equal(document.activeElement, field());
    await ask(user, "terceira");
    await answered();
    const [first, second, third] = chats(api).map((r) => r.body as Record<string, unknown>);
    assert.deepEqual(first, { message: "primeira" });
    assert.ok(second!.conversationId);
    assert.deepEqual(third, { message: "terceira" });
  });

  it("Shift+Enter quebra a linha, e Enter no meio de uma composição não envia", async () => {
    const { api, user } = open();
    await user.type(field(), "linha 1{Shift>}{Enter}{/Shift}linha 2");
    assert.equal(field().value, "linha 1\nlinha 2");
    fireEvent.keyDown(field(), { key: "Enter", isComposing: true });
    assert.equal(api.received.length, 0);
    await user.keyboard("{Enter}");
    await answered();
    assert.deepEqual(chats(api)[0]!.body, { message: "linha 1\nlinha 2" });
  });

  it("vazia ou acima de 4000 caracteres: não envia, e o motivo fica ligado ao campo", async () => {
    const { api, user } = open();
    await user.click(field());
    await user.keyboard("{Enter}");
    const reason = () => document.getElementById(field().getAttribute("aria-describedby")!)!.textContent!;
    assert.match(reason(), /Escreva uma mensagem/);
    assert.equal(field().getAttribute("aria-invalid"), "true");
    fireEvent.change(field(), { target: { value: "x".repeat(4001) } });
    assert.match(reason(), /4001.*4000/);
    await user.click(screen.getByRole("button", { name: "Enviar" }));
    assert.equal(api.received.length, 0);
    assert.equal(field().value.length, 4001);
    await assertAccessible();
  });

  it("na espera, nada é enviado de novo, o campo aceita texto e o motivo aparece", async () => {
    const { api, user, release } = open({ held: true });
    await user.type(field(), "oi");
    await user.dblClick(screen.getByRole("button", { name: "Enviar" }));
    await ask(user, "outra");
    assert.equal(chats(api).length, 1);
    assert.equal(field().value, "outra");
    assert.match(document.getElementById(field().getAttribute("aria-describedby")!)!.textContent!, /Espere a resposta/);
    await user.click(screen.getByRole("button", { name: "Nova conversa" }));
    assert.ok(within(log()).getByText("oi"), "a conversa não some com um pedido em andamento");
    await release();
    await answered();
  });

  it("uma resposta parcial vem marcada em texto", async () => {
    const { user } = open();
    await ask(user, "resposta parcial");
    assert.ok(await within(log()).findByText(/o copiloto parou antes de terminar/));
  });

  it("erro: explica, mostra o id do pedido, copia, e devolve a mensagem ao campo sem reenviar", async () => {
    const { api, user } = open();
    await ask(user, "erro MODEL_UNAVAILABLE");
    const alert = await screen.findByRole("alert");
    assert.match(alert.textContent!, /list_alerts, open_incident/);
    await user.click(within(alert).getByRole("button", { name: "Copiar id do pedido" }));
    const copied = await navigator.clipboard.readText();
    assert.match(copied, /^[0-9a-f-]{36}$/);
    assert.ok(alert.textContent!.includes(copied));
    await assertAccessible();
    await user.click(within(alert).getByRole("button", { name: "Editar a mensagem" }));
    assert.equal(field().value, "erro MODEL_UNAVAILABLE");
    assert.equal(document.activeElement, field());
    assert.equal(chats(api).length, 1);
  });

  it("devolver a mensagem não apaga o que já foi escrito", async () => {
    const { user } = open();
    await ask(user, "erro INTERNAL");
    const alert = await screen.findByRole("alert");
    await user.type(field(), "rascunho");
    await user.click(within(alert).getByRole("button", { name: "Editar a mensagem" }));
    assert.equal(field().value, "erro INTERNAL\nrascunho");
  });

  it("conversa desconhecida: começa outra com a mesma mensagem", async () => {
    const { api, user } = open();
    await ask(user, "primeira");
    await answered();
    await ask(user, "erro CONVERSATION_NOT_FOUND");
    const alert = await screen.findByRole("alert");
    await user.click(within(alert).getByRole("button", { name: "Começar outra conversa com esta mensagem" }));
    await waitFor(() => assert.equal(chats(api).length, 3));
    assert.deepEqual(chats(api)[2]!.body, { message: "erro CONVERSATION_NOT_FOUND" });
  });

  it("o HTML que vem da API é texto, nunca elemento; o Markdown é formatado (019)", async () => {
    const html = '<img src=x onerror="alert(1)">';
    const body = { requestId: "r", conversationId: "c", answer: `${html} **negrito**`, stoppedBy: "answer", trace: [] };
    render(<App fetch={async () => new Response(JSON.stringify(body))} />);
    await ask(userEvent.setup(), "oi");
    const strong = await within(log()).findByText("negrito", { selector: ".answer strong" });
    assert.ok(strong.closest("p")!.textContent!.includes(html));
    assert.equal(document.querySelector("img"), null);
  });

  it("a resposta vem formatada; a mensagem de quem pergunta, não (019)", async () => {
    const { user } = open();
    await ask(user, "formatação **minha**");
    const table = await within(log()).findByRole("table");
    const answer = table.closest<HTMLElement>(".answer")!;
    assert.ok(answer.querySelector("h2.answer-heading") && answer.querySelector("ol ul") && answer.querySelector("pre code"));
    assert.ok(answer.querySelector("blockquote") && answer.querySelector("td code"));
    assert.doesNotMatch(answer.textContent!, /\*\*|\|---|```|^#/m);
    assert.ok(within(log()).getByText("formatação **minha**", { selector: ".prose" }));
    await assertAccessible();
  });

  it("conteúdo hostil na resposta: nada executa, nada carrega, nenhum link perigoso (019, SC-002)", async () => {
    const { user } = open();
    await ask(user, "conteúdo hostil");
    const answer = (await within(log()).findByText(/Resumo:/, { selector: ".answer > p" })).closest(".answer")!;
    assert.equal(document.querySelectorAll("script, img, iframe, style, link, object, embed").length, 0);
    assert.equal(document.querySelectorAll("[onclick], [onerror]").length, 0);
    for (const a of document.querySelectorAll("a")) assert.match(a.getAttribute("href")!, /^https?:\/\//);
    assert.ok(answer.textContent!.includes("<script>alert('script')</script>"));
    assert.ok(answer.textContent!.includes("rastreio"));
  });
});

describe("US2: aprovar ou negar", () => {
  const decisions = (api: ReturnType<typeof createFakeApi>) =>
    api.received.filter((r) => r.url.includes("/approvals/")).map((r) => (r.body as { decision: string }).decision);
  const card = (name: string) => screen.findByRole("group", { name });
  const button = (within_: HTMLElement, name: string) => within(within_).getByRole("button", { name });

  it("1. o 202 vira um cartão com todos os dados, e o foco não vai para 'Aprovar'", async () => {
    const { api, user } = open();
    await ask(user, "abra um incidente");
    const pending = await card("Abrir incidente");
    for (const value of ["checkout-api", "critical", "Checkout lento"]) assert.ok(within(pending).getByText(value));
    assert.equal(document.activeElement, field());
    assert.deepEqual(decisions(api), []);
    await assertAccessible();
  });

  it("2. aprovar: uma decisão, o andamento, 'Aprovada' com a hora e a resposta", async () => {
    const { api, user, release } = open({ held: true });
    await ask(user, "abra um incidente");
    await release();
    const pending = await card("Abrir incidente");
    await user.click(button(pending, "Aprovar"));
    assert.ok(screen.getByRole("timer"));
    assert.ok(within(pending).getByText(/Enviando a aprovação/));
    await assertAccessible();
    await release();
    assert.ok(await within(log()).findByText(/Feito: a ação foi executada/));
    assert.match(pending.textContent!, /Aprovada às \d\d:\d\d/);
    assert.equal(within(pending).queryByRole("button"), null);
    assert.ok(pending.contains(document.activeElement), "o foco continua no cartão quando os botões somem");
    assert.deepEqual(decisions(api), ["approve"]);
    await assertAccessible();
  });

  it("3. negar: 'Negada' com a hora, e a resposta", async () => {
    const { api, user } = open();
    await ask(user, "abra um incidente");
    const pending = await card("Abrir incidente");
    await user.click(button(pending, "Negar"));
    assert.ok(await within(log()).findByText(/Nada foi executado/));
    assert.match(pending.textContent!, /Negada às \d\d:\d\d/);
    assert.deepEqual(decisions(api), ["deny"]);
  });

  it("4. clique duplo, ou aprovar e negar em seguida: uma decisão só (SC-002)", async () => {
    const { api, user, release } = open({ held: true });
    await ask(user, "abra um incidente");
    await release();
    const pending = await card("Abrir incidente");
    const [approve, deny] = [button(pending, "Aprovar"), button(pending, "Negar")];
    await act(async () => {
      approve.click();
      approve.click();
      deny.click();
    });
    await user.click(deny);
    await release();
    await within(log()).findByText(/Feito/);
    assert.deepEqual(decisions(api), ["approve"]);
  });

  it("5. duas ações: o segundo cartão aparece abaixo do primeiro, já decidido", async () => {
    const { api, user } = open();
    await ask(user, "duas ações");
    await user.click(button(await card("Abrir incidente"), "Aprovar"));
    const second = await card("Resolver incidente");
    const all = within(log()).getAllByRole("group", { name: /incidente/ });
    assert.deepEqual(all.map((c) => c.getAttribute("data-status")), ["approved", "pending"]);
    assert.notEqual(document.activeElement, button(second, "Aprovar"));
    await user.click(button(second, "Negar"));
    await within(log()).findByText(/Nada foi executado/);
    assert.deepEqual(decisions(api), ["approve", "deny"]);
  });

  it("6. decisão recusada pela API: o cartão explica e não oferece mais as ações", async () => {
    for (const [message, text] of [["aprovação expirada", /não está mais disponível/], ["já decidida", /já tinha sido decidida.*negada/i]] as const) {
      const { api, user, view } = open();
      await ask(user, message);
      const pending = await card("Abrir incidente");
      await user.click(button(pending, "Aprovar"));
      await waitFor(() => assert.match(pending.textContent!, text));
      assert.equal(within(pending).queryByRole("button"), null);
      assert.equal(screen.queryByRole("alert"), null);
      assert.deepEqual(decisions(api), ["approve"]);
      view.unmount();
    }
  });

  it("7. conexão perdida: não reenvia, e diz o que se sabe de cada decisão", async () => {
    for (const [name, known, never] of [["Aprovar", /pode ter sido executada/, /$^/], ["Negar", /nada é executado sem aprovação/i, /pode ter sido/]] as const) {
      const { api, user, view } = open();
      await ask(user, "conexão perdida ao decidir");
      const pending = await card("Abrir incidente");
      await user.click(button(pending, name));
      const alert = await screen.findByRole("alert");
      for (const place of [pending, alert]) {
        assert.match(place.textContent!, known);
        assert.doesNotMatch(place.textContent!, never);
      }
      assert.equal(within(pending).queryByRole("button"), null);
      assert.equal(within(alert).queryByRole("button", { name: "Editar a mensagem" }), null);
      assert.equal(decisions(api).length, 1);
      view.unmount();
    }
  });

  it("com um cartão pendente, o campo não envia e diz por quê; conversa nova não decide nada", async () => {
    const { api, user } = open();
    await ask(user, "abra um incidente");
    await card("Abrir incidente");
    await ask(user, "outra coisa");
    assert.equal(chats(api).length, 1);
    assert.equal(field().value, "outra coisa");
    assert.match(document.getElementById("message-note")!.textContent!, /Aprove ou negue/);
    await user.click(screen.getByRole("button", { name: "Nova conversa" }));
    assert.equal(screen.queryByRole("group", { name: "Abrir incidente" }), null);
    assert.deepEqual(decisions(api), []);
  });

  it("fechar a página não decide nada (FR-009)", async () => {
    const { api, user, view } = open();
    await ask(user, "abra um incidente");
    await card("Abrir incidente");
    view.unmount();
    assert.deepEqual(decisions(api), []);
  });
});

describe("US4: a engrenagem", () => {
  const url = () => screen.getByRole("textbox", { name: "URL da API" }) as HTMLInputElement;
  const gear = () => screen.getByRole("button", { name: "Configuração" });
  async function change(user: ReturnType<typeof userEvent.setup>, to: string) {
    await user.clear(url());
    await user.type(url(), `${to}{Enter}`);
  }

  it("a mensagem seguinte vai para a URL nova, sem a conversa anterior", async () => {
    const { api, user } = open();
    await ask(user, "primeira");
    await answered();
    await user.click(gear());
    assert.equal(url().value, "http://127.0.0.1:3000");
    await change(user, "http://127.0.0.1:3001/");
    await user.click(screen.getByRole("button", { name: "Trocar e começar outra conversa" }));
    assert.equal(screen.queryByRole("dialog"), null);
    assert.equal(document.activeElement, field());
    assert.ok(screen.getByRole("list", { name: "Exemplos" }));
    await ask(user, "segunda");
    await answered();
    assert.deepEqual(api.received.map((r) => [r.url, r.body]), [
      ["http://127.0.0.1:3000/chat", { message: "primeira" }],
      ["http://127.0.0.1:3001/chat", { message: "segunda" }],
    ]);
  });

  it("a URL e o tema continuam valendo depois de recarregar", async () => {
    const first = open();
    await first.user.click(gear());
    await first.user.click(screen.getByRole("radio", { name: "Escuro" }));
    assert.equal(document.documentElement.dataset.theme, "dark");
    await change(first.user, "http://127.0.0.1:3001");
    first.view.unmount();
    document.documentElement.removeAttribute("data-theme");
    const { api, user } = open();
    assert.equal(document.documentElement.dataset.theme, "dark");
    await ask(user, "oi");
    await answered();
    assert.equal(api.received[0]!.url, "http://127.0.0.1:3001/chat");
  });

  it("um erro sem resposta abre a engrenagem, e salvar não reenvia nada", async () => {
    const { api, user } = open();
    await ask(user, "conexão perdida");
    const alert = await screen.findByRole("alert");
    assert.match(alert.textContent!, /http:\/\/127\.0\.0\.1:3000/);
    await user.click(within(alert).getByRole("button", { name: "Configurar a API" }));
    assert.ok(screen.getByRole("dialog", { name: "Configuração" }));
    await user.click(screen.getByRole("button", { name: "Salvar URL" }));
    assert.equal(chats(api).length, 1);
  });

  it("na espera, a URL não muda", async () => {
    const { user, release } = open({ held: true });
    await ask(user, "oi");
    await user.click(gear());
    await change(user, "http://127.0.0.1:3001");
    assert.ok(screen.getByRole("dialog"));
    await user.click(screen.getByRole("button", { name: "Fechar" }));
    await release();
    await answered();
    await user.click(gear());
    assert.equal(url().value, "http://127.0.0.1:3000");
  });
});
