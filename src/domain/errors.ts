// Erros de domínio tipados (constituição IV). Viram observação para o agente e são traduzidos
// só na borda (CLI/HTTP).

export abstract class DomainError extends Error {
  abstract readonly code: string;

  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class ServiceNotFoundError extends DomainError {
  readonly code = "SERVICE_NOT_FOUND";

  /** `existing`: serviços que existem, listados na mensagem para o agente se corrigir. */
  constructor(service: string, existing: readonly string[] = []) {
    const hint = existing.length > 0 ? `. Serviços existentes: ${[...existing].sort().join(", ")}` : "";
    super(`Serviço '${service}' não existe${hint}`);
  }
}

export class IncidentNotFoundError extends DomainError {
  readonly code = "INCIDENT_NOT_FOUND";

  constructor(id: string) {
    super(`Incidente '${id}' não existe`);
  }
}

export class IncidentAlreadyResolvedError extends DomainError {
  readonly code = "INCIDENT_ALREADY_RESOLVED";

  constructor(id: string) {
    super(`Incidente '${id}' já está resolvido`);
  }
}

/** O serviço existe, mas não tem runbook (feature 004). Lista os que têm, para o agente se corrigir. */
export class RunbookNotFoundError extends DomainError {
  readonly code = "RUNBOOK_NOT_FOUND";

  constructor(service: string, withRunbook: readonly string[] = []) {
    const hint = withRunbook.length > 0 ? `. Serviços com runbook: ${[...withRunbook].sort().join(", ")}` : "";
    super(`Serviço '${service}' não tem runbook${hint}`);
  }
}

/** Nome fora do catálogo de estratégias (feature 003). Os nomes são exatos. */
export class UnknownStrategyError extends DomainError {
  readonly code = "UNKNOWN_STRATEGY";

  constructor(
    readonly strategy: string,
    readonly validStrategies: readonly string[],
  ) {
    // A reflexão é uma opção, não um nome: quem vem da arena tende a mandar `reflect:react`.
    const hint = strategy.startsWith("reflect:") ? ' Para reflexão, use "reflect": true.' : "";
    super(`Estratégia '${strategy}' desconhecida.${hint} Válidas: ${validStrategies.join(", ")}`);
  }
}

/** Nenhuma mensagem gravada com este id (feature 007). Só o servidor cria ids de conversa. */
export class ConversationNotFoundError extends DomainError {
  readonly code = "CONVERSATION_NOT_FOUND";

  constructor(readonly conversationId: string) {
    super(`Conversa '${conversationId}' não existe. Envie sem conversationId para começar outra.`);
  }
}

/**
 * Nenhum fato desta pessoa com este id (feature 008). Igual para id inexistente, malformado ou de outra
 * pessoa: a resposta não revela que o fato de outra pessoa existe.
 */
export class MemoryNotFoundError extends DomainError {
  readonly code = "MEMORY_NOT_FOUND";

  constructor(id: string) {
    super(`Fato '${id}' não encontrado entre os fatos guardados desta pessoa`);
  }
}

/** O cálculo de proximidade falhou (feature 008). `cause` guarda o motivo; a mensagem não cita textos. */
export class MemoryUnavailableError extends DomainError {
  readonly code = "MEMORY_UNAVAILABLE";

  constructor(cause: unknown) {
    super("A memória está fora do ar: nada foi guardado nem consultado. Tente de novo mais tarde.");
    this.cause = cause;
  }
}

/** Nenhum pedido registrado com este id (feature 015). Não repete o id: ele vem da URL, e malformado dá o mesmo 404. */
export class RequestNotFoundError extends DomainError {
  readonly code = "REQUEST_NOT_FOUND";

  constructor() {
    super("Pedido não encontrado.");
  }
}

/** A execução passou do prazo e foi interrompida (feature 003). */
export class ExecutionTimeoutError extends DomainError {
  readonly code = "TIMEOUT";

  constructor(readonly timeoutMs: number) {
    super(`A execução passou de ${formatSeconds(timeoutMs)} s e foi interrompida.`);
  }
}

/**
 * A etapa da resposta ficou sem modelo: o principal e a reserva falharam (feature 014). `toolsExecuted` diz o que já foi
 * feito no pedido, só pelos nomes: os argumentos e os resultados podem repetir a conversa.
 */
export class ModelUnavailableError extends DomainError {
  readonly code = "MODEL_UNAVAILABLE";

  constructor(
    readonly models: readonly string[],
    readonly toolsExecuted: readonly string[],
  ) {
    super(`Nenhum modelo respondeu (${models.join(", ")}). Tente de novo em instantes.`);
  }
}

/** 180000 → "180"; 50 → "0.05". */
const formatSeconds = (ms: number): string => String(ms / 1000);
