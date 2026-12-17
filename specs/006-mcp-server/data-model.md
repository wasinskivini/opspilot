# Data Model: Servidor MCP do OpsPilot

Feature: [spec.md](./spec.md) · Plano: [plan.md](./plan.md)

Nenhuma tabela, coluna ou entidade de domínio nova. `Alert`, `Incident` e os erros de domínio
continuam como em `src/domain/schemas.ts` e `src/domain/errors.ts` (spec 004). Esta feature
acrescenta estruturas em memória que ligam as duas bordas (agente e MCP) às mesmas regras.

## Definições compartilhadas (`src/agents/ops-tool-defs.ts`)

### Schemas de entrada (movidos ou reutilizados, sem mudança de regra)

| Ferramenta | Schema | Campos |
|---|---|---|
| `list_alerts` | `ListAlertsInput` (movido de `tools.ts`) | `status?`: `firing \| resolved \| all`, padrão `all` |
| `open_incident` | `OpenIncidentInput` (de `src/domain/schemas.ts`, como está) | `title` 1–200; `service` 1–64; `severity`: `critical \| high \| medium \| low` |
| `resolve_incident` | `ResolveIncidentInput` (movido de `tools.ts`) | `id`: `^INC-\d{3,}$`; `summary?` 1–2000 |

Todo campo mantém o `.describe()` atual, que vira `description` no JSON Schema do MCP.

### Schemas de saída (movidos de `tools.ts`)

| Schema | Forma |
|---|---|
| `ListAlertsOutput` | `{ alerts: Alert[] }` |
| `IncidentOutput` | `{ incident: Incident }` |

### `OpResult<T>`

Resultado de uma operação, independente da borda:

```ts
type OpError = { code: string; message: string };           // de DomainError
type OpResult<T> = { ok: true; data: T } | { ok: false; error: OpError };
```

- `runOp(output, run)`: executa `run()`; sucesso → `output.parse(valor)` → `{ ok: true }`;
  `DomainError` → `{ ok: false, error: { code, message } }`; qualquer outro erro é relançado.
- `opText(result)`: `JSON.stringify(ok ? data : { error })`. É o texto que as duas bordas
  devolvem.

### Operações

| Função | Store | Retorno |
|---|---|---|
| `listAlertsOp(store, { status })` | `listAlerts(status === "all" ? undefined : status)` | `OpResult<ListAlertsOutput>` |
| `openIncidentOp(store, input)` | `openIncident(input)` | `OpResult<IncidentOutput>` |
| `resolveIncidentOp(store, { id, summary })` | `resolveIncident(id, summary)` | `OpResult<IncidentOutput>` |

Recebem o `OpsStore` como parâmetro e não têm outro efeito além do store (constituição VI).

### Descrição em partes

```ts
type Audience = "agent" | "mcp";
interface ToolDescription {
  what: string;                                 // o que faz
  use: string;                                  // "Use quando ..."
  notUse: Record<Audience, string>;             // "Não use ..." (cita só ferramentas da audiência)
  note?: string;                                // ex.: mapa sev1..sev4 do open_incident
}
describeTool(name, audience): string            // what + use + notUse[audience] + note
```

Invariantes:
- `describeTool(name, "agent")` é idêntico ao texto atual de `tools.ts`.
- `notUse.mcp` cita apenas `list_alerts`, `open_incident` ou `resolve_incident` (FR-016).
- As duas composições passam nas 6 regras de descrição (spec 004, R11).

## Servidor MCP (`src/mcp/server.ts`)

### `McpServerDeps`

| Campo | Tipo | Origem na composição real | Nos testes |
|---|---|---|---|
| `store` | `OpsStore` | `SqliteOpsStore(OPSPILOT_DB)` | `SqliteOpsStore(":memory:", { now })` |
| `version` | `string` | `package.json`, validado com zod | `"test"` ou a real |
| `log` | `(line: string) => void` | `process.stderr.write(line + "\n")` | coletor em array |

`createMcpServer(deps): McpServer` registra as 3 ferramentas. Não abre base, não lê ambiente e
não conecta transporte.

### Catálogo exposto

| `name` | `inputSchema` | `outputSchema` | `description` |
|---|---|---|---|
| `list_alerts` | `ListAlertsInput` | `ListAlertsOutput` | `describeTool("list_alerts", "mcp")` |
| `open_incident` | `OpenIncidentInput` | `IncidentOutput` | `describeTool("open_incident", "mcp")` |
| `resolve_incident` | `ResolveIncidentInput` | `IncidentOutput` | `describeTool("resolve_incident", "mcp")` |

### Mapeamento `OpResult` → resultado MCP

| Caso | `content[0].text` | `structuredContent` | `isError` |
|---|---|---|---|
| `ok: true` | `opText(result)` | `data` | ausente |
| `ok: false` (domínio) | `opText(result)` = `{"error":{"code","message"}}` | ausente | `true` |
| Entrada inválida (SDK) | `MCP error -32602: Input validation error: ...` | ausente | `true` |
| Ferramenta desconhecida (SDK) | `MCP error -32602: Tool <name> not found` | ausente | `true` |
| Falha inesperada (`guard`) | `erro inesperado em <tool>: <mensagem>` | ausente | `true` |

## Estados do processo

```text
iniciando ──args inválidos──────────────▶ encerrado (exit 2, stdout vazio)
    │      ──OPSPILOT_DB/base inválida──▶ encerrado (exit 2, stdout vazio)
    ▼
base aberta → transporte conectado → "pronto" no stderr
    │
    ▼
atendendo (initialize, tools/list, tools/call ...)
    │  stdin end | SIGINT | SIGTERM
    ▼
encerrando: server.close() + store.close() (uma vez) → encerrado (exit 0)
```
