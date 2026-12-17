# Data Model: Orçamento de contexto por seção

Nada é gravado. A base não muda.

## `ContextBudget` (`src/context/context-builder.ts`)

Objeto estrito, em tokens estimados.

| Campo | Tipo | Padrão | Variável |
|---|---|---|---|
| `summary` | inteiro ≥ 0 | 200 | `CONTEXT_BUDGET_SUMMARY` |
| `history` | inteiro ≥ 0 | 1.200 | `CONTEXT_BUDGET_HISTORY` |
| `memories` | inteiro ≥ 0 | 300 | `CONTEXT_BUDGET_MEMORIES` |

`DEFAULT_CONTEXT_BUDGET` traz os padrões. Zero remove a seção. Na montagem, `summary` não corta nada; acima de zero, ele é o
teto do resumo guardado (`summaryCap` e `createSummarizer({ maxTokens })`, em `src/agents/summary.ts`), e o prompt do resumo
pede 3/4 dele. Em zero, o resumo é guardado com o padrão de 200.

## `BuildInput` (entrada)

| Campo | Tipo | Origem |
|---|---|---|
| `summary` | texto ou `null` | `summarizer.refresh` (011) |
| `messages` | `ConversationMessage[]`, da mais antiga para a mais nova | `summarizer.refresh` (011) |
| `facts` | `RecalledMemory[]`, com `score` | `recallOrNothing` (008) |
| `message` | texto | o pedido |

## `BuildContext` (saída)

| Campo | Tipo | Conteúdo |
|---|---|---|
| `text` | texto | o que a estratégia recebe |
| `memories`, `history`, `message` | texto | as partes de `text`, para a medição. `history` inclui o resumo |
| `breakdown` | `summary`, `history` e `memories` → `SectionUsage` | o uso de cada seção |

Invariante: `memories + history + message === text`.

### `SectionUsage`

| Campo | Tipo | Conteúdo |
|---|---|---|
| `budget` | inteiro ≥ 0 | o teto |
| `tokens` | inteiro ≥ 0 | conteúdo que ficou, sem rótulos nem regras |
| `sent` | inteiro ≥ 0 | itens que ficaram, inclusive o cortado em parte |
| `cut` | inteiro ≥ 0 | itens cortados, no todo ou em parte |

## `ContextCuts`

Objeto estrito, tirado do `breakdown` por `cutsOf`.

| Campo | Tipo | Conteúdo |
|---|---|---|
| `messages` | inteiro ≥ 0 | mensagens cortadas, no todo ou em parte |
| `memories` | inteiro ≥ 0 | fatos que ficaram de fora |
| `summary` | booleano | o resumo ficou de fora, por teto zero |

## `ChatResponse.metrics` (`src/http/schemas.ts`)

| Campo | Mudança |
|---|---|
| `contextCuts` | novo, `ContextCuts`, sempre presente |
| `historyMessages` | mesma faixa, de 0 a 16; passa a contar depois dos cortes |
| `contextBreakdown` | mesma forma; mede o texto já cortado |

`Metrics`, `RunResult` e `RunOptions` não mudam.

## Mudanças em tipos existentes

- `ChatContext.budget: ContextBudget`, obrigatório (`src/agents/conversation.ts`).
- `recallOrNothing` devolve `RecalledMemory[]` em vez de `Memory[]`. O valor já era esse.
