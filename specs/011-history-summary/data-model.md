# Data Model: Resumo do histórico da conversa

## Tabela `conversation_summaries`

Na base de `OPSPILOT_DB`, criada pelo `SqliteConversationStore`. `STRICT`.

| Coluna | Tipo | Regra |
|---|---|---|
| `conversation_id` | `TEXT` | chave primária: no máximo um resumo por conversa |
| `summary` | `TEXT NOT NULL` | `CHECK (length(summary) > 0)` |
| `covered_until` | `INTEGER NOT NULL` | `CHECK (covered_until > 0)`; `messages.id` da última mensagem coberta |
| `updated_at` | `TEXT NOT NULL` | ISO 8601 |

`messages` não muda. Nenhuma linha dela é apagada ou alterada.

## Tipos de domínio (`src/domain/schemas.ts`)

| Tipo | Campos |
|---|---|
| `StoredMessage` | `ConversationMessage` + `id`: inteiro ≥ 1, a posição na base |
| `ConversationSummary` | `summary`: texto não vazio; `coveredUntil`: inteiro ≥ 1; `updatedAt`: ISO 8601 |

## Limites (`src/agents/summary.ts`)

| Constante | Valor | Significado |
|---|---|---|
| `RECENT_MESSAGES` | 8 | nunca são resumidas |
| `SUMMARIZE_EVERY` | 8 | pendentes que justificam refazer |
| `SUMMARIZE_AT_MOST` | 40 | mensagens por resumo |
| `LITERAL_LIMIT` | 16 | máximo de mensagens literais no pedido (fica em `history.ts`, no lugar de `HISTORY_LIMIT`) |
| `SUMMARY_MAX_TOKENS` | 200 | teto padrão, por `estimateTokens`: 800 caracteres. Desde a 012, configurável por `CONTEXT_BUDGET_SUMMARY` |
| `SUMMARY_TIMEOUT_MS` | 15.000 | prazo da chamada |
| `MESSAGE_EXCERPT` | 4.000 | caracteres de cada mensagem no pedido de resumo |

## Divisão das mensagens de uma conversa

```text
1 ............ covered_until | pendentes ............ | 8 recentes
└── no resumo ──────────────┘ └────── não cobertas: vão literais ──┘
```

`pendentes ≥ 8` → as mais antigas, até 40, entram no resumo, e `covered_until` passa a ser o id da última delas.

## Ciclo do resumo

```text
sem resumo ──(16ª mensagem gravada, próximo pedido)──► resumo das 8 primeiras
resumo ──(mais 8 pendentes)──► resumo anterior + pendentes, no lugar do anterior
qualquer falha ──► fica como estava; o próximo pedido tenta de novo
```

Invariante: `covered_until` de uma conversa nunca diminui.

## Evento `summarize` (`src/agents/summary.ts`)

| Campo | Tipo | Conteúdo |
|---|---|---|
| `type` | `"summarize"` | |
| `messages` | inteiro de 1 a 40 | mensagens incorporadas neste resumo |
| `summary` | texto não vazio | o resumo inteiro, já cortado |
| `promptTokens` | inteiro ≥ 1 ou `null` | uso informado pelo provedor para esta chamada |

## `ChatResponse` (`src/http/schemas.ts`)

| Campo | Mudança |
|---|---|
| `trace` | cada item é `summarize` ou um `TraceEvent`; `summarize` só aparece na primeira posição |
| `metrics.historyMessages` | de 0 a 16 (era 0 a 12) |

`TraceEvent`, `RunResult` e `Metrics` não mudam.
