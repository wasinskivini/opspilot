// Caminho de base para mensagens: relativo à pasta atual quando a base está dentro dela; senão,
// o caminho como veio (um "../../.." longo não ajuda ninguém).
import { isAbsolute, relative } from "node:path";

export function displayPath(path: string): string {
  if (path === ":memory:") return path;
  const rel = relative(process.cwd(), path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel) ? rel : path;
}
