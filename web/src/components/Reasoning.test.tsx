// Cada linha de contracts/web-ui.md "Ver raciocínio".
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertAccessible, cleanup, render, screen, userEvent, waitFor, within } from "../testing/render.ts";
import { App } from "../App.tsx";
import { TraceItem } from "../api/schemas.ts";
import { createFakeApi, ERROR_SCENARIOS, FULL_TRACE } from "../testing/fake-api.ts";
import { TraceList } from "./Reasoning.tsx";

const show = (...events: unknown[]) => {
  const view = render(<main><TraceList trace={events.map((e) => TraceItem.parse(e))} /></main>);
  const entries = [...view.container.querySelectorAll<HTMLElement>(".trace > li")];
  return { view, entries, text: entries[0]?.textContent ?? "" };
};
const one = (event: Record<string, unknown>) => show({ node: "react", ...event }).text;

describe("os eventos do trace", () => {
  it("os 10 tipos, na ordem, cada um com o seu rótulo e a etapa", async () => {
    const { entries } = show(...FULL_TRACE);
    assert.deepEqual(
      entries.map((e) => e.querySelector("strong")!.textContent),
      ["Resumo do histórico", "Troca de modelo", "Rota", "Plano", "Pensamento", "Ação", "Resultado", "Resultado", "Crítica", "Passagem", "Passagem", "Resposta"],
    );
    entries.forEach((e, i) => assert.ok(e.textContent!.includes(`etapa: ${FULL_TRACE[i]!.node}`)));
    await assertAccessible();
  });

  it("resumo: mensagens, texto e tokens, ou 'desconhecido'", () => {
    const event = { type: "summarize", messages: 8, summary: "Investigava o checkout." };
    assert.match(one({ ...event, promptTokens: 120 }), /8 mensagens.*Investigava o checkout\..*120/);
    assert.match(one({ ...event, promptTokens: null }), /desconhecido/);
  });

  it("rota: rota, motivo e quem escolheu", () => {
    const route = { type: "route", route: "react", reason: "consulta simples" };
    for (const [source, who] of [["router", "roteador"], ["client", "cliente"], ["outra", "outra"]] as const) {
      assert.match(one({ ...route, source }), new RegExp(`react.*consulta simples.*${who}`));
    }
    assert.match(one({ ...route, source: "fallback", failure: "HTTP 503" }), /padrão.*falhou.*HTTP 503/);
  });

  it("passagem (020): turno, destino pelo nome e a instrução em texto", async () => {
    const { entries } = show({ node: "team", type: "handoff", turn: 2, to: "planejador", brief: "planeje **já** <b>agora</b>" });
    const entry = entries[0]!;
    assert.equal(entry.querySelector("strong")!.textContent, "Passagem");
    assert.match(entry.textContent!, /Passagem.*2.*Para.*planejador.*Instrução.*planeje \*\*já\*\* <b>agora<\/b>/);
    assert.equal(entry.querySelector("b"), null); // nem Markdown nem HTML
    assert.equal(entry.dataset.failed, "false");
    await assertAccessible();
  });

  it("passagem para fim aparece como encerramento", () => {
    assert.match(one({ type: "handoff", turn: 4, to: "fim", brief: "relate o incidente" }), /Para.*encerramento.*relate o incidente/);
  });

  it("passagem com falha do supervisor: o tipo no lugar da instrução, destacada como falha", () => {
    const { entries } = show({ node: "team", type: "handoff", turn: 3, to: "fim", brief: "", failure: "OutputParserException" });
    assert.match(entries[0]!.textContent!, /o supervisor falhou \(OutputParserException\)/);
    assert.doesNotMatch(entries[0]!.textContent!, /Instrução/);
    assert.equal(entries[0]!.dataset.failed, "true");
  });

  it("destino desconhecido aparece como veio; handoff sem turno cai no evento desconhecido", () => {
    assert.match(one({ type: "handoff", turn: 1, to: "revisor", brief: "x" }), /Para.*revisor/);
    const { entries } = show({ node: "team", type: "handoff", to: "fim", brief: "x" });
    assert.match(entries[0]!.querySelector("strong")!.textContent!, /^handoff$/);
  });

  it("troca de modelo: de, para, falha e tentativas", () => {
    assert.match(one({ type: "fallback", from: "a/um", to: "b/dois", failure: "TimeoutError", attempts: 2 }), /a\/um.*b\/dois.*TimeoutError.*2/);
  });

  it("ação e resultado: a ferramenta e os dados", () => {
    assert.match(one({ type: "action", tool: "list_alerts", args: { status: "firing" } }), /list_alerts.*status.*firing/);
    assert.match(one({ type: "action", tool: "list_services", args: {} }), /list_services.*sem campos/);
    assert.match(one({ type: "observation", tool: "list_alerts", result: { alerts: [{ id: "ALT-001" }] } }), /list_alerts.*ALT-001/);
    assert.match(one({ type: "observation", tool: "list_alerts" }), /sem valor/);
  });

  it("um resultado com falha se distingue em texto, não só pela cor", () => {
    const { entries } = show({ node: "react", type: "observation", tool: "x", error: "sem resposta" }, { node: "react", type: "observation", tool: "x", result: 1 });
    assert.match(entries[0]!.textContent!, /Falhou: sem resposta/);
    assert.equal(entries[0]!.dataset.failed, "true");
    assert.doesNotMatch(entries[1]!.textContent!, /Falhou/);
  });

  it("plano: passos numerados", () => {
    const { entries } = show({ node: "p", type: "plan", steps: ["um", "dois"] });
    assert.deepEqual([...entries[0]!.querySelectorAll("ol > li")].map((e) => e.textContent), ["um", "dois"]);
  });

  it("crítica: texto, veredito ou decisão, e os passos restantes só se houver", () => {
    assert.match(one({ type: "critique", text: "Faltou o id.", verdict: "reprovada", remainingSteps: [] }), /Faltou o id\..*Veredito.*reprovada/);
    assert.doesNotMatch(one({ type: "critique", text: "t", verdict: "aprovada", remainingSteps: [] }), /Passos restantes|Decisão/);
    assert.match(one({ type: "critique", text: "t", decision: "ajustar", remainingSteps: ["ler"] }), /Decisão.*ajustar.*Passos restantes.*ler/);
  });

  it("tipo inventado: o nome dele e os dados, sem derrubar os demais (SC-003)", async () => {
    const { entries } = show(...FULL_TRACE, { node: "banco", type: "votação", para: "especialista" }, "solto");
    assert.equal(entries.length, FULL_TRACE.length + 2);
    assert.match(entries.at(-2)!.textContent!, /votação.*etapa: banco.*especialista/);
    assert.match(entries.at(-1)!.textContent!, /evento sem tipo.*solto/);
    await assertAccessible();
  });

  it("sem eventos: diz que não há", () => {
    assert.match(show().view.container.textContent!, /nenhuma etapa/i);
  });
});

