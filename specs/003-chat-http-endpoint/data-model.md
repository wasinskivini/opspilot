# Data Model: Endpoint HTTP de Chat

**Feature**: `003-chat-http-endpoint` | **Date**: 2026-12-01

Estende os tipos das features 001 ([data-model](../001-reasoning-core/data-model.md)) e 002
([data-model](../002-reflection-layer/data-model.md)). Todos os schemas são zod e os tipos vêm de
`z.infer`. Nenhuma tabela nem arquivo de dados novo: o endpoint usa as bases da 001.

## ChatRequest (`src/http/schemas.ts`)

Corpo do `POST /chat`. Objeto **estrito**: campos desconhecidos são erro.

| Campo | Tipo | Regras | Padrão |
|---|---|---|---|
| `message` | string | obrigatório; aparado (trim); 1 a 4.000 caracteres | — |
| `strategy` | string | opcional; aparado; não vazio; `null` é inválido | `"react"` |
| `reflect` | boolean | opcional | `false` |

A existência da estratégia **não** é conferida aqui: um nome bem formado mas ausente do catálogo
passa no schema e vira 422 na resolução (FR-009).

## ChatResponse (`src/http/schemas.ts`)

É o `RunResult` da 001/002, reexportado. Validado antes de cada resposta 200.

| Campo | Tipo | Presença |
|---|---|---|
| `answer` | string | sempre; resposta parcial quando `stoppedBy ≠ "answer"` |
| `trace` | `TraceEvent[]` | sempre |
| `metrics` | `{ llmCalls: int ≥ 0, latencyMs: number ≥ 0 }` | sempre |
| `stoppedBy` | `"answer" \| "iteration-limit" \| "error"` | sempre |
| `error` | string | só quando `stoppedBy = "error"` |
| `reflection` | `{ approved: boolean \| null, regenerations: int ≥ 0 }` | só quando `reflect: true` |

## ErrorBody (`src/http/schemas.ts`)

Formato único de todas as respostas de erro: `{ error: { code, message, ...detalhes } }`, com
uma união discriminada por `code`. `message` é sempre em português e nunca traz pilha de chamadas
nem segredos.

| `code` | Status | Detalhes |
|---|---|---|
| `INVALID_BODY` | 400 | `issues: Array<{ path: string, message: string }>` (pelo menos 1; `path` `""` = o corpo inteiro) |
| `PAYLOAD_TOO_LARGE` | 413 | — |
| `UNKNOWN_STRATEGY` | 422 | `strategy: string` (como recebido), `validStrategies: string[]` |
| `NOT_FOUND` | 404 | — |
| `TIMEOUT` | 504 | `timeoutSeconds: number` |
| `INTERNAL` | 500 | — |

## Erros de domínio novos (`src/domain/errors.ts`)

Subclasses de `DomainError` (constituição IV). Não conhecem status HTTP.

| Classe | `code` | Dados |
|---|---|---|
| `UnknownStrategyError` | `UNKNOWN_STRATEGY` | `strategy`, `validStrategies`; a mensagem sugere `reflect: true` quando o nome começa com `reflect:` |
| `ExecutionTimeoutError` | `TIMEOUT` | `timeoutMs` |

`InvalidBodyError` (com as `issues`) é da camada HTTP (`src/http/errors.ts`), não do domínio:
validação de entrada é erro de protocolo (constituição III).

## RunOptions.signal (`src/agents/strategy.ts`)

Campo **opcional** acrescentado ao `RunOptions` da 001.

| Campo | Tipo | Regras |
|---|---|---|
| `maxIterations` | inteiro ≥ 1 | inalterado; padrão 10 |
| `signal` | `AbortSignal` | opcional; quando abortado, nenhuma nova chamada ao modelo nem ação nas ferramentas começa |

Execução interrompida: o resultado tem `stoppedBy = "error"` e `error = "execução interrompida"`,
com resposta parcial determinística (`finishRun`). O `run` não lança. Sem `signal`, o
comportamento é o da 001/002.

## Catálogo (`src/agents/index.ts`)

| Elemento | Forma | Observação |
|---|---|---|
| `StrategyFactory` | `(deps: StrategyDeps) => ReasoningStrategy` | — |
| `StrategyCatalog` | `Readonly<Record<string, StrategyFactory>>` | nomes exatos, diferenciam maiúsculas |
| `STRATEGIES` | `{ react, "plan-and-execute" }` | o catálogo real |
| `DEFAULT_STRATEGY` | `"react"` | — |
| `resolveStrategy(catalog, name, { reflect }, deps)` | → `ReasoningStrategy` | `@throws UnknownStrategyError`; `reflect: true` aplica `withReflection(s, { model: deps.model })` |

Relações:
- HTTP: `ChatRequest.strategy` + `ChatRequest.reflect` → `resolveStrategy`.
- Arena: aceita `n` e `reflect:n` para cada `n` do catálogo, nessa ordem, o que dá os mesmos 4
  nomes de hoje.

## ChatAppOptions (`src/http/server.ts`)

| Campo | Tipo | Padrão |
|---|---|---|
| `catalog` | `StrategyCatalog` | `STRATEGIES` |
| `deps` | `StrategyDeps` (modelo + ferramentas) | obrigatório |
| `timeoutMs` | inteiro ≥ 1 | `180_000` |

## ServerEnv (`src/config/env.ts`)

| Variável | Regras | Padrão |
|---|---|---|
| `PORT` | inteiro de 1 a 65535 | `3000` |
| `HOST` | texto não vazio | `127.0.0.1` |

## Ciclo de vida de um pedido

```text
recebido
  ├─ corpo ilegível / grande demais ─────────────→ 400 / 413   (nada executa)
  ├─ ChatRequest inválido ───────────────────────→ 400         (nada executa)
  ├─ estratégia fora do catálogo ────────────────→ 422         (nada executa)
  └─ executando (AbortController + prazo)
        ├─ run termina (answer | iteration-limit | error) → 200 ChatResponse
        ├─ prazo esgota → abort → 504                          (execução interrompida)
        ├─ cliente desconecta → abort → (nada a enviar)        (execução interrompida)
        └─ exceção inesperada / resposta fora do contrato → 500
```
