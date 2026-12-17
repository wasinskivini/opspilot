// Confere o pacote gerado antes de ir ao Pages (specs/018-web-pages-deploy/contracts/check-pages.md).
// Pura: quem lê o disco é run-check-pages.ts.

export interface PagesBuild {
  /** Caminhos relativos à pasta do pacote, com `/` (ex.: `assets/index-abc.js`). */
  readonly files: readonly string[];
  /** Conteúdo do `index.html` da raiz, ou `undefined` se ele não existe. */
  readonly indexHtml: string | undefined;
}

const REFERENCE = /\b(?:src|href)\s*=\s*(["'])(.*?)\1/gi;

/** Referências do HTML que apontam para o próprio site: começam com uma barra só. */
function localReferences(html: string): string[] {
  return [...html.matchAll(REFERENCE)]
    .map((match) => match[2]!)
    .filter((ref) => ref.startsWith("/") && !ref.startsWith("//"))
    .map((ref) => ref.replace(/[?#].*$/, ""));
}

/** O caminho para o qual a referência foi gerada: o primeiro segmento, ou a raiz. */
function prefixOf(ref: string): string {
  const segment = ref.split("/")[1];
  return segment && ref.indexOf("/", 1) > 0 ? `/${segment}/` : "/";
}

/** Os problemas do pacote para ser servido em `basePath` (com barra no início e no fim); vazio = pronto. */
export function checkPages(build: PagesBuild, basePath: string): string[] {
  const problems: string[] = [];
  const maps = build.files.filter((file) => file.endsWith(".map")).map((file) => `mapa de fontes no pacote: ${file}`);

  if (build.indexHtml === undefined) return ["index.html ausente", ...maps];

  const refs = localReferences(build.indexHtml);
  if (refs.length === 0) return ["nenhum recurso referenciado: o index.html não é o da tela", ...maps];

  const foreign = refs.find((ref) => !ref.startsWith(basePath));
  if (foreign !== undefined) {
    problems.push(`a tela foi gerada para ${prefixOf(foreign)}, mas será servida em ${basePath}`);
  }

  const present = new Set(build.files);
  for (const ref of new Set(refs.filter((r) => r.startsWith(basePath)))) {
    const file = ref.slice(basePath.length) || "index.html";
    if (!present.has(file)) problems.push(`${file} referenciado e ausente`);
  }

  return [...problems, ...maps];
}
