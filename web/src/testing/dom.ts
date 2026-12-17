// Ambiente DOM dos testes, com jsdom sobre o node:test (017, research R2). Importar antes do React e da Testing Library.
import { JSDOM } from "jsdom";

export const PAGE = "http://localhost:5173/opspilot/";

const { window } = new JSDOM('<!doctype html><html lang="pt-BR"><head><title>War room</title></head><body></body></html>', {
  url: PAGE,
  pretendToBeVisual: true,
});

const GLOBALS = [
  "document", "navigator", "localStorage", "location", "Node", "Element", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement",
  "DocumentFragment", "MutationObserver", "Event", "KeyboardEvent", "getComputedStyle",
] as const;
Object.defineProperty(globalThis, "window", { value: window, configurable: true, writable: true });
for (const name of GLOBALS) {
  Object.defineProperty(globalThis, name, { value: window[name], configurable: true, writable: true });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// O jsdom não rola. No Chrome atual, scrollIntoView devolve uma Promise: um efeito que a retorne quebra a tela.
Object.assign(window.Element.prototype, { scrollIntoView: () => Promise.resolve() });

// O jsdom não tem showModal nem close. O foco preso e a volta ao botão são do elemento nativo, conferidos no navegador.
const dialog = window.HTMLDialogElement.prototype;
dialog.showModal ??= function (this: HTMLDialogElement) {
  this.setAttribute("open", "");
};
dialog.close ??= function (this: HTMLDialogElement) {
  if (!this.hasAttribute("open")) return;
  this.removeAttribute("open");
  this.dispatchEvent(new window.Event("close"));
};
