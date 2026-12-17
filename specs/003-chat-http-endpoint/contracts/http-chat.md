# Contract: `POST /chat`

> **Mudado na 015**: toda resposta, de sucesso ou de erro, traz `requestId` no corpo e em `X-Request-Id`, e
> `GET /requests/:id` devolve o registro do pedido. O 404 de rota inexistente cita as duas rotas, e o erro original de um 500 não vai
> mais para o stderr, só o tipo e a posição: [delta](../../015-request-trace/contracts/http.md).

> Estendido pela feature 007 (`conversationId`, `metrics.historyMessages`, 404 de conversa):
> [delta](../../007-persistent-conversation/contracts/http-chat.md).

> **Mudado na 013**: `strategy` é opcional e sem padrão. Ausente, um roteador escolhe a rota, com uma chamada a mais ao
> modelo; os nomes aceitos são as rotas `react`, `plan-and-execute` e `reflection`. A resposta 200 ganha `strategy`, o evento
> `route` e `node` em todo evento do trace: [delta](../../013-unified-graph/contracts/http-chat.md).

> **Mudado na 014**: sem nenhum modelo que responda, o pedido termina em 503 `MODEL_UNAVAILABLE`, e não mais num 200 com
> `stoppedBy: "error"`. A resposta 200 ganha `metrics.modelUsed` e, numa troca de modelo, o evento `fallback`:
> [delta](../../014-model-fallback/contracts/http-chat.md).

Interface HTTP do OpsPilot. Tipos em [data-model.md](../data-model.md). O formato do trace é o
da 001 ([reasoning-strategy.md](../../001-reasoning-core/contracts/reasoning-strategy.md)) e da
002 ([reflection.md](../../002-reflection-layer/contracts/reflection.md)).

## Servidor

```text
npm run dev -- [--store json|memory|mysql]     # padrão: json (data/db.json)
PORT=3000 HOST=127.0.0.1                         # variáveis opcionais (.env)
```

- Antes de escutar, o servidor valida `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `PORT`, `HOST`,
  `--store` e a base (e o MySQL, com `--store mysql`).
- Se algo falhar, escreve no `stderr` o que falta (nome da variável, nunca o valor; ou "rode npm
  run seed") e sai com código 2.
- No ar, imprime `OpsPilot ouvindo em http://HOST:PORT (store: …)`.
- A base não volta ao seed entre pedidos.

## Pedido

```http
POST /chat
Content-Type: application/json

{ "message": "Quais alertas estão disparando agora?", "strategy": "react", "reflect": false }
```

| Campo | Obrigatório | Regras |
|---|---|---|
| `message` | sim | texto; aparado; 1 a 4.000 caracteres |
| `strategy` | não | texto não vazio; nome exato do catálogo (`react`, `plan-and-execute`); padrão `react` |
| `reflect` | não | booleano; padrão `false` |

Outros campos → 400. Corpo acima de 100 kb → 413.

## Respostas

### 200: execução terminou

Vale também para a resposta parcial (`stoppedBy` igual a `iteration-limit` ou `error`).

```json
{
  "answer": "Há 3 alertas disparando: ALT-001, ALT-002 e ALT-003.",
  "trace": [
    { "type": "thought", "text": "Vou listar os alertas disparando." },
    { "type": "action", "tool": "list_alerts", "args": { "status": "firing" } },
    { "type": "observation", "tool": "list_alerts", "result": { "alerts": ["…"] } },
    { "type": "answer", "text": "Há 3 alertas disparando: ALT-001, ALT-002 e ALT-003." }
  ],
  "metrics": { "llmCalls": 2, "latencyMs": 1834.2 },
  "stoppedBy": "answer"
}
```

- Com `reflect: true`, o trace traz as críticas `{ "type": "critique", "verdict": "aprovada" |
  "reprovada", … }` e o corpo ganha `"reflection": { "approved": true, "regenerations": 0 }`.
- Com `stoppedBy: "error"`, o corpo ganha `"error": "<mensagem>"`.

### 400: corpo inválido

```json
{
  "error": {
    "code": "INVALID_BODY",
    "message": "Corpo do pedido inválido.",
    "issues": [
      { "path": "message", "message": "não pode ser vazia" },
      { "path": "stratgy", "message": "campo desconhecido" }
    ]
  }
}
```

| Causa | `issues` |
|---|---|
| `message` ausente / não texto | `{ path: "message", message: "obrigatória (texto)" }` |
| `message` vazia ou só espaços | `{ path: "message", message: "não pode ser vazia" }` |
| `message` > 4.000 caracteres | `{ path: "message", message: "até 4000 caracteres" }` |
| `strategy` não texto, `null` ou vazia | `{ path: "strategy", … }` |
| `reflect` não booleano | `{ path: "reflect", message: "deve ser booleano (true ou false)" }` |
| campo desconhecido `x` | `{ path: "x", message: "campo desconhecido" }` (um por campo) |
| corpo não é objeto JSON / Content-Type não JSON | `{ path: "", message: "o corpo deve ser um objeto JSON (Content-Type: application/json)" }` |
| JSON malformado | `{ path: "", message: "JSON malformado" }` |

Várias causas no mesmo pedido geram várias issues.

### 413: corpo grande demais

```json
{ "error": { "code": "PAYLOAD_TOO_LARGE", "message": "Corpo do pedido acima de 100 kb." } }
```

### 422: estratégia desconhecida

```json
{
  "error": {
    "code": "UNKNOWN_STRATEGY",
    "message": "Estratégia 'reflect:react' desconhecida. Para reflexão, use \"reflect\": true. Válidas: react, plan-and-execute",
    "strategy": "reflect:react",
    "validStrategies": ["react", "plan-and-execute"]
  }
}
```

A dica sobre `reflect: true` só aparece quando o nome começa com `reflect:`.

### 504: tempo esgotado

```json
{ "error": { "code": "TIMEOUT", "message": "A execução passou de 180 s e foi interrompida.", "timeoutSeconds": 180 } }
```

### 404: rota inexistente

```json
{ "error": { "code": "NOT_FOUND", "message": "Rota GET /chat não existe. Use POST /chat." } }
```

### 500: falha inesperada

```json
{ "error": { "code": "INTERNAL", "message": "Erro interno. Tente de novo." } }
```

## Garantias

1. **400, 413, 422 e 404 não executam nada**: nenhuma estratégia roda, nenhuma chamada ao modelo
   é feita e a base não muda.
2. **Todo corpo é validado antes de sair**: 200 contra `ChatResponse`, erros contra `ErrorBody`.
   Um resultado fora do contrato vira 500.
3. **Prazo único de 180 s** por pedido, cobrindo a estratégia e a reflexão. Ao esgotar, o
   cliente recebe 504 e a execução é interrompida: nenhuma nova chamada ao modelo nem ação nas
   ferramentas começa. Ações já gravadas permanecem.
4. **Cliente desconectado** = mesma interrupção, sem resposta a enviar.
5. **O servidor segue no ar** depois de qualquer erro.
6. **500 não vaza detalhes**: pilha de chamadas e mensagem original vão só para o `stderr` do
   servidor.
7. **Pedidos independentes** (substituída pela 007: há histórico quando o pedido traz
   `conversationId`): sem histórico entre pedidos e sem streaming. Pedidos simultâneos
   rodam em paralelo sobre a mesma base.
