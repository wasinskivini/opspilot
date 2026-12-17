# Quickstart: validar o servidor MCP

Feature: [spec.md](./spec.md) · Contrato: [contracts/mcp-server.md](./contracts/mcp-server.md)

## Pré-requisitos

- Node 22 LTS e `npm install` feito (traz `@modelcontextprotocol/sdk`).
- Nenhuma chave necessária: o servidor MCP não usa o OpenRouter.

## 1. Gates automáticos

```sh
npm run typecheck
npm test
```

O esperado é tudo verde. Os testes novos ficam em `src/mcp/` e cobrem: a lista com as 3
ferramentas, uma chamada de sucesso de cada, erros de domínio, entrada inválida, paridade com o
agente, a pureza do stdout num processo real, a base inválida (exit 2) e a varredura estática sem
`console.*`. Nenhum deles usa rede nem `data/`.

## 2. Handshake e lista de ferramentas na mão (base descartável)

Na raiz do projeto:

```sh
{ printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"0"}}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_alerts","arguments":{"status":"firing"}}}'; sleep 3; } \
  | OPSPILOT_DB=:memory: npm run --silent mcp 2>/dev/null
```

O esperado são 3 linhas JSON, e nada além delas:
- `id: 1`: `serverInfo.name` = `opspilot`, com a versão do `package.json`;
- `id: 2`: `list_alerts`, `open_incident`, `resolve_incident`;
- `id: 3`: `structuredContent.alerts` com os 3 alertas `firing` do seed.

Sem o `2>/dev/null`, a linha `opspilot MCP pronto (...)` e o `ExperimentalWarning` do SQLite
aparecem, e devem aparecer só no stderr.

## 3. Erros sem derrubar o servidor

Mesma sessão do passo 2, trocando a última chamada por:

- `open_incident` com `service: "pagamentos"`: `isError: true`, texto com `SERVICE_NOT_FOUND`
  e a lista dos serviços;
- `resolve_incident` com `id: "123"`: `isError: true`, `Input validation error`;
- uma chamada válida logo depois: responde normalmente.

## 4. Falhas de inicialização

```sh
npm run --silent mcp -- --store memory; echo "exit=$?"     # stderr: argumento inesperado; exit=2
echo lixo > /tmp/nao-sqlite.db
OPSPILOT_DB=/tmp/nao-sqlite.db npm run --silent mcp; echo "exit=$?"   # stderr: não é uma base SQLite; exit=2
```

Nos dois casos, nada no stdout.

## 5. Num cliente real (Claude Code)

```sh
claude mcp add opspilot -- npm --prefix "$(pwd)" run --silent mcp
claude mcp list
```

O esperado é `opspilot` conectado. Numa sessão do Claude Code, peça "quais alertas estão
disparando no opspilot?" e depois "abre um incidente high para o checkout-api". Em seguida, com
`npm run dev`, pergunte pelo chat HTTP o que está aberto: o incidente aparece (SC-006). Para
remover: `claude mcp remove opspilot`.
