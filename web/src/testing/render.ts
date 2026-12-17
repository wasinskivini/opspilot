// O que os testes de componente usam, já com o DOM montado.
import "./dom.ts";
import assert from "node:assert/strict";
import { afterEach } from "node:test";

export const { act, cleanup, fireEvent, render, screen, waitFor, within } = await import("@testing-library/react");
export const { default: userEvent } = await import("@testing-library/user-event");
const { default: axe } = await import("axe-core");

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});

/** WCAG A e AA. O contraste fica para `tokens.test.ts` e para o navegador: o jsdom não o calcula. */
export async function assertAccessible(): Promise<void> {
  const { violations } = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
  assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(" | ")}`), []);
}
