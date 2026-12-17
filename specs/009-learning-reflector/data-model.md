# Data Model: Refletor de aprendizado

Feature: [spec.md](./spec.md) · Decisões: [research.md](./research.md)

A base não muda: os fatos aprendidos são registros comuns da tabela `memories` (008).

## Learning (`src/agents/learning.ts`)

Saída do modelo, validada e nunca gravada:

| Campo | Tipo | Regras |
|---|---|---|
| `hasLearning` | booleano | `false` → nada acontece, mesmo com `fact` preenchido |
| `fact` | texto | com `hasLearning`, tem de passar em `Fact` (008): aparado, 1 a 500 caracteres |

## Estados de um aprendizado

```text
resposta 200 entregue, com userId
  → analisando ─┬─ hasLearning false ───────────────→ fim, sem log
                ├─ resultado ou fato inválido ──────→ descartado
                ├─ hasSecret ───────────────────────→ descartado
                ├─ erro ou 30 s ────────────────────→ falhou
                └─ aprovado → espera o anterior da mesma pessoa → gravando ─┬→ gravado
                                                                            └→ falhou
```

Encerramento do servidor: até 5 s para os que estão em curso; depois, `falhou`.

## Constantes

| Nome | Valor | Arquivo |
|---|---|---|
| `LEARNING_TIMEOUT_MS` | 30.000 | `src/agents/learning.ts` |
| `DRAIN_TIMEOUT_MS` | 5.000 | `src/agents/learning.ts` |

## Mudanças em tipos existentes

| Tipo | Arquivo | Mudança |
|---|---|---|
| `MemoryStore.remember` | `src/memory/memory-store.ts` | `+ options?: { signal?: AbortSignal }`: abortado, não grava |
| `ChatAppOptions` | `src/http/server.ts` | `+ learner: Learner`, obrigatório |
| `createMemoryTools` | `src/agents/memory-tools.ts` | devolve só `forget_preference` |

`ChatRequest`, `ChatResponse` e os erros não mudam.
