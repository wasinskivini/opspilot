# Research: Servidor MCP do OpsPilot

Feature: [spec.md](./spec.md) · Plano: [plan.md](./plan.md)

Nenhum item do Technical Context ficou como NEEDS CLARIFICATION. As decisões abaixo foram
verificadas em 2026-12-09 num protótipo descartável (fora do repositório) com Node v22.23.4,
npm 12.2.1, `@modelcontextprotocol/sdk` 1.32.2, zod 4.6.7 e TypeScript 7.0.2 com o `tsconfig` do
projeto.

## R1. SDK e compatibilidade com zod 4 e TypeScript 7

- **Decision**: adicionar `@modelcontextprotocol/sdk@^1.32.2` (a `latest` no npm) como
  dependência de produção. Usar a API de alto nível `McpServer.registerTool` (o `tool()` antigo
  está marcado como `@deprecated`) e `StdioServerTransport`. Nos testes, usar `Client`,
  `InMemoryTransport.createLinkedPair()` e processo filho.
- **Rationale**:
  - O SDK declara `zod: "^3.25 || ^4.0"` como dependência e peer, e o projeto está no zod 4.6.7.
  - `registerTool` aceita um `z.object(...)` completo em `inputSchema` e `outputSchema`, não só
    um "raw shape". Assim, os schemas do projeto entram como estão. O protótipo gerou um JSON
    Schema correto: `default: "all"`, `enum`, `pattern: ^INC-\d{3,}$`, `minLength`/`maxLength`,
    `required: ["id"]` e as `description` dos `.describe()`.
  - `tsc --noEmit` com o `tsconfig` do projeto (strict, NodeNext, TS 7.0.2) passou. O tipo do
    argumento do handler é inferido do schema (por exemplo, `{ status: "firing" | "resolved" |
    "all" }` já com o default).
- **Alternatives considered**: implementar o protocolo JSON-RPC à mão (reinventa handshake,
  negociação de versão e validação: rejeitado); `fastmcp` e outros wrappers (dependência a mais
  sobre o próprio SDK, sem ganho para 3 ferramentas).

## R2. Fonte única de verdade: módulo de definições compartilhado

- **Decision**: criar `src/agents/ops-tool-defs.ts`, sem LangChain, com o que as duas bordas
  compartilham para `list_alerts`, `open_incident` e `resolve_incident`:
  - schemas de entrada: `ListAlertsInput` e `ResolveIncidentInput`, movidos de `tools.ts`;
    `OpenIncidentInput` continua vindo de `src/domain/schemas.ts`;
  - schemas de saída: `ListAlertsOutput` e `IncidentOutput`, movidos de `tools.ts`;
  - `runOp(output, run)`, que substitui o `respond` de hoje e devolve `OpResult` (sucesso
    validado pelo schema de saída, ou `{ error: { code, message } }` para `DomainError`; os
    outros erros são relançados, como hoje);
  - as operações `listAlertsOp`, `openIncidentOp` e `resolveIncidentOp(store, input)`, ou seja,
    a tradução da entrada para a chamada do `OpsStore` (por exemplo, `status: "all"` vira
    `undefined`);
  - as descrições em partes (`what`, `use`, `notUse.agent`, `notUse.mcp`, `note?`) e uma
    `describeTool(name, audience)` que as compõe.

  `tools.ts` passa a montar as três ferramentas LangChain a partir dessas definições, e o texto
  da descrição do agente fica idêntico ao atual. `src/mcp/server.ts` registra as mesmas três
  ferramentas no `McpServer`.
- **Rationale**: FR-012 a FR-016 e SC-003/SC-004. Uma regra muda num lugar só, e o mapeamento
  entrada → store também, não só o schema. O módulo não importa `@langchain/*`, então o servidor
  MCP sobe sem carregar LangChain (SC-005). Cada borda registra as três ferramentas de forma
  explícita, sem um laço genérico, o que evita brigar com a inferência de tipos sobrecarregada do
  `tool()` do LangChain e do `registerTool`.
- **Alternatives considered**:
  - Reusar os objetos de `createTools(store)` e embrulhar `t.invoke` no MCP: as descrições citam
    `list_incidents` e `list_services` (viola FR-016), o resultado é string e o `isError` exigiria
    reparsear o JSON, e o servidor MCP passaria a depender de LangChain. Rejeitado.
  - Duplicar os schemas em `src/mcp/`: viola o pedido ("uma única fonte de verdade"). Rejeitado.
  - Mover as 6 ferramentas de base para o módulo novo: fora do escopo. As outras três entram
    quando forem expostas.

