# Contrato: servidor MCP `opspilot`

Feature: [spec.md](../spec.md) · Modelo: [data-model.md](../data-model.md)

## Processo

| Item | Valor |
|---|---|
| Comando | `npm run mcp` → `tsx --env-file-if-exists=.env src/mcp/server.ts` |
| Registro recomendado | `npm --prefix <raiz-do-projeto> run --silent mcp` |
| Argumentos | nenhum; qualquer argumento é erro de uso |
| Ambiente lido | `OPSPILOT_DB` (opcional; padrão `./data/opspilot.db`; `:memory:` = base descartável). Não lê `OPENROUTER_*`, `PORT` nem `HOST` |
| Transporte | stdio: JSON-RPC 2.0, uma mensagem por linha |
| stdout | **exclusivo do protocolo**. Nada mais é escrito nele, em nenhuma situação |
| stderr | diagnóstico: linha de pronto, erros de inicialização, falhas inesperadas, avisos do runtime |

### Linhas de diagnóstico (stderr)

| Momento | Linha |
|---|---|
| Pronto | `opspilot MCP pronto (stdio, store: sqlite (<caminho>))` |
| Argumento inesperado | `argumento inesperado "<arg>"` + `uso: npm run mcp (sem argumentos; base em OPSPILOT_DB)` |
| Base inacessível | mensagem do `StoreUnavailableError` (como no `npm run dev`) |
| Falha inesperada numa chamada | `opspilot MCP: <tool> falhou: <stack>` |

### Códigos de saída

| Código | Quando |
|---|---|
| 0 | Encerramento normal: stdin fechado, `SIGINT` ou `SIGTERM` (a base é fechada antes) |
| 2 | Argumento inesperado, ambiente inválido ou base inacessível; nada foi escrito no stdout |

## Protocolo

- `initialize` → `serverInfo: { name: "opspilot", version: <package.json version> }`,
  `capabilities: { tools: { ... } }`. Sem `resources` e sem `prompts`.
- `tools/list` → exatamente as 3 ferramentas abaixo, nesta ordem.
- `tools/call` → resultados conforme a tabela "Resultado" abaixo.

## Ferramentas

As entradas e saídas vêm das definições compartilhadas com o agente
(`src/agents/ops-tool-defs.ts`). O JSON Schema publicado é gerado a partir delas.

### `list_alerts`

- **Entrada**: `{ status?: "firing" | "resolved" | "all" }` (padrão `all`).
- **Saída**: `{ alerts: Alert[] }`, alertas ordenados por id.
- **Descrição (MCP)**:
  > Lista os alertas de monitoramento (o que os sensores detectaram), filtrados por status;
  > padrão: todos. Use quando o plantonista perguntar o que está disparando, o estado dos
  > serviços ou 'como está o plantão'. Não use para registrar ou encerrar a resposta a um problema
  > (use open_incident ou resolve_incident).

### `open_incident`

- **Entrada**: `{ title: string(1..200), service: string(1..64), severity: "critical" | "high" | "medium" | "low" }`, todos obrigatórios.
- **Saída**: `{ incident: Incident }` com `status: "open"`, `resolvedAt: null`, `summary: null`.
- **Erros de domínio**: `SERVICE_NOT_FOUND` (a mensagem lista os serviços existentes).
- **Descrição (MCP)**:
  > Abre um incidente para um serviço existente (nome exato) e devolve o id INC-NNN. Use quando o
  > pedido for registrar a resposta a um problema em produção (abrir incidente). Não use para ver o
  > que está disparando (use list_alerts) e não abra um segundo incidente para o mesmo problema
  > sem pedido explícito; se o nome do serviço estiver errado, o erro SERVICE_NOT_FOUND lista os
  > nomes válidos. severity: sev1 = critical, sev2 = high, sev3 = medium, sev4 = low.

### `resolve_incident`

- **Entrada**: `{ id: string /^INC-\d{3,}$/, summary?: string(1..2000) }`.
- **Saída**: `{ incident: Incident }` com `status: "resolved"`, `resolvedAt` preenchido e `summary`
  (ou `null`).
- **Erros de domínio**: `INCIDENT_NOT_FOUND`, `INCIDENT_ALREADY_RESOLVED`.
- **Descrição (MCP)**:
  > Resolve (encerra) um incidente aberto pelo id INC-NNN, com um resumo opcional da resolução. Use
  > quando o problema estiver mitigado e o pedido for encerrar o incidente. Não use para alertas
  > (o OpsPilot não resolve alertas; list_alerts só os consulta) nem com id inventado: pegue o id
  > na resposta de open_incident.

As descrições do agente (`src/agents/tools.ts`) não mudam. As duas versões compartilham o "o
quê", o "Use quando" e a nota final, e diferem só no "Não use" (FR-016).

## Resultado de `tools/call`

| Caso | `content` | `structuredContent` | `isError` |
|---|---|---|---|
| Sucesso | `[{ type: "text", text: "<JSON da saída>" }]` | a saída (objeto) | — |
| Erro de domínio | `[{ type: "text", text: "{\"error\":{\"code\":\"…\",\"message\":\"…\"}}" }]` | — | `true` |
| Entrada inválida | `[{ type: "text", text: "MCP error -32602: Input validation error: …" }]` | — | `true` |
| Ferramenta desconhecida | `[{ type: "text", text: "MCP error -32602: Tool <name> not found" }]` | — | `true` |
| Falha inesperada | `[{ type: "text", text: "erro inesperado em <tool>: <mensagem>" }]` | — | `true` |

Em todos os casos o servidor continua atendendo. O texto do sucesso e do erro de domínio é igual,
byte a byte, ao que a ferramenta equivalente do agente devolve para a mesma entrada e o mesmo
estado da base.

## Registro em clientes

Claude Code (escopo local, padrão do `claude mcp add`):

```sh
claude mcp add opspilot -- npm --prefix "/caminho/absoluto/ops-pilot" run --silent mcp
```

Cliente genérico (formato `mcpServers` usado por Claude Desktop e outros):

```json
{
  "mcpServers": {
    "opspilot": {
      "command": "npm",
      "args": ["--prefix", "/caminho/absoluto/ops-pilot", "run", "--silent", "mcp"]
    }
  }
}
```

- `--prefix` faz o script rodar na raiz do projeto. Assim, `.env` e `./data/opspilot.db` são
  resolvidos ali, seja qual for a pasta em que o cliente inicia o processo.
- `--silent` garante que o npm não escreva nada no stdout, em qualquer versão.
- Alternativa: `OPSPILOT_DB` absoluto passado pelo cliente (por exemplo,
  `claude mcp add opspilot -e OPSPILOT_DB=/abs/opspilot.db -- ...`).
- O servidor não precisa de secrets. Não coloque `OPENROUTER_API_KEY` na configuração do cliente.
