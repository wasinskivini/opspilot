// A configuração guardada no navegador. Sem armazenamento, nada quebra: a escolha vale na memória da página (o estado do App), e
// `canPersist` deixa a tela avisar.
import { DEFAULT_API_URL, parseApiUrl } from "./api-url.ts";

/** `null` segue o sistema. */
export type Theme = "light" | "dark" | null;
export interface Settings {
  apiUrl: string;
  theme: Theme;
}

/** `index.html` lê a do tema antes da primeira pintura. */
export const KEYS = { apiUrl: "opspilot.apiUrl", theme: "opspilot.theme" } as const;

function attempt<T>(use: (storage: Storage) => T): T | undefined {
  try {
    return use(localStorage); // o próprio acesso pode lançar
  } catch {
    return undefined;
  }
}

export function loadSettings(): Settings {
  const url = parseApiUrl(attempt((s) => s.getItem(KEYS.apiUrl)) ?? "");
  const theme = attempt((s) => s.getItem(KEYS.theme));
  return { apiUrl: url.ok ? url.url : DEFAULT_API_URL, theme: theme === "light" || theme === "dark" ? theme : null };
}

export function saveApiUrl(url: string): void {
  attempt((s) => s.setItem(KEYS.apiUrl, url));
}

export function saveTheme(theme: Theme): void {
  attempt((s) => (theme === null ? s.removeItem(KEYS.theme) : s.setItem(KEYS.theme, theme)));
}

export function canPersist(): boolean {
  const probe = "opspilot.probe";
  return (
    attempt((s) => {
      s.setItem(probe, "1");
      s.removeItem(probe);
      return true;
    }) ?? false
  );
}

export function applyTheme(theme: Theme): void {
  if (theme === null) delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}