## R3. Formato do resultado no MCP

- **Decision**:
  - Sucesso: `{ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data }`,
    com `outputSchema` declarado (`ListAlertsOutput` / `IncidentOutput`).
  - Erro de domínio: `{ content: [{ type: "text", text: JSON.stringify({ error: { code, message } }) }],
    isError: true }`, sem `structuredContent`.
- **Rationale**: o texto é byte a byte o que o agente recebe (FR-013, FR-014). O
  `structuredContent` com `outputSchema` dá ao cliente um resultado tipado sem custo. No
  protótipo, o SDK aceitou o `Incident` real (`z.iso.datetime()`, `.nullable()`) e não exigiu
  `structuredContent` quando `isError: true`.
- **Alternatives considered**: só `content` em texto (funciona, mas desperdiça o tipo que já
  temos); lançar exceção no erro de domínio (o SDK devolveria só a mensagem e o `code` se
  perderia).

## R4. Entrada inválida, ferramenta desconhecida e falha inesperada

- **Decision**: deixar a validação de entrada com o SDK, que valida contra os próprios schemas
  zod antes de chamar o handler. Envolver cada handler num `guard` que captura erros que não são
  de domínio, registra o detalhe no stderr e devolve `isError: true` com
  `erro inesperado em <tool>: <mensagem>`.
- **Rationale**: no protótipo, entrada inválida voltou como resultado
  `isError: true` com `MCP error -32602: Input validation error: ... must match pattern
  /^INC-\d{3,}$/ at id`, sem chamar o handler (FR-015). A ferramenta desconhecida voltou como
  `isError: true` com `Tool list_incidents not found`. O SDK já captura exceções do handler, mas
  só devolve a mensagem; o `guard` acrescenta o registro no stderr (FR-017).
- **Alternatives considered**: revalidar a entrada dentro do handler (redundante; o SDK aplica os
  mesmos schemas, inclusive os defaults).

## R5. Disciplina do stdout

- **Decision**:
  1. Nenhum `console.*` nem `process.stdout` em `src/mcp/` (exceto testes). O diagnóstico usa um
     `log(line)` injetado, cujo padrão é `process.stderr.write(line + "\n")`.
  2. Teste estático que varre `src/mcp/*.ts` (sem `*.test.ts`) e falha se achar
     `console.` ou `process.stdout`.
  3. Teste de processo real que inspeciona cada linha do stdout (FR-008).
  4. A documentação registra o servidor com `npm run --silent mcp`.
- **Rationale**:
  - Os módulos que o servidor importa (`src/store`, `src/domain`, `src/config`, `src/agents`)
    não escrevem no stdout (verificado com grep).
  - O `ExperimentalWarning` do `node:sqlite` e as `npm notice` vão para o stderr.
  - No npm 12, o cabeçalho do `npm run` também vai para o stderr: o stdout de
    `npm run mcp` no protótipo começou direto no JSON-RPC. Versões antigas do npm escreviam o
    cabeçalho no stdout, e `--silent` elimina esse risco seja qual for a versão.
  - O teste estático pega o erro na revisão; o teste de processo pega o que vier de dependências.
- **Alternatives considered**: redirecionar `console.log` para o stderr em tempo de execução
  (esconde o problema em vez de impedi-lo; rejeitado).

## R6. Ciclo de vida do processo

- **Decision**:
  - Ordem de `main`: valida os argumentos, depois o ambiente, depois abre a base; só então
    conecta o `StdioServerTransport` e escreve a linha de pronto no stderr.
  - Erro de uso, `ConfigError` ou `StoreUnavailableError` → mensagem no stderr e código de saída
    2, sem conectar o transporte.
  - Encerramento: `process.stdin` `end`, `SIGINT` ou `SIGTERM` → `server.close()` e
    `store.close()`, uma vez só.
- **Rationale**: no protótipo, quando o stdin fechou o processo terminou com código 0, mas o
  `transport.onclose` não disparou. Por isso é preciso ouvir o `end` do stdin para fechar a base
  (FR-011). Mesmo padrão de exit code do servidor HTTP (`src/index.ts`).
- **Alternatives considered**: confiar no fim natural do processo (a base não é fechada
  explicitamente, o que viola FR-011).

