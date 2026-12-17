// A resposta do copiloto, formatada (specs/019-formatted-answer/contracts/answer.md). Único lugar da tela que interpreta
// Markdown: o texto vem do modelo e é tratado como não confiável. Sem `rehype-raw` e sem `skipHtml`, o HTML aparece como texto.
import Markdown, { type Components, type ExtraProps } from "react-markdown";
import type { ReactNode } from "react";
import remarkGfm from "remark-gfm";

type HastNode = NonNullable<ExtraProps["node"]>;
type HastChild = HastNode["children"][number];

function textOf(node: HastNode | HastChild): string {
  if (node.type === "text") return node.value;
  return "children" in node ? node.children.map(textOf).join("") : "";
}

/** O nome do grupo rolável: os cabeçalhos, para duas tabelas na mesma resposta não terem o mesmo nome. */
function tableLabel(node: HastNode | undefined): string {
  const head = node?.children.find((child) => child.type === "element" && child.tagName === "thead");
  const names = head ? [...collectCells(head)] : [];
  return names.length > 0 ? `Tabela: ${names.join(", ")}` : "Tabela";
}

function* collectCells(node: HastChild): Generator<string> {
  if (node.type !== "element") return;
  if (node.tagName === "th") yield textOf(node).trim();
  else for (const child of node.children) yield* collectCells(child);
}

/**
 * O destino de um link vindo do modelo: só `http://` e `https://` (research R3). O resto (`javascript:`, `data:`, `mailto:`,
 * relativo, âncora) fica sem destino, e o link vira texto.
 */
export function safeHref(url: string): string | undefined {
  return /^https?:\/\//i.test(url) ? url : undefined;
}

/** A partir daqui, a célula é texto corrido (título, resumo) e pode quebrar entre palavras. */
const LONG_CELL = 32;

/** Todo título vira `h2`: a página tem o `h1`, e níveis copiados do modelo criariam saltos (research R5). */
function Heading({ children }: { children?: ReactNode }) {
  return <h2 className="answer-heading">{children}</h2>;
}

const COMPONENTS: Components = {
  h1: Heading,
  h2: Heading,
  h3: Heading,
  h4: Heading,
  h5: Heading,
  h6: Heading,
  table: ({ node, children }) => (
    <div className="answer-scroll" role="group" aria-label={tableLabel(node)} tabIndex={0}>
      <table>{children}</table>
    </div>
  ),
  // Valores curtos (id, data, severidade) ficam numa linha; só texto longo quebra, e a tabela rola na caixa em vez de espremer.
  td: ({ node, children, style }) => (
    <td style={style} className={node && textOf(node).length > LONG_CELL ? "answer-cell-long" : undefined}>
      {children}
    </td>
  ),
  pre: ({ children }) => <pre tabIndex={0}>{children}</pre>,
  // Sem destino, o link da biblioteca seria `<a href="">`, que recarrega a tela; com destino, abre fora dela.
  a: ({ href, children }) =>
    href === undefined ? (
      <span>{children}</span>
    ) : (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
        <span className="visually-hidden"> (abre em outra aba)</span>
      </a>
    ),
  // Nenhuma imagem: o `<img>` e o preload do React buscariam um endereço escolhido pelo modelo (research R4).
  img: ({ alt }) => <span>{alt}</span>,
  // Lista de tarefas: a caixa da biblioteca não tem nome, e o axe a recusa. Só leitura, como a biblioteca a gera.
  input: ({ checked }) => <input type="checkbox" checked={checked === true} readOnly disabled aria-label={checked ? "feito" : "a fazer"} />,
};

export function Answer({ text }: { text: string }) {
  return (
    <div className="answer">
      <Markdown remarkPlugins={[remarkGfm]} components={COMPONENTS} urlTransform={safeHref}>
        {text}
      </Markdown>
    </div>
  );
}
