// `npm run check-pages -w web -- <pasta> <caminho>`: confere o pacote antes de publicar (specs/018-web-pages-deploy/contracts/check-pages.md).
// Sai 0 se está pronto, 1 com os problemas, 2 com argumentos inválidos.
import { readdir, readFile, stat } from "node:fs/promises";
import { join, sep } from "node:path";
import { z } from "zod";
import { checkPages } from "./check-pages.ts";

const USAGE = "uso: npm run check-pages -w web -- <pasta> <caminho>   (ex.: dist /opspilot/)";

const Args = z.tuple(
  [z.string().min(1, "a pasta não pode ser vazia"), z.string().regex(/^\/(?:[^/\s]+\/)*$/, "o caminho começa e termina com /")],
  { error: "são dois argumentos: a pasta e o caminho" },
);

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true });
  const files: string[] = [];
  for (const entry of entries) {
    if ((await stat(join(dir, entry))).isFile()) files.push(entry.split(sep).join("/"));
  }
  return files.sort();
}

async function main(argv: readonly string[]): Promise<number> {
  const args = Args.safeParse(argv);
  if (!args.success) {
    console.error(USAGE);
    for (const issue of args.error.issues) console.error(`  ${issue.message}`);
    return 2;
  }
  const [dir, basePath] = args.data;

  let files: string[];
  try {
    files = await listFiles(dir);
  } catch {
    console.error(`pasta ausente: ${dir} (rode antes npm run build -w web)`);
    return 1;
  }
  const indexHtml = files.includes("index.html") ? await readFile(join(dir, "index.html"), "utf8") : undefined;

  const problems = checkPages({ files, indexHtml }, basePath);
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    return 1;
  }
  console.log(`pacote pronto para ${basePath} (${files.length} arquivos)`);
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
