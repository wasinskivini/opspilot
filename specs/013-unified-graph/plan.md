# Implementation Plan: Grafo unificado com roteador de estratégia

**Branch**: `013-unified-graph` | **Date**: 2026-12-15 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/013-unified-graph/spec.md`

## Summary

O `/chat` passa a rodar um grafo do LangGraph, em `src/graph/production-graph.ts`, com os nós `contexto`, `roteador`, `react`,
`plan-and-execute`, `reflection` e `resposta`. O nó `contexto` faz o que `runChat` faz hoje antes de executar (conversa, resumo,
recall e `buildContext`). O nó `roteador` chama o modelo com saída estruturada `{ route, reason }` e uma tabela de rotas no prompt,
ou registra a escolha do cliente quando o pedido traz `strategy`. Uma aresta condicional leva ao nó da estratégia, e o nó
`resposta` grava a troca e fecha as métricas. Todo evento do trace do `/chat` ganha `node`, e um evento `route` registra a
escolha. As estratégias não mudam: cada nó cria a sua e chama `run`, como hoje.

Num protótipo sem rede, o `react` rodou dentro de um nó do grafo, e o medidor contou as chamadas do roteador e da estratégia.
Também mostrou dois cuidados: callbacks passados ao grafo vazam para chamadas sem configuração, como a do resumo, e um nó não
pode ter o nome de um campo do estado (research R2).

## Technical Context

**Language/Version**: TypeScript ESM `strict`, Node.js 22 LTS

**Primary Dependencies**: as atuais. `@langchain/langgraph` 1.7.5 (`StateGraph`, `Annotation`), `@langchain/core` 1.5.1
(`withStructuredOutput`), zod 4.6.7. Nenhuma nova

**Storage**: nenhuma mudança

**Testing**: `node:test` via tsx. Roteador com `ScriptedModel` (`structured("route", …)`) e `fakeOpenAi` para a medição; grafo
com estratégias falsas e reais; servidor com um roteador falso injetado, como o `summarizer`

**Target Platform**: servidor Node local (macOS arm64)

**Project Type**: serviço HTTP com agente

**Performance Goals**: o grafo não acrescenta mais que 5 ms por pedido além das chamadas ao modelo; o roteador tem prazo
próprio de 10 s (research R3)

**Constraints**: arena, bench, MCP, aprendizado e estratégias sem mudança; com `strategy` no pedido, mesmas chamadas e mesmo
texto de hoje; `npm test` sem rede; nenhum texto da conversa no stderr

**Scale/Scope**: 4 módulos novos em `src/graph/` (`production-graph.ts`, `router.ts`, `routes.ts` e `trace.ts`, este da R11), 1 comando novo
(`route-bench`), e mudanças em 5 arquivos de produção

Sem NEEDS CLARIFICATION.

## Constitution Check

| Princípio | Antes da pesquisa | Depois do desenho |
|---|---|---|
| I. Agent-First | ✅ o roteamento é uma decisão do agente, dentro do grafo | ✅ o grafo do `/chat` é o grafo de produção; as estratégias viram nós |
| II. Camadas | ✅ | ✅ grafo, roteador e rotas ficam em `src/graph/`, na camada do agente; o servidor só valida o nome pedido e repassa; `src/context/` não muda |
| III. Validação na fronteira | ✅ | ✅ `ChatRequest` com `strategy` opcional; saída do roteador validada com zod; `ChatResponse` com `route` e `node` |
| IV. Erros de domínio | ✅ | ✅ estratégia desconhecida usa a `UnknownStrategyError` de hoje; falha do roteador não é erro: vira rota padrão |
| V. Test-First | ✅ | ✅ roteador, grafo e servidor nascem com teste, sem LLM real; a precisão do roteador é medida à parte, com cota (SC-005) |
| VI. Funções puras | ✅ | ✅ tabela de rotas, prompt, atribuição de `node` e escolha da rota são puras; modelo e relógio são injetados |
| VII. Sem secrets | ✅ | ✅ nenhuma configuração nova; o log do roteador traz só o tipo da falha |

**Resultado**: aprovado nas duas avaliações, sem exceções.

## Project Structure

### Documentation (this feature)

```text
specs/013-unified-graph/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── production-graph.md   # nós, estado, ordem, node de cada evento, métricas
│   ├── router.md             # prompt, tabela, saída estruturada, prazo, rota padrão, casos de teste
│   ├── http-chat.md          # delta da 012: strategy opcional, evento route, node, campo strategy
│   └── route-bench.md        # medição de SC-005 com o modelo real
├── checklists/requirements.md
└── tasks.md                  # /speckit-tasks
```

### Source Code (repository root)

```text
src/
├── graph/                          # NOVO: camada do agente, como src/agents/
│   ├── routes.ts                   # NOVO: ROUTES (react, plan-and-execute, reflection), RouteCatalog, resolveRoute
│   ├── routes.test.ts              # NOVO
│   ├── router.ts                   # NOVO: createRouter, routerPrompt, ROUTER_TIMEOUT_MS
│   ├── router.test.ts              # NOVO
│   ├── trace.ts                    # NOVO: NODES, RouteDecision, RouteEvent, ChatTraceEvent, Router, attributeNodes
│   ├── trace.test.ts               # NOVO
│   ├── production-graph.ts         # NOVO: createProductionGraph, runProductionGraph, GraphContext
│   └── production-graph.test.ts    # NOVO
├── agents/
│   ├── conversation.ts             # runChat passa a invocar o grafo; ChatContext troca strategy por routes/router/override
│   └── conversation.test.ts        # ajustado: o contexto do pedido muda
├── http/
│   ├── schemas.ts                  # strategy opcional sem padrão; trace com node e route; campo strategy
│   └── server.ts                   # opções routes e router; valida o nome pedido antes de executar
├── index.ts                        # cria o roteador com o modelo
├── route-bench.ts                  # NOVO: 10 mensagens com a rota esperada (SC-005)
└── route-bench.test.ts             # NOVO: sem rede
package.json                        # script route-bench
CLAUDE.md
```

`src/http/server.test.ts` troca `catalog` por `routes` e ganha um roteador falso por padrão, que escolhe `react` sem chamar o
modelo; os testes de roteamento usam o roteador real com `ScriptedModel`.

**Não mudam**: `src/agents/{strategy,react,plan-and-execute,reflection,trace,prompts,summary,memory,learning,context-meter,index}.ts`,
`src/context/`, `src/arena.ts`, `src/bench.ts`, `src/mcp/`, `src/memory/` e `src/store/`.

**Notas em contratos já publicados**: 003 (`strategy-catalog.md` e `http-chat.md`: `strategy` deixa de ter padrão, e o
catálogo do `/chat` passa a ser `ROUTES`), 010 (`context.md`: o roteador entra na medição) e 011 (`http-chat.md`: `summarize`
ganha `node`).

**Structure Decision**: `src/graph/production-graph.ts` é o caminho pedido no esboço do usuário (2026-12-15), em minúsculas como o resto do projeto. `src/graph/` é camada do agente: importa `src/agents/` e `src/context/`, e nada em `src/agents/` importa `src/graph/`, a não ser `conversation.ts`, que chama o grafo. O roteador e a tabela de rotas ficam em arquivos
próprios para serem testados sem o grafo, e `runChat` continua sendo a entrada do servidor, agora delegando ao grafo.

## Complexity Tracking

Nenhuma violação.
