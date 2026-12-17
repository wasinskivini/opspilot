// Corte de texto num teto de tokens estimados (specs/012-context-budget/contracts/context-builder.md). Funções puras.

/** Como em `estimateTokens`. */
const CHARS_PER_TOKEN = 4;

/** O começo do texto, terminado em `…`, ocupando o teto inteiro. Não deixa metade de um emoji. */
export function clipStart(text: string, maxTokens: number): string {
  const max = maxTokens * CHARS_PER_TOKEN;
  if (text.length <= max) return text;
  if (max === 0) return "";
  return `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

/** Corta no fim da última frase, ou do último tópico, que couber no teto. Sem nenhum, na última palavra. */
export function clipText(text: string, maxTokens: number): string {
  const max = maxTokens * CHARS_PER_TOKEN;
  if (text.length <= max) return text;
  if (max === 0) return "";
  const end = [...text.slice(0, max + 1).matchAll(/[.!?](?=\s)|\S(?=\s*\n)/g)].at(-1);
  if (end) return text.slice(0, end.index + end[0].length);
  const lastSpace = text.slice(0, max - 1).lastIndexOf(" ");
  return lastSpace > 0 ? `${text.slice(0, lastSpace)}…` : clipStart(text, maxTokens);
}