## R7. Pasta de trabalho e registro no cliente

- **Decision**: documentar o registro com `npm --prefix <raiz-do-projeto> run --silent mcp`. Para
  o Claude Code: `claude mcp add opspilot -- npm --prefix "<raiz>" run --silent mcp`.
- **Rationale**: o `npm run` executa o script na raiz do pacote. Rodando de `/`, o
  `npm --prefix <pasta> run --silent mcp` do protótipo respondeu ao handshake normalmente. Com
  isso, `.env` e `./data/opspilot.db` são resolvidos a partir da raiz do projeto, seja qual for a
  pasta em que o cliente inicia o processo (edge case da spec). A sintaxe do `claude mcp add`
  (`<name> -- <command> [args...]`) foi conferida no `--help` da CLI instalada.
- **Alternatives considered**: exigir `OPSPILOT_DB` absoluto (funciona, mas não resolve o `.env`;
  fica como alternativa documentada); versionar um `.mcp.json` no repositório (dispararia um
  pedido de aprovação em toda sessão do Claude Code no projeto; fica a critério do usuário).

## R8. Versão do servidor

- **Decision**: ler `package.json` em tempo de execução, no `main`
  (`readFileSync(new URL("../../package.json", import.meta.url))`), validar com
  `z.object({ version: z.string().min(1) })` e passar a versão para `createMcpServer`.
- **Rationale**: o `rootDir: "src"` do `tsconfig` impede `import ... with { type: "json" }` de um
  arquivo fora de `src/` (o protótipo deu TS6059 com arquivo fora do `rootDir`).
  `npm_package_version` só existe quando o processo roda via npm.
- **Alternatives considered**: constante no código (diverge do `package.json` na primeira subida
  de versão).

## R9. Estratégia de testes

- **Decision**: três arquivos em `src/mcp/`:
  - `server.test.ts`: `Client` + `InMemoryTransport` sobre `SqliteOpsStore(":memory:", { now })`.
    Cobre: a lista de ferramentas (exatamente 3; nome, descrição, `inputSchema` com
    `required`/`enum`/`pattern`; `outputSchema`), uma chamada de sucesso de cada, erros de
    domínio com `isError` e o mesmo texto do agente, entrada inválida sem tocar a base,
    ferramenta desconhecida, as 6 regras de descrição aplicadas às descrições MCP (a regra 4
    aponta para outra das 3 ferramentas) e a varredura estática do stdout.
  - `parity.test.ts`: uma tabela de entradas (válidas, inválidas e de erro de domínio) passada ao
    agente (`createTools`) e ao MCP; a classificação (`ok` | `invalid` | `<code>`) deve coincidir
    em 100% dos casos (SC-003).
  - `stdio.test.ts`: processo real (`node --import tsx src/mcp/server.ts`,
    `OPSPILOT_DB=:memory:`) com JSON-RPC escrito no stdin. Cobre: toda linha do stdout é
    JSON-RPC 2.0 válido (FR-008), `serverInfo` igual a `opspilot` + versão do `package.json`,
    linha de pronto no stderr, base inválida (arquivo de texto qualquer) → exit 2 e stdout vazio,
    argumento extra → exit 2 e stdout vazio.
- **Rationale**: o cliente em memória é rápido e cobre o comportamento; só o processo real prova
  a pureza do stdout. Nada usa rede nem `data/` (base `:memory:`, arquivo temporário em
  `os.tmpdir()` para o caso de base inválida).
- **Alternatives considered**: `StdioClientTransport` no teste de pureza (ele interpreta o stdout
  e engoliria uma linha suja como erro de parse em vez de falhar o teste; serve só para o teste de
  catálogo, que o cliente em memória já cobre).

## R10. Base e concorrência

- **Decision**: `new SqliteOpsStore(loadStoreEnv(process.env).dbPath)`, a mesma composição do
  servidor HTTP: base nova recebe o seed, e `:memory:` funciona. Sem flag `--store`. Um erro da
  base durante uma chamada (por exemplo, base ocupada pelo `npm run dev`) passa pelo `guard` (R4)
  e volta como `isError`, com o servidor no ar.
- **Rationale**: FR-009 e SC-006. Os dois processos sobre o mesmo arquivo dependem do controle de
  concorrência do próprio SQLite, já usado pelo store.
- **Alternatives considered**: `--store memory` (a spec decidiu por `OPSPILOT_DB=:memory:`).
