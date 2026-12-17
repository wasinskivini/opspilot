// Origens permitidas (017, contracts/cors.md). Duas partes: os cabeçalhos, que deixam o navegador ler, e a recusa, que impede a
// execução. Só os cabeçalhos não bastam: com um domínio apontado para esta máquina, o navegador não os consulta (research R4).
import type { RequestHandler } from "express";

/** Pedido de um navegador numa origem fora da lista. A mensagem não a repete: o texto vai para quem a controla. */
export class OriginNotAllowedError extends Error {
  constructor() {
    super("Origem não permitida.");
    this.name = "OriginNotAllowedError";
  }
}

/** Antes de tudo. Responde à verificação prévia, que assim não conta como pedido no log nem no registro. */
export function corsHeaders(origins: readonly string[]): RequestHandler {
  return (req, res, next) => {
    res.vary("Origin");
    const origin = req.get("origin");
    const allowed = origin !== undefined && origins.includes(origin);
    if (allowed) {
      res.set({
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Expose-Headers": "X-Request-Id",
        // Se uma conexão reaproveitada cai, o Chrome reenvia o POST sozinho, e o agente poderia abrir dois incidentes (research R10).
        Connection: "close",
      });
    }
    if (req.method !== "OPTIONS" || req.get("access-control-request-method") === undefined) return next();
    if (allowed) {
      res.set({
        "Access-Control-Allow-Methods": "GET, POST",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "600",
      });
    }
    res.status(204).end();
  };
}

/** Antes de ler o corpo. Sem `Origin`, não é um navegador em outra página: passa. */
export function refuseOtherOrigins(origins: readonly string[]): RequestHandler {
  return (req, _res, next) => {
    const origin = req.get("origin");
    if (origin !== undefined && !origins.includes(origin)) throw new OriginNotAllowedError();
    next();
  };
}
