# Contract: Catálogo de estratégias e interrupção

Delta sobre o contrato `ReasoningStrategy` da 001
([reasoning-strategy.md](../../001-reasoning-core/contracts/reasoning-strategy.md)) e sobre
`withReflection` da 002 ([reflection.md](../../002-reflection-layer/contracts/reflection.md)).
Tipos em [data-model.md](../data-model.md).

> **Mudado na 013**: o `/chat` não usa mais `STRATEGIES`, que continua sendo o catálogo da arena e do bench. Ele usa as rotas
> de `ROUTES` (`src/graph/routes.ts`): `react`, `plan-and-execute` e `reflection` (o react com a reflexão). O prazo e o
> `signal` valem como aqui: [production-graph.md](../../013-unified-graph/contracts/production-graph.md).

## Catálogo (`src/agents/index.ts`)

```ts
type StrategyFactory = (deps: StrategyDeps) => ReasoningStrategy;
type StrategyCatalog = Readonly<Record<string, StrategyFactory>>;

const STRATEGIES: StrategyCatalog;          // { react, "plan-and-execute" }
const DEFAULT_STRATEGY = "react";

/** @throws UnknownStrategyError (nome ausente do catálogo; inclui nomes `reflect:*`) */
function resolveStrategy(
  catalog: StrategyCatalog,
  name: string,
  options: { reflect: boolean },
  deps: StrategyDeps,
): ReasoningStrategy;
```

### Garantias

1. Os nomes são exatos e diferenciam maiúsculas.
2. `reflect: true` devolve `withReflection(catalog[name](deps), { model: deps.model })`, que se
   chama `reflect:<name>`. `reflect: false` devolve a estratégia sem decorador.
3. `resolveStrategy` não executa nada: só cria a estratégia. Um nome inválido lança antes de
   qualquer chamada ao modelo.
4. Registrar uma fábrica em `STRATEGIES` a torna disponível no `POST /chat` (com e sem reflexão)
   e na arena (`n` e `reflect:n`), sem outra mudança.

## Arena (delta sobre [001 cli.md](../../001-reasoning-core/contracts/cli.md) e [002 cli.md](../../002-reflection-layer/contracts/cli.md))

- A arena não tem mais registro próprio. Para cada `n` do catálogo, aceita `n` e depois
  `reflect:n`. Hoje, `STRATEGY_NAMES` = `react, plan-and-execute, reflect:react,
  reflect:plan-and-execute`, igual ao atual.
- Flags, saída, resumo e exit codes não mudam.

## `RunOptions.signal` (delta na 001)

```ts
interface RunOptions {
  maxIterations?: number;  // inalterado
  signal?: AbortSignal;    // NOVO, opcional
}
```

### Garantias acrescentadas

1. **Sem `signal`**, o comportamento é idêntico ao da 001 e da 002.
2. **Com `signal` abortado**, nenhuma chamada ao modelo nem ação nas ferramentas começa depois do
   aborto. Uma chamada ao modelo em curso é cancelada quando o modelo suporta cancelamento (o
   `ChatOpenAI` suporta); se não suportar, o resultado dela é descartado.
3. **O `run` não lança por interrupção.** O resultado tem `stoppedBy: "error"`, `error:
   "execução interrompida"`, resposta parcial determinística e o trace até o ponto da
   interrupção. As chamadas que começaram contam em `metrics.llmCalls`.
4. **Reflexão**: o sinal vai para a base. Se a base for interrompida, vale a garantia 3 da 002
   (o resultado é o da base, sem avaliação). Se o aborto vier durante a reflexão, não começa nova
   crítica nem regeneração, e o resultado tem `stoppedBy: "error"`, `error: "execução
   interrompida"` e a última resposta gerada.

## Prazo (`src/agents/deadline.ts`)

```ts
const CHAT_TIMEOUT_MS = 180_000;

/**
 * Executa `run` com um prazo. Ao esgotar, aborta o sinal passado a `run` e rejeita com
 * ExecutionTimeoutError. Se `signal` (externo) abortar antes, aborta também e rejeita com o
 * motivo dele. O timer é sempre limpo.
 */
function runWithDeadline<T>(
  run: (signal: AbortSignal) => Promise<T>,
  options: { timeoutMs: number; signal?: AbortSignal },
): Promise<T>;
```
