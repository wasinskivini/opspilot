# Data Model: Persistência real de operações (SQLite)

**Feature**: `004-sqlite-ops-store` | **Date**: 2026-12-02

Os schemas zod de `src/domain/schemas.ts` continuam a fonte única de validação. Esta feature
acrescenta `tier`, `summary` e `Runbook`, e define como cada entidade fica na base SQLite.

## Entidades de domínio (`src/domain/schemas.ts`)

### Service

| Campo | Tipo | Regras |
|---|---|---|
| `name` | `ServiceName` | 1–64, `^[a-z0-9-]+$`; identificador |
| `tier` | `ServiceTier` | **novo**. `z.enum(["critical", "high", "standard"])` |

### Alert (sem mudança)

| Campo | Tipo | Regras |
|---|---|---|
| `id` | `AlertId` | `^ALT-\d{3,}$` |
| `service` | `ServiceName` | serviço existente |
| `title` | `Title` | 1–200 |
| `severity` | `Severity` | `critical \| high \| medium \| low` |
| `status` | `AlertStatus` | `firing \| resolved` |
| `firedAt` | ISO 8601 | `z.iso.datetime()` |

### Incident

| Campo | Tipo | Regras |
|---|---|---|
| `id` | `IncidentId` | `^INC-\d{3,}$`; sequencial, `INC-001` em diante |
| `title` | `Title` | 1–200 |
| `service` | `ServiceName` | serviço existente |
| `severity` | `Severity` | `critical \| high \| medium \| low` |
| `status` | `IncidentStatus` | `open \| resolved` |
| `openedAt` | ISO 8601 | relógio injetado |
| `resolvedAt` | ISO 8601 \| `null` | `null` enquanto `open` |
| `summary` | `Summary` \| `null` | **novo**. `z.string().min(1).max(2000)`; `null` enquanto `open` e quando a resolução não traz resumo |

**Transições**: `open → resolved` (única). `resolveIncident(id, summary?)` grava `resolvedAt`
com o relógio e `summary ?? null`. Resolver um incidente `resolved` →
`IncidentAlreadyResolvedError`, sem tocar `resolvedAt` nem `summary`.

### Runbook (novo)

| Campo | Tipo | Regras |
|---|---|---|
| `service` | `ServiceName` | serviço existente; no máximo um runbook por serviço |
| `content` | string | 1–10.000; texto operacional em pt-BR |

### OpenIncidentInput (sem mudança)

`{ title, service, severity }`. `service` aceita qualquer string de 1–64: serviço desconhecido é
erro de domínio, não de validação.

## Dataset (`src/store/dataset.ts`)

Conteúdo completo da base. É o estado do store em memória, o formato do seed e o formato de
`snapshot()`/`restore()` do SQLite.

| Campo | Tipo |
|---|---|
| `services` | `Service[]` |
| `alerts` | `Alert[]` |
| `incidents` | `Incident[]` |
| `runbooks` | `Runbook[]` (**novo**) |

Funções puras (com as novas): `selectServices`, `selectAlerts(data, status?)`,
`selectIncidents(data, filter = "all")` (**filtro novo**, `IncidentFilter`), `selectRunbook(data, service)` (**nova**),
`withOpenedIncident`, `withResolvedIncident(data, id, now, summary?)` (**summary novo**).

## Seed: cenário Mercadinho (`src/store/seed-data.ts`)

Literal TypeScript validado com zod na carga: exatamente 5 serviços, 6 alertas, 0 incidentes e
3 runbooks. Alertas idênticos aos de hoje (ALT-001 a ALT-006, mesmos campos).

| Serviço | Tier | Runbook | Alertas |
|---|---|---|---|
| `checkout-api` | `critical` | sim | ALT-001 (critical, firing), ALT-006 (high, resolved) |
| `payments` | `critical` | sim | ALT-002 (high, firing) |
| `auth` | `high` | sim | ALT-003 (medium, firing) |
| `search` | `standard` | não | ALT-004 (low, resolved) |
| `notifications` | `standard` | não | ALT-005 (medium, resolved) |

