# Data Model: Camada de Reflexão

**Feature**: `002-reflection-layer` | **Date**: 2026-11-27

Estende os tipos da feature 001 ([data-model](../001-reasoning-core/data-model.md)). Todos os
schemas são zod; os tipos vêm de `z.infer`.

## Verdict (`src/agents/reflection.ts`)

Saída estruturada do crítico.

| Campo | Tipo | Regras |
|---|---|---|
| `approved` | boolean | obrigatório; ausente ou de outro tipo → falha da chamada (nunca aprovação) |
| `feedback` | string | o que corrigir; vazio numa reprovação → `"Revise a resposta contra as observações."` |

## ReflectionOptions (`src/agents/reflection.ts`)

| Campo | Tipo | Regras |
|---|---|---|
| `model` | modelo de chat | obrigatório; a mesma instância usada pelas estratégias |
| `maxReflections` | inteiro | ≥ 0, padrão `2`; inválido → erro ao criar a camada |
| `now` | `() => number` | relógio da latência; padrão `performance.now` |

## RunResult.reflection (`src/agents/strategy.ts`)

Campo **opcional** acrescentado ao `RunResult` da 001. Só as estratégias refletidas o preenchem.

| Campo | Tipo | Significado |
|---|---|---|
| `approved` | boolean \| null | `true`: a resposta final foi aprovada; `false`: reprovada (esgotou o máximo, ou a regeneração falhou); `null`: não foi avaliada (a base parou por limite ou erro, ou o crítico falhou) |
| `regenerations` | inteiro ≥ 0 | quantas respostas novas foram geradas (≤ `maxReflections`) |

`metrics.llmCalls` = chamadas da base + avaliações + regenerações. `metrics.latencyMs` cobre o
`run` inteiro.

## TraceEvent `critique` (`src/agents/trace.ts`)

| Campo | Tipo | Quem usa |
|---|---|---|
| `text` | string | os dois: feedback do crítico, ou crítica do replanner |
| `remainingSteps` | string[] | replanner: passos restantes; reflexão: `[]` |
| `decision?` | `seguir` \| `ajustar` \| `encerrar` | só o replanner do plan-and-execute (001) |
| `verdict?` | `aprovada` \| `reprovada` | só a reflexão (002) |

Um evento de crítica tem `decision` ou `verdict`, nunca os dois.

## Ciclo de vida de uma execução refletida

```text
run(input)
 └─ base.run(input, options)
     ├─ stoppedBy ≠ answer ─────────────────────────▶ fim: resultado da base, reflection.approved = null
     └─ answer₀
         └─ crítico(answer₀) ──┬─ aprovada ─────────▶ fim: approved = true
                               └─ reprovada
                                   ├─ regenerations = max ─▶ fim: approved = false
                                   └─ regenera → answer₁ → crítico(answer₁) → …
falha no crítico ou na regeneração ─────────────────▶ fim: stoppedBy = error, answer = última gerada
```

Sequência do trace (R8):
`<trace da base … answer₀> → critique(verdict) → (answer₁ → critique(verdict))*`
