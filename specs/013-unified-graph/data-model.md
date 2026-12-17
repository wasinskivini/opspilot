# Data Model: Grafo unificado com roteador de estratégia

Nada é guardado de novo: as tabelas não mudam. Tudo abaixo vive no pedido.

## `Route` (catálogo, `src/graph/routes.ts`)

| Campo | Tipo | Regra |
|---|---|---|
| `create` | `(deps: StrategyDeps) => ReasoningStrategy` | a fábrica da estratégia |
| `when` | string não vazia | uma linha da tabela do roteador: quando usar a rota |
| `reflects` | boolean, opcional | `true` quando a estratégia já passa pela reflexão; `reflect: true` não a envolve de novo |

`RouteCatalog = Readonly<Record<string, Route>>`. `ROUTES` tem `react`, `plan-and-execute` e `reflection`, nessa ordem; a ordem é a
da tabela. Nomes exatos, como os do catálogo de estratégias. `DEFAULT_ROUTE = "react"`.

## `RouteDecision` (saída do nó `roteador`)

| Campo | Tipo | Regra |
|---|---|---|
| `route` | nome de uma rota do catálogo | a rota efetiva |
| `reason` | string, 1 a 200 caracteres | do roteador; fixo para `client` e `fallback` |
| `source` | `"router"` \| `"client"` \| `"fallback"` | quem escolheu |
| `failure` | string, só com `fallback` | tipo da falha (`failureType`), nunca a mensagem |

Motivos fixos: `client` → "pedida no campo strategy"; `fallback` → "rota padrão: o roteador falhou".

## `RouterOutput` (saída estruturada do modelo)

`{ route: enum dos nomes do catálogo, reason: string }`, ferramenta `route`. Rota fora do enum, motivo vazio ou formato inválido
viram `fallback`.

## `RouteEvent` (novo evento do trace do `/chat`)

`{ type: "route", route, reason, source, failure? }`, com os campos de `RouteDecision`. Exatamente um por pedido concluído.

## `ChatTraceEvent`

Um evento de `TraceEvent` (001/002), `SummarizeEvent` (011) ou `RouteEvent`, mais `node: string` (não vazio). Valores de `node`:

| `node` | Eventos |
|---|---|
| `contexto` | `summarize` |
| `roteador` | `route` |
| nome da rota (`react`, `plan-and-execute`, `reflection`) | os eventos da estratégia, menos o último `answer` |
| `resposta` | o último `answer`, mesmo com a crítica que o aprovou depois dele |

Ordem no trace: `summarize` (quando há), `route` e os eventos da estratégia, na ordem dela. Schemas e `attributeNodes` em
`src/graph/trace.ts`.

## Estado do grafo (`ProductionState`)

| Campo | Preenchido por | Conteúdo |
|---|---|---|
| `request` | entrada | mensagem, `conversationId`, `userId`, `reflect`, `override` |
| `built` | `contexto` | o `BuildContext` (012), o evento `summarize` e a conversa carregada |
| `decision` | `roteador` | `RouteDecision`, chamadas e tempo do roteador |
| `outcome` | nó da rota | o `RunResult` da estratégia |
| `result` | `resposta` | o `ChatResult` devolvido por `runChat` |

Nenhum campo tem o nome de um nó (research R2).

## `ChatResponse` (delta)

- `strategy`: a rota efetiva (novo).
- `trace`: `ChatTraceEvent[]`.
- `metrics.llmCalls` e `metrics.latencyMs`: somam o roteador. `promptTokens` e `contextBreakdown` também o incluem.

## Constantes

| Nome | Valor | Onde |
|---|---|---|
| `ROUTER_TIMEOUT_MS` | 10.000 | `src/graph/router.ts` |
| `REASON_MAX` | 200 caracteres | `src/graph/router.ts` |
| `DEFAULT_ROUTE` | `react` | `src/graph/routes.ts` |