describe("US3: ver raciocínio", () => {
  async function ask(message: string, api = createFakeApi()) {
    const user = userEvent.setup();
    render(<App fetch={api.fetch} />);
    await user.type(screen.getByRole("textbox", { name: "Mensagem" }), `${message}{Enter}`);
    await waitFor(() => assert.equal(screen.queryByRole("timer"), null));
    return { api, user };
  }
  const toggle = () => screen.queryByText("Ver raciocínio");
  const details = () => toggle()!.closest("details")!;

  it("numa resposta: recolhido, e abrir não chama a API", async () => {
    const { api, user } = await ask("oi");
    assert.equal(details().open, false);
    await user.click(toggle()!);
    assert.equal(details().open, true);
    assert.equal(details().querySelectorAll(".trace > li").length, FULL_TRACE.length);
    assert.equal(api.received.length, 1);
    await assertAccessible();
  });

  it("num erro com registro: busca uma vez, ao abrir", async () => {
    const { api, user } = await ask("erro TIMEOUT");
    assert.equal(api.received.length, 1, "nada é buscado antes de abrir");
    await user.click(toggle()!);
    await waitFor(() => assert.ok(details().querySelector(".trace > li")));
    await user.click(toggle()!);
    await user.click(toggle()!);
    assert.deepEqual(api.received.slice(1).map((r) => r.method), ["GET"]);
    await assertAccessible();
  });

  it("carregando, e depois vazio", async () => {
    let release = () => {};
    const api = createFakeApi();
    const held: typeof fetch = async (input, init) => {
      if (String(input).includes("/requests/")) await new Promise<void>((resolve) => (release = resolve));
      return api.fetch(input, init);
    };
    const { user } = await ask("erro INTERNAL sem etapas", { ...api, fetch: held });
    await user.click(toggle()!);
    assert.match(details().textContent!, /Buscando/);
    assert.doesNotMatch(details().textContent!, /nenhuma etapa/i);
    release();
    await waitFor(() => assert.match(details().textContent!, /nenhuma etapa/i));
  });

  it("sem registro: diz qual pedido, e não oferece tentar de novo", async () => {
    const { user } = await ask("erro INTERNAL sem registro");
    await user.click(toggle()!);
    await waitFor(() => assert.match(details().textContent!, /não tem registro.*[0-9a-f]{8}-/));
    assert.equal(within(details()).queryByRole("button"), null);
  });

  it("falha ao buscar: explica, e tentar de novo é uma escolha da pessoa", async () => {
    const api = createFakeApi();
    let down = true;
    const flaky: typeof fetch = async (input, init) => {
      if (String(input).includes("/requests/") && down) throw new TypeError("Failed to fetch");
      return api.fetch(input, init);
    };
    const { user } = await ask("erro TIMEOUT", { ...api, fetch: flaky });
    await user.click(toggle()!);
    await waitFor(() => assert.match(details().textContent!, /não respondeu/));
    await assertAccessible();
    down = false;
    await user.click(within(details()).getByRole("button", { name: "Buscar de novo" }));
    await waitFor(() => assert.ok(details().querySelector(".trace > li")));
  });

  it("um pedido recusado não oferece: não tem registro", async () => {
    for (const { code } of ERROR_SCENARIOS.filter((s) => s.status < 500)) {
      await ask(`erro ${code}`);
      assert.equal(toggle(), null, code);
      cleanup();
    }
  });

  it("sem resposta, não há o que buscar", async () => {
    await ask("conexão perdida");
    assert.equal(toggle(), null);
  });
});
