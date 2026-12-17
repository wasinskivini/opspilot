# Data Model: Núcleo de Raciocínio do OpsPilot

**Feature**: `001-reasoning-core` | **Date**: 2026-11-25

Todas as entidades têm um schema zod em `src/domain/schemas.ts`, que é a fonte única de
validação. As duas implementações do `Store` (memória e MySQL) devolvem objetos que passam
nesses schemas.

## Enumerações

| Nome | Valores |
|---|---|
| `Severity` | `critical`, `high`, `medium`, `low` |
| `AlertStatus` | `firing`, `resolved` |
| `IncidentStatus` | `open`, `resolved` |

## Service

| Campo | Tipo | Regras |
|---|---|---|
| `name` | string | 1–64 chars, `^[a-z0-9-]+$`, único. Identifica o serviço |

## Alert

| Campo | Tipo | Regras |
|---|---|---|
| `id` | string | `ALT-NNN` (ex.: `ALT-001`), único |
| `service` | string | nome de um `Service` existente |
| `title` | string | 1–200 chars |
| `severity` | `Severity` | — |
| `status` | `AlertStatus` | — |
| `firedAt` | string ISO 8601 | — |

Nesta feature nenhuma ferramenta muda alertas: o status vem do seed e é só lido.

## Incident

| Campo | Tipo | Regras |
|---|---|---|
| `id` | string | `INC-NNN`, sequencial por store a partir de `INC-001` |
| `title` | string | 1–200 chars |
| `service` | string | nome de um `Service` existente, senão `ServiceNotFoundError` |
| `severity` | `Severity` | — |
| `status` | `IncidentStatus` | nasce `open` |
| `openedAt` | string ISO 8601 | relógio injetado |
| `resolvedAt` | string ISO 8601 \| null | preenchido ao resolver |

**Transições de estado**:

```text
(criação) ──open_incident──▶ open ──resolve_incident──▶ resolved
                                         │
              resolve de id inexistente ─┴─▶ IncidentNotFoundError
              resolve de incidente já resolved ─▶ IncidentAlreadyResolvedError
```

## Erros de domínio (`src/domain/errors.ts`)

| Classe | `code` | Quando |
|---|---|---|
| `DomainError` (base) | — | — |
| `ServiceNotFoundError` | `SERVICE_NOT_FOUND` | `open_incident` com serviço inexistente; a mensagem lista os serviços existentes, em ordem alfabética |
| `IncidentNotFoundError` | `INCIDENT_NOT_FOUND` | `resolve_incident` com id inexistente |
| `IncidentAlreadyResolvedError` | `INCIDENT_ALREADY_RESOLVED` | `resolve_incident` em incidente `resolved` |

## Base JSON (`src/store/dataset.ts`, `src/store/json.ts`)

O conteúdo completo da base é um `Dataset`: `{ services: Service[], alerts: Alert[], incidents:
Incident[] }`. É o formato de `data/seed.json` (versionado, com `incidents: []`) e de
`data/db.json` (a base de desenvolvimento, criada pelo `npm run seed` e ignorada pelo git). O
próximo `INC-` é o maior número existente + 1. Arquivo ausente ou fora do schema →
`StoreUnavailableError` pedindo `npm run seed`.

## Seed primário (`data/seed.json`, carregado por `src/store/seed-data.ts`)

Serviços: `checkout-api`, `payments`, `auth`, `search`, `notifications`. Nenhum incidente.

| id | service | title | severity | status | firedAt |
|---|---|---|---|---|---|
| ALT-001 | checkout-api | Latência p95 acima de 2s | critical | firing | 2026-11-25T08:00:00.000Z |
| ALT-002 | payments | Taxa de erro 5xx acima de 5% | high | firing | 2026-11-25T08:05:00.000Z |
| ALT-003 | auth | Falhas de login acima do normal | medium | firing | 2026-11-25T08:10:00.000Z |
| ALT-004 | search | Uso de CPU acima de 90% | low | resolved | 2026-11-25T06:00:00.000Z |
| ALT-005 | notifications | Fila de envio acumulada | medium | resolved | 2026-11-25T06:30:00.000Z |
| ALT-006 | checkout-api | Pod reiniciando em loop | high | resolved | 2026-11-25T07:00:00.000Z |

## Contrato `Store` (`src/store/store.ts`)

Todas as operações são assíncronas e as três implementações (JSON, memória, MySQL) seguem o
mesmo comportamento, inclusive com chamadas concorrentes (o ToolNode roda tool calls em
paralelo):

| Operação | Retorno | Erros |
|---|---|---|
| `listServices()` | `Service[]` (ordem por nome) | — |
| `listIncidents()` | `Incident[]` (ordem pelo número do id) | — |
| `listAlerts(status?)` | `Alert[]` (ordem por id) | — |
| `openIncident({ title, service, severity })` | `Incident` | `ServiceNotFoundError` |
| `resolveIncident(id)` | `Incident` | `IncidentNotFoundError`, `IncidentAlreadyResolvedError` |
| `reset()` | `void`: volta ao seed e reinicia a sequência `INC-` | — |

## Tabelas MySQL (`src/store/models.ts`)

| Tabela | Colunas |
|---|---|
| `services` | `id` INT PK auto, `name` VARCHAR(64) UNIQUE NOT NULL |
| `alerts` | `id` VARCHAR(16) PK, `service_id` FK→services, `title`, `severity` ENUM, `status` ENUM, `fired_at` DATETIME |
| `incidents` | `id` INT PK auto, `title`, `service_id` FK→services, `severity` ENUM, `status` ENUM, `opened_at` DATETIME, `resolved_at` DATETIME NULL |

O `id` numérico de `incidents` é exposto como `INC-NNN` por uma função pura de
`src/domain/incidents.ts`. O `reset()` recria as tabelas, o que zera o auto-increment.

## Execução e trace (`src/agents/strategy.ts`, `src/agents/trace.ts`)

| Entidade | Campos |
|---|---|
| `TraceEvent` | união discriminada por `type`: `thought { text }`, `action { tool, args }`, `observation { tool, result \| error }`, `plan { steps: string[] }`, `critique { text, decision?: seguir \| ajustar \| encerrar, remainingSteps: string[] }`, `answer { text }` |
| `Metrics` | `llmCalls` (int ≥ 0), `latencyMs` (número ≥ 0) |
| `RunResult` | `answer` (string), `trace` (`TraceEvent[]`), `metrics` (`Metrics`), `stoppedBy` (`answer` \| `iteration-limit` \| `error`), `error?` (string) |
| `RunOptions` | `maxIterations` (int ≥ 1, padrão 10) |

Detalhes do contrato em [contracts/reasoning-strategy.md](./contracts/reasoning-strategy.md).
