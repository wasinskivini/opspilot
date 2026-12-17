// Como uma falha aparece no log de quem roda em volta da execução: o aprendizado (009) e o resumo (011).
import { DomainError } from "../domain/errors.ts";

/**
 * Tipo da falha, sem a mensagem do erro: a do LangChain traz o texto devolvido pelo modelo, e a do provedor
 * pode repetir o pedido (009, research R3).
 */
export function failureType(error: unknown): string {
  if (error instanceof DomainError) return error.code;
  if (!(error instanceof Error)) return typeof error;
  const { status } = error as { status?: unknown };
  return typeof status === "number" ? `${error.name} ${status}` : error.name;
}
