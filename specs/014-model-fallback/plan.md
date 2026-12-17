# Implementation Plan: Resiliência do modelo: nova tentativa e modelo de reserva

**Branch**: `014-model-fallback` | **Date**: 2026-12-15 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/014-model-fallback/spec.md`

## Summary

A fábrica do modelo (`src/agents/model.ts`) passa a entregar um `ChatOpenAI` com um `fetch` resiliente
(`src/agents/model-resilience.ts`): até 2 tentativas no principal para falhas passageiras, com 500 ms entre elas, e depois até 2
no modelo de reserva (`OPENROUTER_MODEL_FALLBACK`), reenviando o mesmo corpo com outro `model`. O estado de cada pedido fica
numa sessão (`AsyncLocalStorage`) aberta pelo grafo do `/chat`: depois da primeira troca, o resto do pedido vai direto para a
reserva. O trace ganha o evento `fallback`, as métricas ganham `modelUsed`, e um pedido sem nenhum modelo termina em 503
`MODEL_UNAVAILABLE`, com os nomes das ferramentas já executadas.

O pedido citava `withRetry` e `withFallbacks`. Medido sem rede, os dois devolvem um `Runnable` sem `bindTools` e sem
`withStructuredOutput`, que as estratégias, o roteador e o refletor chamam no modelo, e `withFallbacks` troca a cada chamada,
contra a clarificação. A troca no `fetch` mantém o mesmo `ChatOpenAI` para todos, com o mesmo corpo, e foi validada num
protótipo com o react e a reflexão reais (research R1). A medição também mostrou que hoje um 503 gera 7 chamadas HTTP em 100 s,
por repetições do próprio LangChain, que esta feature desliga (R2).

## Technical Context

**Language/Version**: TypeScript ESM `strict`, Node.js 22 LTS

**Primary Dependencies**: as atuais. `@langchain/openai` 1.8.5 (`ChatOpenAI` com `configuration.fetch` e `maxRetries: 0`),
`node:async_hooks` (`AsyncLocalStorage`, embutido), zod 4.6.7. Nenhuma nova

**Storage**: nenhuma mudança

**Testing**: `node:test` via tsx. `classifyAttempt` pura; `resilientFetch` com `fetch` falso, `sleep` e log injetados; o
`ChatOpenAI` real sobre `fetch` falso para contar os pedidos HTTP; grafo e servidor com uma sessão falsa e com o caminho
completo

**Target Platform**: servidor Node local (macOS arm64)

**Project Type**: serviço HTTP com agente

**Performance Goals**: com o principal fora do ar, troca para a reserva em até 1 s além do tempo das 2 tentativas; com os dois
falhando rápido, 503 em até 5 s (SC-003); o roteador decide pela reserva dentro dos seus 10 s (SC-005)

**Constraints**: estratégias, roteador, resumo, aprendizado, arena, benches (salvo a ligação da sessão no `summary-bench`) e
MCP sem mudança de código; com o principal
saudável, mesmo corpo enviado e mesmo trace (FR-015); `npm test` sem rede; nenhum texto do modelo ou da conversa no stderr, no
trace ou no 503

**Scale/Scope**: 1 módulo novo (`src/agents/model-resilience.ts`), mudanças em 10 arquivos de produção e 1 variável de ambiente

Sem NEEDS CLARIFICATION.

## Constitution Check

| Princípio | Antes da pesquisa | Depois do desenho |
|---|---|---|
| I. Agent-First | ✅ a resiliência serve ao agente | ✅ a sessão acompanha o grafo do `/chat`; a troca é visível no trace, por etapa |
| II. Camadas | ✅ | ✅ a resiliência fica na fábrica (borda de rede da camada do agente); o grafo lança o erro de domínio; o servidor só o traduz em 503; `src/context/` e o store não mudam |
| III. Validação na fronteira | ✅ | ✅ `OPENROUTER_MODEL_FALLBACK` validada com zod na carga do ambiente; `ChatResponse` com `modelUsed` e o evento `fallback`; `ErrorBody` com `MODEL_UNAVAILABLE` |
| IV. Erros de domínio | ✅ | ✅ `ModelUnavailableError` em `src/domain/errors.ts`, traduzido em 503 só na borda HTTP |
| V. Test-First | ✅ | ✅ cada parte nasce com teste sem LLM real; a verificação com o modelo real fica para tarefa com confirmação |
| VI. Funções puras | ✅ | ✅ `classifyAttempt` é pura; `fetch`, espera, log e prazo são injetados; o estado por pedido fica no `AsyncLocalStorage`, aberto por um objeto injetado no grafo (`ModelSessions`), e não numa variável global |
| VII. Sem secrets | ✅ | ✅ a variável nova é um id de modelo; o log e o 503 trazem só ids, etapa e tipo; nenhum passo lê o `.env` |

**Resultado**: aprovado nas duas avaliações, sem exceções.

## Project Structure

### Documentation (this feature)

```text
specs/014-model-fallback/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── model-resilience.md   # fábrica, fetch resiliente, sessão, log, casos de teste
│   ├── http-chat.md          # delta da 013: modelUsed, evento fallback, 503 MODEL_UNAVAILABLE
│   └── configuration.md      # OPENROUTER_MODEL_FALLBACK
├── checklists/requirements.md
└── tasks.md                  # /speckit-tasks
```

### Source Code (repository root)

```text
src/
├── agents/
│   ├── model-resilience.ts       # NOVO: classifyAttempt, resilientFetch, ModelSession(s), constantes
│   ├── model-resilience.test.ts  # NOVO
│   ├── model.ts                  # createModel com maxRetries 0, sem timeout do SDK e o fetch resiliente; createModels
│   └── model.test.ts             # NOVO ou ampliado: pedidos HTTP contados com o ChatOpenAI real
├── config/
│   ├── env.ts                    # OPENROUTER_MODEL_FALLBACK em loadOpenRouterEnv
│   └── env.test.ts
├── domain/errors.ts              # ModelUnavailableError
├── graph/
│   ├── trace.ts                  # evento fallback em ChatTraceEvent; attributeNodes o posiciona
│   ├── trace.test.ts
│   ├── production-graph.ts       # sessão por pedido, etapa por nó, 503, modelUsed
│   └── production-graph.test.ts
├── http/
│   ├── schemas.ts                # metrics.modelUsed; ErrorBody MODEL_UNAVAILABLE
│   ├── errors.ts                 # 503
│   ├── server.ts                 # opção sessions, repassada ao grafo
│   └── server.test.ts
├── summary-bench.ts              # passa as sessões ao runChat, sem reserva
└── index.ts                      # createModels com a reserva
.env.example                      # OPENROUTER_MODEL_FALLBACK
CLAUDE.md
```

**Não mudam**: `src/agents/{strategy,react,plan-and-execute,reflection,trace,prompts,summary,memory,learning,context-meter,index}.ts`,
`src/graph/{router,routes}.ts`, `src/context/*`, `src/arena.ts`, `src/bench.ts`, `src/{learning,route}-bench.ts`, `src/mcp/*`,
`src/memory/**`, `src/store/*`. O `summary-bench.ts` muda só para passar as sessões, porque usa o `runChat`.

**Structure Decision**: a resiliência fica junto da fábrica, em `src/agents/`, porque é ela que fala com a rede. O grafo
(`src/graph/`) só abre a sessão, marca as etapas e decide o 503, sem conhecer HTTP. A arena e os benches continuam chamando
`createModel(config)` e ganham só as novas tentativas no principal, sem reserva (FR-017).

## Complexity Tracking

Sem violações a justificar.
