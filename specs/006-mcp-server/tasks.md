---

description: "Task list: Servidor MCP do OpsPilot (opspilot, stdio)"
---

# Tasks: Servidor MCP do OpsPilot

**Input**: Design documents from `specs/006-mcp-server/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/mcp-server.md](./contracts/mcp-server.md),
[quickstart.md](./quickstart.md)

**Tests**: pedidos explicitamente (pedido original: "sobe o server e valida o list de tools";
spec FR-008, FR-018, FR-019; constituição, princípio V). Em cada história, os testes vêm antes da
implementação e devem falhar primeiro.

**Organization**: tarefas agrupadas por user story; cada história é testável sozinha depois da
fase Foundational.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivo diferente, sem dependência de tarefa incompleta)
- **[Story]**: história da spec (US1, US2, US3, US4)
- Projeto único: tudo em `src/` na raiz do repositório

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: linha de base e dependência nova

- [X] T001 Rodar `npm run typecheck` e `npm test` na raiz e confirmar que estão verdes antes de qualquer mudança (linha de base para os gates de plan.md); nenhum arquivo alterado
- [X] T002 Instalar `@modelcontextprotocol/sdk@^1.32.2` como dependência de produção (`npm install @modelcontextprotocol/sdk@^1.32.2`), atualizando `package.json` e `package-lock.json`; rodar `npm run typecheck` e confirmar que segue verde (research R1)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: a fonte única de verdade (research R2) da qual o agente e o servidor MCP passam a
ser montados. Todas as histórias dependem dela.

**⚠️ CRITICAL**: nenhuma história começa antes desta fase

- [X] T003 Escrever `src/agents/ops-tool-defs.test.ts` (deve falhar: o módulo ainda não existe), sobre `SqliteOpsStore(":memory:", { now })` novo a cada teste, cobrindo:
  - `runOp` → `{ ok: true, data }` validado pelo schema de saída;
  - `DomainError` → `{ ok: false, error: { code, message } }`;
  - erro que não é de domínio → relançado;
  - `opText` para os dois casos (`data-model.md` `OpResult`);
  - `listAlertsOp` com `status` `all`/`firing`/`resolved` (`data-model.md` `ListAlertsInput.status`): 6, 3 e 3 alertas do seed;
  - `openIncidentOp` com `checkout-api` → `INC-001` aberto, e com `pagamentos` → `SERVICE_NOT_FOUND`;
  - `resolveIncidentOp` com e sem `summary`, mais `INCIDENT_NOT_FOUND` e `INCIDENT_ALREADY_RESOLVED`;
  - `describeTool(name, "agent")` igual, caractere a caractere, ao texto atual das descrições de `list_alerts`, `open_incident` e `resolve_incident` em `src/agents/tools.ts` (copiar as 3 strings atuais como literais esperados);
  - `describeTool(name, "mcp")` contendo "Use quando " e "Não use ";
  - `notUse.mcp` citando só `list_alerts`, `open_incident` ou `resolve_incident`, nunca `list_incidents`, `list_services`, `consultar_runbook` ou `check_provider_status` (FR-016).
- [X] T004 Criar `src/agents/ops-tool-defs.ts` sem importar `@langchain/*` (cabeçalho apontando para `specs/006-mcp-server/data-model.md`), com:
  - `ListAlertsInput` e `ResolveIncidentInput` movidos de `src/agents/tools.ts` sem mudar regra nem `.describe()` (`data-model.md` `ListAlertsInput.status`, `ResolveIncidentInput.id`, `ResolveIncidentInput.summary`);
  - reexport do `OpenIncidentInput` de `src/domain/schemas.ts` (`data-model.md` `OpenIncidentInput.title`, `OpenIncidentInput.service`, `OpenIncidentInput.severity`);
  - `ListAlertsOutput` e `IncidentOutput` movidos de `tools.ts` (`data-model.md` `ListAlertsOutput.alerts`, `IncidentOutput.incident`);
  - os tipos `OpError`/`OpResult` e as funções `runOp`/`opText` (`data-model.md` `OpResult`);
  - `listAlertsOp`, `openIncidentOp` e `resolveIncidentOp(store, input)` conforme a tabela "Operações" de data-model.md;
  - `DESCRIPTIONS` em partes (`what`, `use`, `notUse.agent`, `notUse.mcp`, `note?`) e `describeTool(name, audience)`. As partes do agente saem do texto atual de `tools.ts`; as do MCP, de `contracts/mcp-server.md` (seções das 3 ferramentas).

  Fazer T003 passar.
- [X] T005 Refatorar `src/agents/tools.ts` para montar `list_alerts`, `open_incident` e `resolve_incident` a partir de `ops-tool-defs.ts`:
  - `schema` das definições compartilhadas, `description: describeTool(name, "agent")`, `func` chamando a operação e devolvendo `opText(result)`;
  - trocar o `respond` local por `runOp` + `opText` nas outras 3 ferramentas de base (`list_services`, `list_incidents`, `consultar_runbook`);
  - remover os schemas movidos e manter a assinatura `createTools(store, deps?)`.

  `src/agents/tools.test.ts` deve passar **sem nenhuma alteração** (prova de que o agente não mudou); rodar `npm run typecheck` e `npm test`.

**Checkpoint**: definições compartilhadas prontas; agente inalterado e verde.

---

## Phase 3: User Story 1 - Operar alertas e incidentes a partir de outro cliente de IA (Priority: P1) 🎯 MVP

**Goal**: um cliente MCP inicia `npm run mcp`, faz o handshake com `opspilot` e usa
`list_alerts`, `open_incident` e `resolve_incident` sobre a mesma base do copiloto.

**Independent Test**: com `Client` + `InMemoryTransport` sobre uma base `:memory:` com seed, a lista
de ferramentas tem exatamente as 3, e cada uma funciona. Manualmente, o passo 2 de
[quickstart.md](./quickstart.md).

### Tests for User Story 1 ⚠️

> **NOTE: escrever primeiro e ver falhar**

- [X] T006 [US1] Criar `src/mcp/server.test.ts` (deve falhar: `src/mcp/server.ts` não existe). Cada teste conecta `createMcpServer({ store, version: "test", log })` (`data-model.md` `McpServerDeps.store`, `McpServerDeps.version`, `McpServerDeps.log`; `log` coleta em array) a um `Client` por `InMemoryTransport.createLinkedPair()`, sobre `SqliteOpsStore(":memory:", { now })` novo. Cobrir:
  - `getServerVersion()` = `{ name: "opspilot", version: "test" }`;
  - `listTools()` com exatamente `list_alerts`, `open_incident`, `resolve_incident`, nesta ordem;
  - cada `description` igual a `describeTool(name, "mcp")`;
  - `inputSchema` de `list_alerts` com `status.enum` = `["firing","resolved","all"]` e `default: "all"`, sem `required` (`data-model.md` `ListAlertsInput.status`);
  - `inputSchema` de `open_incident` com `required` = `title`, `service`, `severity` e o enum de `severity` (`data-model.md` `OpenIncidentInput.severity`);
  - `inputSchema` de `resolve_incident` com `required` = `["id"]` e `pattern` `^INC-\d{3,}$` (`data-model.md` `ResolveIncidentInput.id`);
  - `outputSchema` presente nas 3;
  - `list_alerts` `{}` → `structuredContent.alerts` com 6 itens, e `{ status: "firing" }` → 3;
  - `open_incident` `{ title: "Checkout lento", service: "checkout-api", severity: "high" }` → `INC-001`, `status: "open"`, presente em `store.listIncidents("open")`;
  - `resolve_incident` `{ id: "INC-001", summary: "..." }` → `status: "resolved"`, `resolvedAt` preenchido, `summary` gravado;
  - em todo sucesso, `content[0].text` igual a `JSON.stringify(structuredContent)` e sem `isError`.

### Implementation for User Story 1

- [X] T007 [US1] Criar `src/mcp/server.ts` (cabeçalho apontando para `specs/006-mcp-server/contracts/mcp-server.md`) com:
  - `createMcpServer({ store, version, log }): McpServer`: `new McpServer({ name: "opspilot", version })` e três `registerTool` explícitos, um por ferramenta, com `description: describeTool(name, "mcp")`, `inputSchema` e `outputSchema` das definições compartilhadas (tabela "Catálogo exposto" de data-model.md), na ordem `list_alerts`, `open_incident`, `resolve_incident`;
  - `toMcpResult(result)` conforme a tabela "Mapeamento OpResult → resultado MCP" de data-model.md (sucesso: `content` + `structuredContent`; domínio: `content` + `isError: true`).

  Nenhum `console.*` nem `process.stdout`. Fazer T006 passar.
- [X] T008 [US1] Em `src/mcp/server.ts`, acrescentar:
  - `readVersion()`: lê `package.json` via `readFileSync(new URL("../../package.json", import.meta.url))` e valida com zod `{ version: string(min 1) }` (research R8);
  - `main(argv)` no caminho feliz: `loadStoreEnv(process.env)`, `new SqliteOpsStore(dbPath)`, `createMcpServer` com `log` padrão `(line) => process.stderr.write(line + "\n")`, `await server.connect(new StdioServerTransport())` e a linha de pronto `opspilot MCP pronto (stdio, store: sqlite (<displayPath>))` no stderr (contracts/mcp-server.md, "Linhas de diagnóstico");
  - a guarda `if (import.meta.main)` como em `src/index.ts`.
- [X] T009 [US1] Adicionar a `package.json` o script `"mcp": "tsx --env-file-if-exists=.env src/mcp/server.ts"`; validar manualmente com o passo 2 de `specs/006-mcp-server/quickstart.md` (3 linhas JSON no stdout: `serverInfo`, as 3 ferramentas e os 3 alertas `firing`)

**Checkpoint**: MVP: um cliente MCP lista e usa as 3 ferramentas.

---

## Phase 4: User Story 2 - Uma única fonte de verdade para as regras (Priority: P1)

**Goal**: o agente e o MCP aceitam e recusam exatamente as mesmas entradas, com os mesmos códigos
de erro, e nenhum erro derruba o servidor.

**Independent Test**: `src/mcp/parity.test.ts` com 100% de concordância entre o agente e o MCP, mais
os casos de erro em `src/mcp/server.test.ts`.

### Tests for User Story 2 ⚠️

- [X] T010 [P] [US2] Criar `src/mcp/parity.test.ts`. Para cada caso de uma tabela, rodar com um store `:memory:` novo para o agente (`createTools(store)`, `invoke`) e outro para o MCP (`createMcpServer` + `Client` em memória) e classificar cada resultado como `ok` | `invalid` | `<code>`:
  - agente: `invoke` rejeita (erro de schema, como em `tools.test.ts`) → `invalid`; JSON com `error.code` → o código; senão `ok`;
  - MCP: `isError` com texto contendo `Input validation error` → `invalid`; `isError` com JSON `error.code` → o código; senão `ok`.

  Exigir classificação igual e, para `ok`/`<code>`, texto igual (`content[0].text` vs. retorno do agente). Casos mínimos:
  - `list_alerts`: `{}`, `{status:"firing"}`, `{status:"open"}` (`data-model.md` `ListAlertsInput.status`);
  - `open_incident`: válido; `severity:"sev2"` (`data-model.md` `OpenIncidentInput.severity`); `title:""` e título de 201 caracteres (`data-model.md` `OpenIncidentInput.title`); `service:"pagamentos"`; `service` de 65 caracteres (`data-model.md` `OpenIncidentInput.service`); campos faltando;
  - `resolve_incident`: `id:"123"` (`data-model.md` `ResolveIncidentInput.id`); `INC-999`; resolver `INC-001` duas vezes; `summary:""` (`data-model.md` `ResolveIncidentInput.summary`).
- [X] T011 [US2] Acrescentar a `src/mcp/server.test.ts` (depois de T006):
  - `open_incident` com `service:"pagamentos"` → `isError: true`, sem `structuredContent`, texto `{"error":{"code":"SERVICE_NOT_FOUND",...}}` com a lista de serviços;
  - `resolve_incident` `INC-999` → `INCIDENT_NOT_FOUND`;
  - resolver duas vezes → `INCIDENT_ALREADY_RESOLVED`, e o incidente não muda;
  - `resolve_incident` `{id:"123"}` → `isError` com `Input validation error`, e `store.listIncidents("all")` segue vazio;
  - `callTool({ name: "list_incidents" })` → `isError` com `not found`;
  - falha inesperada: um `OpsStore` falso cujo `listAlerts` lança `new Error("disco cheio")` → `isError` com `erro inesperado em list_alerts: disco cheio` e uma linha `opspilot MCP: list_alerts falhou:` no `log` coletado;
  - depois de cada erro, uma chamada válida responde normalmente.

### Implementation for User Story 2

- [X] T012 [US2] Em `src/mcp/server.ts`, implementar `guard(name, handler)` (research R4; contracts/mcp-server.md, linha "Falha inesperada"), que envolve os 3 handlers:
  - erro que não é de domínio → `log("opspilot MCP: <name> falhou: <stack>")`;
  - devolve `{ content: [{ type: "text", text: "erro inesperado em <name>: <message>" }], isError: true }`.

  Fazer T010 e T011 passarem. Se T010 revelar divergência, corrigir em `src/agents/ops-tool-defs.ts`, nunca duplicando regra em `src/mcp/`.

**Checkpoint**: paridade agente × MCP provada; erros nunca derrubam o servidor.

---

## Phase 5: User Story 3 - Canal do protocolo limpo (Priority: P1)

**Goal**: o stdout carrega só JSON-RPC, em toda situação; o diagnóstico vai para o stderr; as
falhas de inicialização terminam com exit 2 e o stdout vazio.

**Independent Test**: `src/mcp/stdio.test.ts` com o processo real, mais a varredura estática.

### Tests for User Story 3 ⚠️

- [X] T013 [P] [US3] Criar `src/mcp/stdio.test.ts` (timeout 15s por teste). Um helper sobe `spawn(process.execPath, ["--import", "tsx", <caminho absoluto de src/mcp/server.ts>, ...args], { cwd: <raiz do repo>, env })`, escreve linhas JSON-RPC no stdin, fecha o stdin e coleta stdout, stderr e código de saída. Testes:
  - sessão completa com `OPSPILOT_DB=":memory:"`: `initialize`, `notifications/initialized`, `tools/list`, `tools/call` de `list_alerts` e `tools/call` de `open_incident` com `service:"pagamentos"`. Toda linha não vazia do stdout passa em `JSON.parse` e tem `jsonrpc: "2.0"`; as respostas `id` 1, 2 e 3 estão presentes; `serverInfo` = `{ name: "opspilot", version: <version do package.json> }`; o stderr contém `opspilot MCP pronto`; exit 0;
  - `OPSPILOT_DB` apontando para um arquivo temporário em `os.tmpdir()` com texto qualquer → exit 2, stdout vazio, stderr com `não é uma base SQLite` (apagar o arquivo no `after`);
  - argumento extra (`--store memory`) → exit 2, stdout vazio, stderr com `uso: npm run mcp`.
- [X] T014 [US3] Acrescentar a `src/mcp/server.test.ts` (depois de T011):
  - varredura estática: ler todo `src/mcp/*.ts` que não termina em `.test.ts` e falhar se houver `console.` ou `process.stdout` (FR-006);
  - testes unitários de `parseMcpArgs`: `[]` passa; `["--store","memory"]`, `["x"]` e `["--help"]` lançam `McpUsageError` com `uso: npm run mcp (sem argumentos; base em OPSPILOT_DB)`.

### Implementation for User Story 3

- [X] T015 [US3] Em `src/mcp/server.ts`, completar `main` (research R6; contracts/mcp-server.md, "Códigos de saída"):
  - `McpUsageError` e `parseMcpArgs(argv)` com `parseArgs({ args, options: {}, strict: true, allowPositionals: true })` + validação zod do argv vazio;
  - ordem args → env → base, com `McpUsageError`/`ConfigError`/`StoreUnavailableError` → mensagem via `log` no stderr e retorno 2 (`process.exitCode = 2`) antes de conectar o transporte;
  - `shutdown()` idempotente (`await server.close()` e depois `store.close()`) disparado por `process.stdin.once("end")`, `process.once("SIGINT")` e `process.once("SIGTERM")` (FR-011).

  Fazer T013 e T014 passarem.

**Checkpoint**: a regra crítica do stdout é verificada automaticamente.

---

## Phase 6: User Story 4 - Rodar e registrar o servidor com um comando (Priority: P2)

**Goal**: `npm run mcp` funciona sem chave do OpenRouter, respeita `OPSPILOT_DB`, e a documentação
ensina a registrar o servidor num cliente.

**Independent Test**: os testes abaixo, mais o passo 5 de [quickstart.md](./quickstart.md) com o
Claude Code.

### Tests for User Story 4 ⚠️

- [X] T016 [US4] Acrescentar a `src/mcp/stdio.test.ts` (depois de T013):
  - sem chave: env sem `OPENROUTER_API_KEY` e `OPENROUTER_MODEL` (removidas da cópia de `process.env`), com `OPSPILOT_DB=":memory:"` → handshake ok, exit 0 (FR-004);
  - base em arquivo: `OPSPILOT_DB` = caminho novo dentro de um `mkdtemp` em `os.tmpdir()` → depois da sessão o arquivo existe, e uma segunda sessão com `open_incident` seguida de uma terceira com `list_alerts` + leitura via `new SqliteOpsStore(path).listIncidents("all")` mostra o incidente persistido (FR-009, SC-006). Apagar a pasta no `after`.

### Implementation for User Story 4

- [X] T017 [US4] Atualizar `CLAUDE.md`:
  - linha `npm run mcp` na tabela de Comandos: servidor MCP `opspilot` (stdio) com `list_alerts`, `open_incident` e `resolve_incident`; lê só `OPSPILOT_DB`; sem argumentos; contrato `specs/006-mcp-server/contracts/mcp-server.md`;
  - em Convenções > Camadas: `http/cli/mcp (Controller)`;
  - regra "no servidor MCP, nada no stdout: diagnóstico só no stderr";
  - em Ambiente: o registro com `npm --prefix <raiz> run --silent mcp`, o motivo do `--prefix`/`--silent` e a observação de que `OPENROUTER_API_KEY` não é necessária para o MCP.
- [X] T018 [P] [US4] Conferir `.env.example`: se o comentário de `OPSPILOT_DB` citar só o servidor/arena, incluir o servidor MCP (`npm run mcp`) entre os que leem a variável; sem tocar nem ler o `.env`

**Checkpoint**: todas as histórias funcionais e documentadas.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: gates e validação ponta a ponta

- [X] T019 Rodar `npm run typecheck` e `npm test` na raiz: tudo verde, sem tocar `data/` (confirmar que `git status` não mostra mudança em `data/`)
- [X] T020 Executar os passos 2, 3 e 4 de `specs/006-mcp-server/quickstart.md` e conferir as saídas esperadas, incluindo o stdout limpo com `2>/dev/null` e o exit 2 nos dois casos de falha
- [X] T021 [P] Revisar `src/mcp/server.ts` e `src/agents/ops-tool-defs.ts` contra o Constitution Check de `specs/006-mcp-server/plan.md`: sem import de `@langchain/*` em `ops-tool-defs.ts` e `src/mcp/`; nenhum módulo de `src/store`, `src/domain` ou `src/agents` importando `src/mcp/`; nenhuma regra de validação duplicada em `src/mcp/`
- [X] T022 [P] Marcar as tarefas concluídas neste arquivo e registrar no relatório final os acompanhamentos de `specs/006-mcp-server/plan.md` ("Fora do escopo"): o bug `claudeflare` em `src/agents/provider-status.ts` e a emenda MINOR da constituição para o SDK MCP

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: sem dependências; T002 depois de T001.
- **Foundational (Phase 2)**: depende do Setup. T004 depois de T003 (teste primeiro); T005 depois de T004. **Bloqueia todas as histórias.**
- **US1 (Phase 3)**: depende da Foundational. T006 → T007 → T008 → T009.
- **US2 (Phase 4)**: depende de T007 (`createMcpServer` existe). T010 pode começar logo depois de T007; T011 depois de T006.
- **US3 (Phase 5)**: depende de T008 (`main` existe). T013 pode começar logo depois de T008; T014 depois de T011 (mesmo arquivo).
- **US4 (Phase 6)**: T016 depois de T013 (mesmo arquivo) e de T015; T017 e T018 depois de T009.
- **Polish (Phase 7)**: depois de todas as histórias desejadas.

### User Story Dependencies

- **US1 (P1)**: só a Foundational. É o MVP.
- **US2 (P1)**: usa o `createMcpServer` de US1 e é testável sozinha pelo cliente em memória.
- **US3 (P1)**: usa o `main` de US1 e é testável sozinha pelo processo real.
- **US4 (P2)**: usa o script de US1 e o `main` completo de US3.

### Within Each User Story

- Testes primeiro, falhando; depois a implementação.
- `src/mcp/server.test.ts` é editado em sequência (T006 → T011 → T014), e `src/mcp/stdio.test.ts`
  também (T013 → T016): mesmo arquivo, sem `[P]` entre si.

### Parallel Opportunities

- T010 (`parity.test.ts`) ∥ T011 (`server.test.ts`): arquivos diferentes.
- T013 (`stdio.test.ts`) ∥ T011/T012: arquivos diferentes; `stdio.test.ts` só depende de `main` (T008).
- T017 (`CLAUDE.md`) ∥ T018 (`.env.example`) ∥ qualquer tarefa de US2/US3 depois de T009.
- T021 ∥ T022 no Polish.

---

## Parallel Example: depois de T008

```bash
# Testes de histórias diferentes, em arquivos diferentes:
Task: "T010 [US2] parity.test.ts: agente × MCP com a tabela de entradas"
Task: "T013 [US3] stdio.test.ts: processo real, stdout só JSON-RPC, exit 2 nas falhas"
Task: "T017 [US4] CLAUDE.md: npm run mcp, camadas, regra do stdout, registro"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1 (T001–T002) e Phase 2 (T003–T005), com o agente verde e inalterado.
2. Phase 3 (T006–T009): um cliente MCP lista e usa as 3 ferramentas.
3. **PARAR e VALIDAR**: passo 2 do quickstart.

### Incremental Delivery

1. Setup + Foundational → definições compartilhadas, agente intacto.
2. US1 → MVP (servidor MCP funcional).
3. US2 → paridade e robustez a erros.
4. US3 → regra crítica do stdout garantida por teste e falhas de inicialização limpas.
5. US4 → sem dependência do OpenRouter provada, persistência provada, documentação.
6. Polish → gates e quickstart completo.

---

## Notes

- [P] = arquivos diferentes, sem dependência de tarefa incompleta.
- Regras de campo: a fonte canônica é [data-model.md](./data-model.md); as tarefas citam
  `Entity.field` e não reescrevem as regras.
- Nunca ler o `.env`; nunca `git push` sem aprovação manual.
- O bug `claudeflare` (`src/agents/provider-status.ts`) está fora do escopo: não corrigir nesta
  feature.
