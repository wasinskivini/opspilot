// Fonte única de validação das entidades (data-model.md). Os stores (memória e SQLite) devolvem
// objetos que passam nestes schemas.
import { z } from "zod";

export const Severity = z.enum(["critical", "high", "medium", "low"]);
export type Severity = z.infer<typeof Severity>;

export const AlertStatus = z.enum(["firing", "resolved"]);
export type AlertStatus = z.infer<typeof AlertStatus>;

export const IncidentStatus = z.enum(["open", "resolved"]);
export type IncidentStatus = z.infer<typeof IncidentStatus>;

/** Criticidade do serviço para o negócio (feature 004). */
export const ServiceTier = z.enum(["critical", "high", "standard"]);
export type ServiceTier = z.infer<typeof ServiceTier>;

const IsoDateTime = z.iso.datetime();
const Title = z.string().min(1).max(200);

/** Resumo da resolução de um incidente (feature 004): causa e o que foi feito. */
export const Summary = z.string().min(1).max(2000);

export const ServiceName = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9-]+$/);

export const Service = z.object({ name: ServiceName, tier: ServiceTier });
export type Service = z.infer<typeof Service>;

export const AlertId = z.string().regex(/^ALT-\d{3,}$/);
export const IncidentId = z.string().regex(/^INC-\d{3,}$/);

export const Alert = z.object({
  id: AlertId,
  service: ServiceName,
  title: Title,
  severity: Severity,
  status: AlertStatus,
  firedAt: IsoDateTime,
});
export type Alert = z.infer<typeof Alert>;

export const Incident = z.object({
  id: IncidentId,
  title: Title,
  service: ServiceName,
  severity: Severity,
  status: IncidentStatus,
  openedAt: IsoDateTime,
  resolvedAt: IsoDateTime.nullable(),
  summary: Summary.nullable(),
});
export type Incident = z.infer<typeof Incident>;

/** Procedimento operacional de um serviço (feature 004). No máximo um por serviço. */
export const Runbook = z.object({
  service: ServiceName,
  content: z.string().min(1).max(10_000),
});
export type Runbook = z.infer<typeof Runbook>;

/**
 * Entrada para abrir incidente. `service` aceita qualquer nome: um serviço desconhecido é erro de
 * domínio (`ServiceNotFoundError`), não erro de validação.
 */
export const OpenIncidentInput = z.object({
  title: Title.describe("Título curto do incidente (1 a 200 caracteres), ex.: Checkout lento"),
  service: z
    .string()
    .min(1)
    .max(64)
    .describe("Nome exato do serviço afetado, ex.: checkout-api (confirme com list_services se tiver dúvida)"),
  severity: Severity.describe("Severidade: critical | high | medium | low (sev1 = critical, sev2 = high, sev3 = medium, sev4 = low)"),
});
export type OpenIncidentInput = z.infer<typeof OpenIncidentInput>;

/** Autoria de uma mensagem (feature 007). Igual ao CHECK da tabela `messages`. */
export const MessageRole = z.enum(["user", "assistant"]);
export type MessageRole = z.infer<typeof MessageRole>;

/** Mensagem a gravar numa conversa. `content` pode ser vazio: uma execução pode terminar com resposta "". */
export const NewMessage = z.object({ role: MessageRole, content: z.string() });
export type NewMessage = z.infer<typeof NewMessage>;

/** Mensagem gravada numa conversa. A ordem é a da gravação, não a de `createdAt`. */
export const ConversationMessage = NewMessage.extend({ createdAt: z.iso.datetime() });
export type ConversationMessage = z.infer<typeof ConversationMessage>;

/** Mensagem lida da base, com a sua posição: ids maiores são mais novos (feature 011). */
export const StoredMessage = ConversationMessage.extend({ id: z.int().min(1) });
export type StoredMessage = z.infer<typeof StoredMessage>;

/** O que ficou do começo de uma conversa (feature 011). No máximo um por conversa. */
export const ConversationSummary = z.object({
  summary: z.string().min(1),
  /** `id` da última mensagem coberta. */
  coveredUntil: z.int().min(1),
  updatedAt: z.iso.datetime(),
});
export type ConversationSummary = z.infer<typeof ConversationSummary>;

/**
 * Quem está falando (feature 008). Declarado pelo cliente, sem autenticação; comparado como veio, sem
 * trocar maiúsculas. As mensagens chegam ao cliente no 400 do /chat.
 */
export const UserId = z
  .string({ error: "deve ser texto" })
  .trim()
  .min(1, { error: "não pode ser vazio" })
  .max(128, { error: "até 128 caracteres" });
export type UserId = z.infer<typeof UserId>;

export const MemoryId = z.string().regex(/^MEM-\d{3,}$/);

/** Texto de um fato sobre a pessoa. */
export const Fact = z.string().trim().min(1).max(500);

/** Fato guardado sobre uma pessoa. `createdAt` é a data do texto em vigor: muda na substituição. */
export const Memory = z.object({ id: MemoryId, fact: Fact, createdAt: IsoDateTime });
export type Memory = z.infer<typeof Memory>;

/** Fato trazido pelo recall, com a similaridade com a mensagem (produto escalar de vetores normalizados). */
export const RecalledMemory = Memory.extend({ score: z.number() });
export type RecalledMemory = z.infer<typeof RecalledMemory>;
