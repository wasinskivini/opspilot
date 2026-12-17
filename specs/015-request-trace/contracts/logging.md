# Contract: logs estruturados

`src/obs/`. Decisões em [research.md](../research.md), R6 a R10.

```ts
type Log = (event: LogEvent) => void;                             // o que os módulos recebem
createLogger({ write?, now? }): Log                               // uma linha JSON; o servidor usa esta
textLog(write?: (line: string) => void): Log                      // as linhas de texto de hoje; padrão dos módulos
traceMetadata(event, seq): LogEvent                               // pura: de um evento do trace aos seus metadados
codePositions(error): string[]                                    // pura: até 5 posições do stack, sem a mensagem
withRequestId<T>(id: string, run: () => T): T
```

`src/obs/` não importa nenhuma camada: `traceMetadata` recebe o evento pela forma (`node`, `type` e os campos que usa), sem
importar os tipos do grafo.

## Linha

```json
{"ts":"2026-12-15T18:40:04.523Z","level":"info","event":"trace","requestId":"0b9c…","seq":2,"node":"react","type":"observation","tool":"list_alerts","failed":false,"chars":512}
```

Um objeto por linha, no stderr, com `ts`, `level`, `event` e, dentro de um pedido, `requestId`, nessa ordem, e depois os campos do
acontecimento. Campo sem valor não aparece.

## Acontecimentos

| `event` | `level` | Campos |
|---|---|---|
| `request.start` | info | nenhum |
| `trace` | info | `seq`, `node`, `type` e os da tabela abaixo |
| `request.end` | info; error se `status` ≥ 500 | `status`, `outcome`, `code`, `durationMs`, `conversationId`, `strategy`, `stoppedBy`, `llmCalls`, `promptTokens`, `modelUsed`, `recorded` |
| `request.save_failed` | error | `failure` |
| `router.failed` | warn | `failure` |
| `summary.failed`, `summary.discarded` | warn | `stage` e `failure`; `reason` |
| `recall.failed` | warn | `failure` |
| `learning.saved` | info | `memoryId`, `replaced` |
| `learning.discarded`, `learning.failed` | warn | `reason`; `stage` e `failure` |
| `model.fallback` | warn | `from`, `to`, `failure`, `attempts`, `stage` |
| `model.unavailable` | error | `failure`, `stage` |
| `internal.error`, `server.shutdown_failed` | error | `failure`, `at` (até 5 posições do código) |

`outcome` do `request.end` inclui `rejected`, para 400, 404, 413 e 422, que não têm registro (`recorded: false`). `reason` e
`stage` são valores fixos do código, nunca texto recebido.

## Campos de `trace`, por `type`

| `type` | Campos |
|---|---|
| `route` | `route`, `source`, `failure` |
| `fallback` | `from`, `to`, `failure`, `attempts` |
| `summarize` | `messages`, `promptTokens`, `chars` |
| `plan` | `steps` (quantidade) |
| `action` | `tool`, `chars` (dos argumentos em JSON) |
| `observation` | `tool`, `failed`, `chars` (do resultado em JSON ou do erro) |
| `critique` | `verdict`, `decision`, `remainingSteps` (quantidade), `chars` |
| `thought`, `answer` | `chars` |

`tool` fora de `[A-Za-z0-9_-]{1,64}` sai como `desconhecida`.

## Nunca aparece

Mensagem, resposta, pensamento, plano, crítica, motivo da rota, resumo, argumentos, resultados, fatos, `userId`, corpo do
provedor e mensagem de erro.

## Linhas de texto

`textLog` escreve as linhas dos contratos da 009, 011, 013 e 014, sem mudança, para a arena e os benches. A da 008 passa a
`[ops-pilot] pedido atendido sem memória: <tipo>`, sem a mensagem do erro. A linha de subida do servidor e os erros de
configuração e de uso não passam pelo logger.

## Casos de teste

Toda linha é JSON válido numa linha só, com texto com quebra de linha nos campos; cada tipo de evento com um texto marcado em
todo campo de texto, que não aparece; nome de ferramenta inventado; erro com mensagem de várias linhas que imita um stack;
`requestId` em pedidos simultâneos, no aprendizado e fora de um pedido; escrita que falha não lança; `textLog` contra as linhas
atuais.
