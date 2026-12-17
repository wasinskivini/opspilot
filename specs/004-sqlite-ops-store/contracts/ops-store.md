# Contract: `OpsStore`

Interface em `src/store/ops-store.ts` (antes `Store`, em `store.ts`), junto com `IncidentFilter = "open" | "resolved" | "all"` e `StoreUnavailableError`. Duas implementações com o mesmo comportamento
observável, verificado pela mesma suíte (`src/store/testing/store-contract.ts`):

- `createMemoryStore({ now })` (`src/store/memory.ts`): testes e bench;
- `SqliteOpsStore` (`src/store/sqlite-ops-store.ts`): servidor e arena (padrão).

Tipos em [data-model.md](../data-model.md).

## Métodos

| Método | Retorno | Erros | Regras |
|---|---|---|---|
| `listServices()` | `Service[]` | — | por `name`; cada item com `tier` |
| `listAlerts(status?)` | `Alert[]` | — | por `id`; sem `status`, todos |
| `listIncidents(filter = "all")` | `Incident[]` | — | **filtro novo** (`IncidentFilter`). Pelo número do id |
| `openIncident(input)` | `Incident` | `ServiceNotFoundError` | próximo `INC-NNN`; `status: "open"`, `resolvedAt` e `summary` nulos; `openedAt` do relógio |
| `resolveIncident(id, summary?)` | `Incident` | `IncidentNotFoundError`, `IncidentAlreadyResolvedError` | **`summary` novo**. `status: "resolved"`, `resolvedAt` do relógio, `summary ?? null` |
| `getRunbook(service)` | `Runbook` | `ServiceNotFoundError`, `RunbookNotFoundError` | **novo**. Nome exato, sem busca aproximada |
| `reset()` | `void` | — | aplica o seed: apaga incidentes, restaura serviços, alertas e runbooks, sequência volta a `INC-001`. Idempotente |

Garantias comuns:
- Devolve cópias: mudar o retorno não altera o store.
- Chamadas paralelas no mesmo processo não perdem escrita nem repetem id.
- Mensagens de erro iguais nas duas implementações (o agente se corrige pela mensagem).

## `SqliteOpsStore` (além do contrato)

```ts
class SqliteOpsStore implements OpsStore {
  // padrão: OPSPILOT_DB validada por loadStoreEnv (./data/opspilot.db); ":memory:" nos testes
  constructor(path?: string, options?: { now?: () => Date }); // @throws StoreUnavailableError
  readonly _db: DatabaseSync;       // conexão; os testes gravam direto por ela
  readonly path: string;
  snapshot(): Dataset;              // conteúdo completo, para a arena
  restore(data: Dataset): void;     // substitui o conteúdo numa transação
  close(): void;
}
```

**Construtor** (nesta ordem; research R14):
1. `path !== ":memory:"`: cria a pasta pai (`mkdir -p`);
2. abre o `DatabaseSync` com `timeout: 5000`;
3. cria as 4 tabelas se não existirem (DDL constante via `exec`, em
   [data-model.md](../data-model.md#esquema-sqlite));
4. confere as colunas de cada tabela; diferença → estrutura incompatível;
5. se `services` estiver vazia, aplica o seed. Base com dados não é alterada.

Qualquer falha → `StoreUnavailableError` com o caminho relativo à pasta atual (mensagens em
[research.md R9](../research.md#r9-erros-de-abertura--storeunavailableerror)); a conexão aberta é
fechada antes de lançar.

**Regras de SQL**: toda instrução com valor via `_db.prepare(<literal>)`, valores só como
parâmetros. `exec` só para SQL constante sem valores (DDL, `BEGIN IMMEDIATE`, `COMMIT`,
`ROLLBACK`). Nenhum `${…}` nem concatenação em texto SQL. Escritas com mais de uma instrução entre
`BEGIN IMMEDIATE` e `COMMIT` (`ROLLBACK` em erro).

## Suíte de contrato: casos novos

Além dos casos de hoje (seed, ordenação, filtros de alertas, abrir, resolver, erros, reset,
concorrência, cópias):

- `listServices` traz o `tier` do seed para os 5 serviços;
- `listIncidents("open")`, `("resolved")`, `("all")` e sem argumento (= `all`), com incidentes nos dois estados;
- `resolveIncident(id, "Rollback do deploy")` grava o `summary`; sem `summary`, fica `null`;
- resolver de novo não altera `resolvedAt` nem `summary`;
- `getRunbook` para `checkout-api`, `payments` e `auth` devolve o texto do seed;
- `getRunbook("search")` → `RunbookNotFoundError` com a mensagem exata;
- `getRunbook("checkout")` → `ServiceNotFoundError` com a lista de serviços;
- `reset()` duas vezes seguidas, com incidentes entre elas, deixa 5/6/0/3.