Cada runbook traz, em texto: sintomas típicos, primeiras verificações, mitigação e quando
escalar. Ex.: `checkout-api` cobre latência p95 e pods em loop de reinício (os alertas do
serviço).

## Esquema SQLite

Criado por `SqliteOpsStore` no construtor, por `exec` de uma constante sem valores (research R14).
Todas as tabelas `STRICT`. Os valores dos `CHECK` são literais e precisam bater com os enums zod
(teste em `sqlite-ops-store.test.ts`).

```sql
CREATE TABLE IF NOT EXISTS services (
  name TEXT PRIMARY KEY,
  tier TEXT NOT NULL CHECK (tier IN ('critical', 'high', 'standard'))
) STRICT;

CREATE TABLE IF NOT EXISTS alerts (
  id       TEXT PRIMARY KEY,
  service  TEXT NOT NULL REFERENCES services(name),
  title    TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
  status   TEXT NOT NULL CHECK (status IN ('firing', 'resolved')),
  fired_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS incidents (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  service     TEXT NOT NULL REFERENCES services(name),
  severity    TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
  status      TEXT NOT NULL CHECK (status IN ('open', 'resolved')),
  opened_at   TEXT NOT NULL,
  resolved_at TEXT,
  summary     TEXT,
  CHECK (
    (status = 'open' AND resolved_at IS NULL AND summary IS NULL)
    OR (status = 'resolved' AND resolved_at IS NOT NULL)
  )
) STRICT;

CREATE TABLE IF NOT EXISTS runbooks (
  service TEXT PRIMARY KEY REFERENCES services(name),
  content TEXT NOT NULL
) STRICT;
```

**Colunas esperadas** (conferidas na abertura, research R5): `services(name, tier)`,
`alerts(id, service, title, severity, status, fired_at)`,
`incidents(id, title, service, severity, status, opened_at, resolved_at, summary)`,
`runbooks(service, content)`.

### Linha ↔ domínio

Funções puras em `sqlite-ops-store.ts`; a saída passa pelo schema zod da entidade.

| Coluna | Campo |
|---|---|
| `fired_at` | `firedAt` |
| `opened_at` | `openedAt` |
| `resolved_at` | `resolvedAt` (`NULL` ↔ `null`) |
| `summary` | `summary` (`NULL` ↔ `null`) |
| demais | mesmo nome |

### Ordenação e sequência

- Serviços por `name`; alertas por `id`; incidentes pelo número do id
  (`ORDER BY CAST(SUBSTR(id, 5) AS INTEGER)`), igual ao store em memória.
- Próximo id: `SELECT COALESCE(MAX(CAST(SUBSTR(id, 5) AS INTEGER)), 0) + 1 FROM incidents`,
  dentro de `BEGIN IMMEDIATE` (research R6), formatado por `formatIncidentId`.

## Erros de domínio (`src/domain/errors.ts`)

| Classe | Código | Quando | Mensagem |
|---|---|---|---|
| `ServiceNotFoundError` | `SERVICE_NOT_FOUND` | `openIncident` ou `getRunbook` com serviço inexistente | `Serviço 'x' não existe. Serviços existentes: …` (sem mudança) |
| `IncidentNotFoundError` | `INCIDENT_NOT_FOUND` | sem mudança | sem mudança |
| `IncidentAlreadyResolvedError` | `INCIDENT_ALREADY_RESOLVED` | sem mudança | sem mudança |
| `RunbookNotFoundError` | `RUNBOOK_NOT_FOUND` | **novo**. Serviço existe, sem runbook | `Serviço 'search' não tem runbook. Serviços com runbook: auth, checkout-api, payments` |

`StoreUnavailableError` (não é de domínio; `src/store/store.ts`) ganha as mensagens de abertura do
SQLite (research R9).

## Configuração (`src/config/env.ts`)

| Variável | Regras | Padrão |
|---|---|---|
| `OPSPILOT_DB` | string aparada; vazia conta como ausente; `:memory:` = base só em memória | `./data/opspilot.db` |

Saem `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` e `loadDbEnv`/`DbConfig`.
