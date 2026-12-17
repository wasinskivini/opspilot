# Data Model: Medição de contexto

Nada é gravado. Todos os tipos vivem durante um pedido.

## `ContextBreakdown` (`src/context/tokens.ts`)

Objeto estrito com seis inteiros ≥ 0, na ordem de `CONTEXT_SOURCES`:
`instructions`, `tools`, `history`, `memories`, `message`, `execution`. O significado de cada um está na tabela da
FR-005 em [spec.md](./spec.md).

## `ChatResponse.metrics` (`src/http/schemas.ts`)

| Campo | Tipo | Origem |
|---|---|---|
| `llmCalls`, `latencyMs` | sem mudança | estratégia |
| `historyMessages` | sem mudança | `runChat` (007) |
| `promptTokens` | inteiro ≥ 1 ou `null` | medidor |
| `contextBreakdown` | `ContextBreakdown` | medidor |

`Metrics` e `RunResult` (`src/agents/strategy.ts`) não mudam.

## `RunOptions.callbacks` (`src/agents/strategy.ts`)

Lista opcional de callbacks do LangChain. Toda estratégia, e a reflexão, a repassa a todas as suas chamadas ao
modelo.

## `ChatContext.tools` (`src/agents/conversation.ts`)

As ferramentas entregues à estratégia nesse pedido, inclusive a de memória. Obrigatório. Só serve para reconhecer a
lista delas nos prompts.

## `ContextParts` (`src/agents/context-meter.ts`)

O que o medidor precisa saber do pedido:

| Campo | Conteúdo |
|---|---|
| `composed` | o texto exato entregue à estratégia: `memories + history + message` |
| `memories` | o trecho inicial de `composeWithMemories`, ou vazio |
| `history` | o trecho inicial de `composeInput`, ou vazio |
| `message` | a mensagem atual |
| `toolList` | `describeTools(tools)` |

Invariante: `memories + history + message === composed`.

## Estado do medidor

```text
início da chamada → aberta (textos já separados e estimados)
   ├─ resposta  → soma as fontes; guarda o uso, ou marca como não informado
   └─ erro      → descartada
```

`total()` devolve:

- `contextBreakdown`: a soma das chamadas respondidas; zeros se não houver nenhuma;
- `promptTokens`: a soma do uso se houver pelo menos uma respondida e todas tiverem informado; senão `null`.
