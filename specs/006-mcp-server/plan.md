# Implementation Plan: Servidor MCP do OpsPilot

**Branch**: `006-mcp-server` | **Date**: 2026-12-09 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/006-mcp-server/spec.md`

## Summary

Nova porta de entrada do OpsPilot: um servidor MCP `opspilot` sobre stdio
(`src/mcp/server.ts`, `@modelcontextprotocol/sdk` 1.32), que expõe `list_alerts`,
`open_incident` e `resolve_incident` sobre o mesmo `SqliteOpsStore` do servidor HTTP.

A fonte única de verdade é um módulo novo sem LangChain, `src/agents/ops-tool-defs.ts`, com:
- os schemas zod de entrada e saída;
- a execução sobre o store (`runOp` → `OpResult`);
- as descrições em partes.

As ferramentas do agente (`tools.ts`) e o servidor MCP passam a ser montados a partir dele, e a
descrição do agente não muda.

No MCP, o sucesso vira `content` (o mesmo JSON do agente) + `structuredContent` com
`outputSchema`; o erro de domínio vira `isError: true` com `{ error: { code, message } }`.

O stdout é exclusivo do protocolo. O diagnóstico usa um `log` injetado que escreve no stderr, e a
regra é verificada por uma varredura estática e por um teste com o processo real.

O script é `mcp: tsx --env-file-if-exists=.env src/mcp/server.ts`, e o registro recomendado é
`npm --prefix <raiz> run --silent mcp`.

## Technical Context

**Language/Version**: TypeScript ESM (`strict: true`) sobre Node.js 22 LTS (v22.23.4 local);
TypeScript 7.0.2

**Primary Dependencies**: **nova** `@modelcontextprotocol/sdk@^1.32.2` (`McpServer`,
`StdioServerTransport`; nos testes, `Client` e `InMemoryTransport`). Ela aceita zod
`^3.25 || ^4.0`, e o projeto está no zod 4.6.7. As demais já existem: `zod`, `node:sqlite` (via
`SqliteOpsStore`), `tsx`. O servidor MCP não importa `@langchain/*`.

**Storage**: SQLite em `OPSPILOT_DB` (padrão `./data/opspilot.db`), via `SqliteOpsStore`, sem
mudança de esquema; `:memory:` nos testes.

**Testing**: `node:test` via `tsx`. Os arquivos são `src/mcp/server.test.ts` (cliente em
memória), `src/mcp/parity.test.ts` (agente × MCP) e `src/mcp/stdio.test.ts` (processo real).
`src/agents/tools.test.ts` segue verde, sem mudança de expectativa.

**Target Platform**: processo local iniciado por um cliente MCP (Claude Code, Claude Desktop ou
outro) em macOS/Linux, com Node 22

**Project Type**: serviço web + CLIs de um agente LangGraph (projeto único em `src/`). Esta
feature acrescenta uma terceira borda (MCP/stdio).

**Performance Goals**: pronto para o handshake em < 3s (SC-005). O protótipo com tsx respondeu ao
`initialize` em bem menos de 1s.

**Constraints**:
- stdout 100% JSON-RPC;
- nenhuma chave do OpenRouter;
- nenhum argumento de linha de comando;
- exit 2 em falha de inicialização;
- `npm test` sem rede e sem tocar `data/`.

**Scale/Scope**:
- 3 ferramentas e 1 cliente por processo;
- 2 módulos novos: `ops-tool-defs.ts` e `mcp/server.ts`;
- 3 arquivos de teste novos;
- ajustes em `tools.ts`, `package.json` e `CLAUDE.md`.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Princípio | Status | Como o plano atende |
|---|---|---|
| I. Agent-First | ✅ (com nota) | Nenhuma capacidade operacional nova: as 3 operações já existem como ferramentas do grafo, e continuam existindo. O MCP só as expõe para outro cliente, que faz o próprio raciocínio. |
| II. Camadas Explícitas | ✅ (com nota) | `src/mcp/server.ts` é borda (Controller), como `src/index.ts`: valida argumentos e ambiente, compõe o store e traduz os resultados. Ele usa `ops-tool-defs.ts` (camada de ferramentas) e o store, que ficam abaixo dele, sem passar pelo grafo, porque não há o que orquestrar. Nenhuma camada inferior importa `src/mcp/`. `ops-tool-defs.ts` não conhece MCP, HTTP nem LangChain. |
| III. Validação na Fronteira | ✅ | Entrada das ferramentas: os mesmos schemas zod, aplicados pelo SDK antes do handler. Saída: `output.parse` em `runOp`, mais o `outputSchema` validado pelo SDK. argv: zod (lista vazia). Ambiente: `loadStoreEnv` (zod). `package.json`: zod. |
| IV. Erros como Classes | ✅ | `DomainError` vira `isError` + `{ code, message }` só na borda MCP. `StoreUnavailableError`/`ConfigError`/`McpUsageError` viram mensagem no stderr + exit 2 em `main`. |
| V. Test-First | ✅ | Testes novos em `src/mcp/`, sem LLM, sem rede, com base `:memory:` (e um arquivo temporário inválido para o caso de falha). |
| VI. Funções Puras | ✅ | As operações recebem o store; `createMcpServer` recebe `store`, `version` e `log` injetados. Efeitos (abrir a base, ler `package.json`, stdio, sinais) ficam só em `main`. |
| VII. Sem Secrets | ✅ | O servidor não lê nem precisa de `OPENROUTER_API_KEY`. O `.env` é carregado pelo Node nativo, e a documentação orienta a não pôr secrets na configuração do cliente. |
| Stack | ✅ (com nota) | Dependência nova `@modelcontextprotocol/sdk`, que não conflita com a tabela: não é framework HTTP (só o transporte stdio é usado) e é compatível com zod 4. Sugestão de acompanhamento (não bloqueia): emenda MINOR na constituição registrando o SDK na tabela de Stack. |

**Re-check pós-design (Phase 1)**: sem violações. As três notas (I, II e Stack) estão justificadas
acima e em [research.md](./research.md) R1 e R2. Complexity Tracking não se aplica.

## Project Structure

### Documentation (this feature)

```text
specs/006-mcp-server/
├── plan.md                 # este arquivo
├── research.md             # Phase 0 (R1–R10)
├── data-model.md           # Phase 1
├── quickstart.md           # Phase 1
├── contracts/
│   └── mcp-server.md       # Phase 1: processo, protocolo, ferramentas, registro em clientes
├── checklists/
│   └── requirements.md     # /speckit-specify
└── tasks.md                # /speckit-tasks (ainda não criado)
```

### Source Code (repository root)

```text
src/agents/
├── ops-tool-defs.ts       # NOVO (sem LangChain): ListAlertsInput, ResolveIncidentInput (movidos),
│                          #   ListAlertsOutput, IncidentOutput (movidos), OpResult, runOp, opText,
│                          #   listAlertsOp/openIncidentOp/resolveIncidentOp(store, input),
│                          #   DESCRIPTIONS em partes + describeTool(name, "agent" | "mcp")
├── ops-tool-defs.test.ts  # NOVO: runOp (sucesso/DomainError/erro relançado), describeTool("agent")
│                          #   idêntico ao texto de hoje, notUse.mcp só cita as 3 ferramentas
├── tools.ts               # list_alerts/open_incident/resolve_incident montadas de ops-tool-defs;
│                          #   respond → runOp + opText nas outras 3; descrições inalteradas
└── tools.test.ts          # sem mudança de expectativa (guarda de regressão)

src/mcp/
├── server.ts              # NOVO: createMcpServer({ store, version, log }) (3 registerTool explícitos,
│                          #   guard de falha inesperada), parseMcpArgs (zod), readVersion,
│                          #   main(): args → env → base → stdio → "pronto" no stderr; shutdown
│                          #   em stdin end/SIGINT/SIGTERM; exit 2; guarda import.meta.main
├── server.test.ts         # NOVO: Client + InMemoryTransport; catálogo, chamadas, erros, 6 regras,
│                          #   varredura estática (sem console./process.stdout em src/mcp/*.ts)
├── parity.test.ts         # NOVO: mesma tabela de entradas no agente e no MCP → mesma classificação
└── stdio.test.ts          # NOVO: processo real; stdout só JSON-RPC, serverInfo, stderr "pronto",
                           #   base inválida → exit 2, argumento extra → exit 2

package.json               # + "mcp": "tsx --env-file-if-exists=.env src/mcp/server.ts";
                           # + dependência @modelcontextprotocol/sdk ^1.32.2
CLAUDE.md                  # + linha `npm run mcp` na tabela; MCP como borda nas camadas;
                           #   regra do stdout; registro com npm --prefix ... run --silent mcp
```

Sem mudança em `src/index.ts`, `src/arena.ts`, `src/bench.ts`, `src/http/`, `src/store/`,
`src/domain/`, nos prompts do agente nem no contrato das ferramentas do agente: os nomes, as
entradas, as saídas e as descrições continuam os mesmos.

**Structure Decision**: projeto único em `src/`. A borda MCP ganha a pasta `src/mcp/`, como pedido,
ao lado de `src/http/`. As definições compartilhadas ficam em `src/agents/`, onde já moram as
ferramentas, num módulo separado de `tools.ts` para não arrastar LangChain para o servidor MCP
(research R2).

## Implementation Notes

- **Ordem segura**:
  1. Criar `ops-tool-defs.ts` e fazer `tools.ts` usá-lo, com `tools.test.ts` verde sem tocar no
     teste (prova que o refactor não mudou o agente).
  2. Só então criar `src/mcp/`.
  3. Por último, `package.json` e `CLAUDE.md`.
- **Registro explícito**: três chamadas `server.registerTool(name, { title?, description:
  describeTool(name, "mcp"), inputSchema, outputSchema }, guard(name, handler))`. Não usar um laço
  genérico (a inferência de tipos do handler depende do schema literal).
- **Handler**: `const r = await listAlertsOp(store, args); return r.ok ? { content: [text(opText(r))],
  structuredContent: r.data } : { content: [text(opText(r))], isError: true };` (um helper
  `toMcpResult(r)`).
- **`guard`**: `try { return await fn(args) } catch (e) { log(\`opspilot MCP: ${name} falhou:
  ${stack}\`); return { content: [text(\`erro inesperado em ${name}: ${message}\`)], isError: true } }`.
- **Argumentos**: `parseArgs({ args: argv, options: {}, strict: true, allowPositionals: true })`.
  Qualquer opção ou posicional vira `McpUsageError` com
  `uso: npm run mcp (sem argumentos; base em OPSPILOT_DB)`. Validar o argv com zod (lista vazia)
  por coerência com a constituição III.
- **Encerramento idempotente**: uma `shutdown()` guardada por flag; `process.stdin.once("end")`,
  `process.once("SIGINT"|"SIGTERM")`. Ela chama `await server.close()` e depois `store.close()`.
- **Teste de processo**: `spawn(process.execPath, ["--import", "tsx", <src/mcp/server.ts>], { cwd:
  <raiz>, env: { ...process.env, OPSPILOT_DB: ":memory:" } })`. Escrever `initialize`,
  `notifications/initialized`, `tools/list`, um `tools/call` com sucesso e um com erro de domínio,
  depois fechar o stdin, esperar o `exit` e só então fazer `JSON.parse` de cada linha não vazia do
  stdout (todas com `jsonrpc: "2.0"`). Timeout do teste: 15s.
- **Base inválida no teste**: um arquivo temporário com texto em `os.tmpdir()` como `OPSPILOT_DB`
  → `StoreUnavailableError` ("não é uma base SQLite") → exit 2, stdout vazio. Apagar o arquivo no
  `after`.
- **Instalação**: `npm install @modelcontextprotocol/sdk@^1.32.2` (atualiza o `package-lock.json`).

## Fora do escopo / acompanhamento

- Bug anterior, encontrado durante a pesquisa e fora desta feature: em
  `src/agents/provider-status.ts`, o provedor se chama `claudeflare`, com a URL
  `https://www.claudeflarestatus.com/...`. A spec 005 e o `CLAUDE.md` dizem `cloudflare` /
  `cloudflarestatus.com`. Corrigir numa feature (ou fix) separada.
- Expor `list_services`, `list_incidents`, `consultar_runbook` e `check_provider_status` via MCP.
- Emenda MINOR na constituição registrando o SDK MCP na tabela de Stack.

## Complexity Tracking

Nenhuma violação da constituição; seção não se aplica.
