# Implementation Plan: Modo equipe

**Branch**: `020-team-mode` | **Date**: 2026-12-18 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/020-team-mode/spec.md`

## Summary

Uma estratégia nova, `team`, em `src/team/`, registrada como rota do `/chat` (uma entrada em `ROUTES`, sem mudar o grafo de
produção). Por dentro, um `StateGraph` próprio: o supervisor decide, com `withStructuredOutput({ next, brief })`, quem trabalha
a seguir sobre um quadro (blackboard) que é o estado desse grafo; o analista consulta com as ferramentas de leitura, o
planejador escreve ações estruturadas sem ferramentas, e o executor só abre ou resolve incidentes que estejam no plano,
conferidos por código antes de chegar ao store. Cada decisão gera um evento `handoff` no trace, que a war room mostra no "ver
raciocínio". No máximo 8 passagens; no teto ou numa falha, resposta parcial montada do quadro. O protocolo A2A fica fora
(clarificação de 2026-12-18).

## Technical Context

**Language/Version**: TypeScript ESM `strict`, Node.js 22 LTS

**Primary Dependencies**: as atuais. `@langchain/langgraph` 1.7.5 (`StateGraph`, `Annotation`, `createReactAgent`),
`@langchain/core` 1.5.1 (`withStructuredOutput`, `tool`), zod 4.6.7; na tela, React e zod. Nenhuma nova

**Storage**: nenhuma mudança. O quadro vive só na execução; o trace já é guardado pelo registro dos pedidos (015), e
`trace_events.type` não tem `CHECK`

**Testing**: `node:test` via tsx. Equipe com `ScriptedModel` (decisões e planos por `structured(...)`, ferramentas por
`toolCallMessage`) e `fakeOpenAi` para a medição de contexto; store em memória; tela com jsdom, Testing Library e axe

**Target Platform**: servidor Node local (macOS arm64) e a war room no navegador

**Project Type**: serviço HTTP com agente + tela web

**Performance Goals**: caso típico de 10 a 12 chamadas ao modelo (mais o roteador); pior caso limitado a 8 decisões + 8 × 4
chamadas de papel (research R4), dentro do prazo de 180 s do `/chat`

**Constraints**: nenhuma rota existente muda; `npm test` sem rede; nenhum texto da conversa, do `brief` ou do modelo no
stderr; a conferência do plano é código, não prompt (FR-007a)

**Scale/Scope**: 5 módulos novos em `src/team/`, cada um com teste; mudanças em `src/agents/trace.ts`, `src/graph/routes.ts`,
`src/obs/events.ts`, `src/route-bench.ts`, 3 arquivos da tela e os testes da tela que usavam `handoff` como evento inventado

Sem NEEDS CLARIFICATION: as duas da spec foram respondidas em 2026-12-18, e o resto está em [research.md](./research.md).

## Constitution Check

| Princípio | Antes da pesquisa | Depois do desenho |
|---|---|---|
| I. Agent-First | ✅ a equipe é uma capacidade do agente, como rota do grafo | ✅ um `StateGraph` com um nó por papel, chamado pelo nó da rota `team` |
| II. Camadas | ✅ | ✅ `src/team/` na camada do agente, importando só `src/agents/`; `src/graph/routes.ts` a registra; nenhuma camada acima é importada; a tela só vê o trace pelo HTTP |
| III. Validação na fronteira | ✅ | ✅ decisão do supervisor e plano do planejador (saída do LLM) validados com zod; `TraceEvent` e `RunResult.parse` validam o `handoff`; a tela valida o evento com schema próprio |
| IV. Erros de domínio | ✅ | ✅ ação fora do plano volta como erro de ferramenta (`OUT_OF_PLAN`), no formato dos erros de domínio; falhas do modelo viram `stoppedBy: "error"`, e o 503 continua nascendo no nó `resposta` |
| V. Test-First | ✅ | ✅ 12 casos da equipe sem LLM real; `checkAction`, `renderBoard` e `partialFromBoard` testados como funções puras; tela e contrato testados |
| VI. Funções puras | ✅ | ✅ conferência do plano, quadro em texto, parcial e prompts são puros; modelo, ferramentas e relógio são injetados (`StrategyDeps`) |
| VII. Sem secrets | ✅ | ✅ nenhuma configuração nova; o log de `handoff` traz só ids, contagens e tipos |

**Resultado**: aprovado nas duas avaliações, sem exceções.

## Project Structure

### Documentation (this feature)

```text
specs/020-team-mode/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── team.md          # estratégia: papéis, quadro, supervisor, conferência do plano, teto, falhas, casos de teste
│   ├── http-chat.md     # delta: strategy "team", evento handoff
│   ├── web-ui.md        # delta do "ver raciocínio": handoff como "Passagem"
│   └── route-bench.md   # delta: 3 mensagens de team, meta 11 em 13
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
src/
├── team/                          # NOVO: camada do agente
│   ├── team.ts                    # createTeamStrategy, MAX_HANDOFFS, o StateGraph da equipe
│   ├── team.test.ts
│   ├── supervisor.ts              # SupervisorDecision, supervisorPrompt, BRIEF_MAX
│   ├── supervisor.test.ts
│   ├── roles.ts                   # ROLES, toolsFor, ROLE_MAX_ITERATIONS, prompts dos papéis e do fechamento
│   ├── roles.test.ts
│   ├── board.ts                   # Board, renderBoard, partialFromBoard
│   ├── board.test.ts
│   ├── plan-guard.ts              # PlannedAction, checkAction, guardTools
│   └── plan-guard.test.ts
├── agents/
│   ├── trace.ts                   # HandoffTarget, evento handoff em TraceEvent, caso em formatTrace
│   └── trace.test.ts
├── graph/
│   ├── routes.ts                  # rota team com o when
│   ├── routes.test.ts             # catálogo e validStrategies com team
│   └── router.test.ts             # o prompt fixo (PROMPT) ganha a linha de team
├── http/
│   └── server.test.ts             # validStrategies com team; um pedido com strategy "team" ponta a ponta
├── obs/
│   ├── events.ts                  # caso handoff em traceMetadata; TraceLine com turn
│   └── events.test.ts
├── route-bench.ts                 # 3 mensagens de team, GOAL 11
└── route-bench.test.ts
web/src/
├── api/schemas.ts                 # handoff em KNOWN
├── api/schemas.test.ts            # evento inventado: votação
├── components/TraceEvent.tsx      # caso handoff em present
├── components/Reasoning.test.tsx  # handoff conhecido; evento inventado: votação
└── testing/fake-api.ts            # FULL_TRACE com handoff; "evento novo" com votação
CLAUDE.md                          # rota team, src/team/ nas camadas, convenções da equipe, route-bench com 13
```

**Structure Decision**: projeto único com a tela como workspace (`web/`), como desde a 017. A equipe fica em `src/team/`, pedido
da spec, como um pacote da camada do agente ao lado de `src/graph/`.

**Não mudam**: `src/graph/production-graph.ts`, `src/graph/router.ts`, `src/graph/trace.ts` (o `ChatTraceEvent` recebe o
`handoff` de `TraceEvent`), `src/agents/{strategy,react,plan-and-execute,reflection,tools,ops-tool-defs,prompts,context-meter}.ts`,
`src/http/`, `src/store/`, `src/mcp/`, `src/context/`, `src/arena.ts`, `src/bench.ts`.

## Complexity Tracking

Sem violações da constituição a justificar.
