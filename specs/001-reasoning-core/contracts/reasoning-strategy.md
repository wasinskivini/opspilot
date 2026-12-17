# Contract: ReasoningStrategy

Interface pública do núcleo, consumida pela arena (e futuramente pela API HTTP). Os tipos são
derivados de schemas zod (`z.infer`).

> **Acrescentado na 010**: `RunOptions` tem `callbacks?`, observadores do LangChain. Toda estratégia, e a reflexão,
> os repassa a todas as suas chamadas ao modelo. Ver
> [010/context.md](../../010-context-metrics/contracts/context.md).

```ts
interface ReasoningStrategy {
  readonly name: string;                 // "react" | "plan-and-execute"
  run(input: string, options?: RunOptions): Promise<RunResult>;
}

interface RunOptions { maxIterations?: number }   // inteiro ≥ 1; padrão 10

interface RunResult {
  answer: string;
  trace: TraceEvent[];
  metrics: Metrics;
  stoppedBy: "answer" | "iteration-limit" | "error";
  error?: string;                        // presente só quando stoppedBy = "error"
}

interface Metrics { llmCalls: number; latencyMs: number }

type TraceEvent =
  | { type: "thought";     text: string }
  | { type: "action";      tool: string; args: Record<string, unknown> }
  | { type: "observation"; tool: string; result?: unknown; error?: string }
  | { type: "plan";        steps: string[] }
  | { type: "critique";    text: string; decision?: "seguir" | "ajustar" | "encerrar";
      remainingSteps: string[] }
  | { type: "answer";      text: string };
```

> **Extensões da feature 002** ([reflection.md](../../002-reflection-layer/contracts/reflection.md)):
> - `RunResult.reflection?: { approved: boolean | null; regenerations: number }`, preenchido só
>   pelas estratégias refletidas (`reflect:*`);
> - `critique.verdict?: "aprovada" | "reprovada"`, nas críticas da reflexão (as do replanner usam
>   `decision`);
> - exceção à garantia 2: numa estratégia refletida, o trace tem um `answer` por tentativa e
>   termina com a crítica da última resposta. `answer` do resultado é o último `answer` do trace.

## Garantias

1. `run` **nunca lança erro** por falha do modelo, de ferramenta ou por limite. A falha vira
   `stoppedBy: "error"` + `error`, e trace e métricas parciais são preservados. Só erros de
   programação (bug) propagam.
2. Toda execução com `stoppedBy: "answer"` termina com exatamente um evento `answer`, o último do
   trace.
3. Toda `action` é seguida pela `observation` correspondente (mesmo `tool`).
4. `metrics.llmCalls` conta todas as chamadas ao modelo, inclusive as que falharam.
5. `latencyMs` vai do início ao fim de `run`, medido com o relógio injetado.

## Limites por estratégia

| Estratégia | Iteração | Teto | Máximo de chamadas ao modelo |
|---|---|---|---|
| `react` | 1 decisão do modelo (+ ferramentas) | `maxIterations` | `maxIterations` |
| `plan-and-execute` | 1 passo executado | `min(8, maxIterations)` passos | `1 + 2 × teto` |

Ao atingir o teto: `stoppedBy: "iteration-limit"`, e `answer` resume o que foi obtido, montado de
forma determinística, sem chamada extra ao modelo. O mesmo vale para `stoppedBy: "error"`. Em
todos os casos o trace termina com um evento `answer` cujo texto é o `answer` do resultado.

## Sequências de trace esperadas

- **ReAct**: `(thought? → (action → observation)+)* → answer`
- **Plan-and-execute**: `plan → (thought? → (action → observation)* → critique)* → answer`

Com chamadas paralelas, cada `action` vem logo seguida da sua `observation` (pareadas pelo id da
chamada).
