// A URL da API: validação e avisos, sem DOM (017, data-model.md "Settings").

/** O endereço padrão da API (`PORT` e `HOST` do servidor). */
export const DEFAULT_API_URL = "http://127.0.0.1:3000";

export type ParsedUrl = { ok: true; url: string } | { ok: false; problem: string };

export function parseApiUrl(raw: string): ParsedUrl {
  const text = raw.trim();
  const no = (problem: string): ParsedUrl => ({ ok: false, problem });
  if (text === "") return no("Informe a URL da API.");
  if (!/^https?:\/\//i.test(text)) return no("Comece com http:// ou https://.");
  if (!URL.canParse(text)) return no("Este endereço não é válido. Exemplo: http://127.0.0.1:3000");
  const { origin, pathname, username, password, search, hash } = new URL(text);
  if (username !== "" || password !== "") return no("Retire o usuário e a senha da URL.");
  if (search !== "" || hash !== "") return no("Retire os parâmetros da URL (o que vem depois de ? ou #).");
  return { ok: true, url: `${origin}${pathname}`.replace(/\/+$/, "") };
}

const isLoopback = (host: string) =>
  host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127(\.\d{1,3}){3}$/.test(host);

/** O que o navegador pode fazer com uma página em HTTPS que chama uma API em HTTP. Não impede salvar. */
export function apiUrlWarning(pageProtocol: string, url: string): string | null {
  const { protocol, hostname } = new URL(url);
  if (pageProtocol !== "https:" || protocol !== "http:") return null;
  return isLoopback(hostname)
    ? "O navegador pode pedir permissão para acessar a rede local. Alguns, como o Safari, podem bloquear."
    : "Esta página está em HTTPS, e o navegador vai bloquear um endereço HTTP. Use HTTPS na API.";
}
