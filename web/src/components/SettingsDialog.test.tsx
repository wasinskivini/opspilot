import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertAccessible, render, screen, userEvent, waitFor } from "../testing/render.ts";
import { DEFAULT_API_URL } from "../settings/api-url.ts";
import { SettingsDialog } from "./SettingsDialog.tsx";

type Props = Parameters<typeof SettingsDialog>[0];

function open(over: Partial<Props> = {}) {
  const log: unknown[][] = [];
  const props: Props = {
    apiUrl: "http://127.0.0.1:3001",
    theme: null,
    hasConversation: false,
    waiting: false,
    persistent: true,
    pageProtocol: "http:",
    onSaveApiUrl: (url) => log.push(["url", url]),
    onTheme: (theme) => log.push(["theme", theme]),
    onClose: () => log.push(["close"]),
    ...over,
  };
  render(<main><h1>t</h1><SettingsDialog {...props} /></main>);
  return { log, user: userEvent.setup() };
}
const field = () => screen.getByRole("textbox", { name: "URL da API" }) as HTMLInputElement;
const note = () => field().getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
const button = (name: string | RegExp) => screen.getByRole("button", { name });
async function type(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.clear(field());
  await user.type(field(), text.replaceAll("[", "[["));
}

describe("SettingsDialog", () => {
  it("mostra a URL em uso; salvar outra fecha e a entrega normalizada", async () => {
    const { log, user } = open();
    assert.ok(screen.getByRole("dialog", { name: "Configuração" }));
    assert.equal(field().value, "http://127.0.0.1:3001");
    assert.equal(document.activeElement, field());
    await assertAccessible();
    await type(user, "http://localhost:4000/{Enter}");
    assert.deepEqual(log, [["close"], ["url", "http://localhost:4000"]]);
  });

  it("restaurar padrão preenche o campo, e salvar a aplica", async () => {
    const { log, user } = open();
    await user.click(button("Restaurar padrão"));
    assert.equal(field().value, DEFAULT_API_URL);
    assert.deepEqual(log, []);
    await user.click(button("Salvar URL"));
    assert.deepEqual(log.at(-1), ["url", DEFAULT_API_URL]);
  });

  it("salvar a mesma URL só fecha", async () => {
    const { log, user } = open({ hasConversation: true });
    await user.click(button("Salvar URL"));
    assert.deepEqual(log, [["close"]]);
  });

  it("URL inválida: o erro fica ligado ao campo, e nada muda", async () => {
    const { log, user } = open();
    await type(user, "localhost:3000{Enter}");
    assert.equal(field().getAttribute("aria-invalid"), "true");
    assert.match(note(), /Comece com http:\/\/ ou https:\/\//);
    assert.equal(document.activeElement, field());
    assert.deepEqual(log, []);
    await assertAccessible();
    await user.type(field(), "x");
    assert.equal(field().getAttribute("aria-invalid"), "false");
  });

  it("com uma conversa aberta: pede confirmação no próprio diálogo", async () => {
    const { log, user } = open({ hasConversation: true });
    await type(user, "http://localhost:4000");
    await user.click(button("Salvar URL"));
    assert.deepEqual(log, []);
    assert.match(screen.getByRole("alert").textContent!, /começa outra conversa.*http:\/\/127\.0\.0\.1:3001/);
    assert.equal(document.activeElement, button("Manter a atual"), "Enter de novo não confirma sem querer");
    await assertAccessible();
    await user.click(button("Manter a atual"));
    assert.deepEqual(log, []);
    assert.equal(field().value, "http://localhost:4000");
    await user.click(button("Salvar URL"));
    await user.click(button("Trocar e começar outra conversa"));
    assert.deepEqual(log, [["close"], ["url", "http://localhost:4000"]]);
  });

  it("na espera: salvar a URL fica bloqueado, com o motivo; o tema, não", async () => {
    const { log, user } = open({ waiting: true, hasConversation: true });
    await type(user, "http://localhost:4000{Enter}");
    await user.click(button("Salvar URL"));
    assert.equal(button("Salvar URL").getAttribute("aria-disabled"), "true");
    assert.match(note(), /Espere a resposta/);
    await user.click(screen.getByRole("radio", { name: "Escuro" }));
    assert.deepEqual(log, [["theme", "dark"]]);
  });

  it("avisos que não impedem salvar: HTTPS com HTTP, e sem armazenamento", async () => {
    const { log, user } = open({ pageProtocol: "https:", persistent: false });
    assert.match(note(), /pedir permissão/);
    assert.ok(screen.getByText(/só até fechar a página/));
    await type(user, "http://192.168.0.10:3000");
    assert.match(note(), /vai bloquear/);
    await assertAccessible();
    await user.click(button("Salvar URL"));
    assert.deepEqual(log.at(-1), ["url", "http://192.168.0.10:3000"]);
  });

  it("tema: sistema, claro ou escuro, com o atual marcado", async () => {
    const { log, user } = open({ theme: "light" });
    assert.deepEqual(screen.getAllByRole("radio").map((r) => r.parentElement!.textContent), ["Sistema", "Claro", "Escuro"]);
    assert.equal((screen.getByRole("radio", { name: "Claro" }) as HTMLInputElement).checked, true);
    await user.click(screen.getByRole("radio", { name: "Sistema" }));
    assert.deepEqual(log, [["theme", null]]);
  });

  it("fechar não salva nada", async () => {
    const { log, user } = open();
    await type(user, "http://localhost:4000");
    await user.click(button("Fechar"));
    await waitFor(() => assert.deepEqual(log, [["close"]]));
  });
});
