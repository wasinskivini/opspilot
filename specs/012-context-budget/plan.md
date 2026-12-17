# Implementation Plan: Orçamento de contexto por seção

**Branch**: `012-context-budget` | **Date**: 2026-12-14 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/012-context-budget/spec.md`

## Summary

`buildContext`, em `src/context/context-builder.ts`, passa a ser o único lugar que monta o texto entregue às estratégias do
`/chat`. Ele recebe resumo, mensagens, fatos e mensagem atual, aplica a cada uma das três primeiras seções o seu teto e a sua
regra de corte e devolve o texto, as partes para a medição e um breakdown por seção. Os tetos vêm de `CONTEXT_BUDGET_*`, lidas na subida, e os cortes aparecem em
`metrics.contextCuts`. Os decoradores `withHistory` e `withMemories` saem.

Num protótipo, as regras de corte valeram em 16.400 montagens sorteadas, e montar o pior caso levou 0,2 ms. Com as respostas
médias da base local, o teto de 1.200 corta uma troca a cada ciclo de resumo (research R6).

## Technical Context

**Language/Version**: TypeScript ESM `strict`, Node.js 22 LTS

**Primary Dependencies**: as atuais (LangChain, LangGraph, zod, Express). Nenhuma nova

**Storage**: nenhuma mudança

**Testing**: `node:test` via tsx. Builder testado como função pura, com casos e propriedades de semente fixa; `ScriptedModel` e
`fakeOpenAi` para as estratégias

**Target Platform**: servidor Node local (macOS arm64)

**Project Type**: serviço HTTP com agente

**Performance Goals**: no máximo 10 ms por pedido (SC-007). Medido: 0,2 ms

**Constraints**: texto idêntico ao de hoje sem cortes; instruções, ferramentas e mensagem atual intocadas; arena, bench e MCP sem
mudança; `npm test` sem rede

**Scale/Scope**: 3 módulos novos em `src/context/`, 1 removido, e mudanças em 9 arquivos de produção

Sem NEEDS CLARIFICATION.

## Constitution Check

| Princípio | Antes da pesquisa | Depois do desenho |
|---|---|---|
| I. Agent-First | ✅ não é capacidade operacional: prepara a entrada do grafo | ✅ nenhuma estratégia muda |
| II. Camadas | ✅ | ✅ o builder é Service: não importa agente nem HTTP. Só `src/index.ts` lê o ambiente |
| III. Validação na fronteira | ✅ | ✅ variáveis validadas com zod na subida; a resposta passa por `ChatResponse` |
| IV. Erros de domínio | ✅ nenhum erro novo | ✅ configuração inválida usa a `ConfigError` que já existe |
| V. Test-First | ✅ | ✅ cada módulo nasce com teste, sem LLM real e sem a base de desenvolvimento |
| VI. Funções puras | ✅ | ✅ montar e cortar são puras; os tetos são parâmetro |
| VII. Sem secrets | ✅ | ✅ só números na configuração e nas métricas; `.env.example` ganha as três variáveis, e o `.env` não é lido |

**Resultado**: aprovado nas duas avaliações, sem exceções.

## Project Structure

### Documentation (this feature)

```text
specs/012-context-budget/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── context-builder.md    # regras de corte, texto montado e casos de teste
│   ├── configuration.md      # CONTEXT_BUDGET_*
│   └── http-chat.md          # delta da 011: contextCuts
├── checklists/requirements.md
└── tasks.md                  # /speckit-tasks
```

### Source Code (repository root)

```text
src/
├── context/
│   ├── context-builder.ts        # NOVO: ContextBudget, ContextCuts, buildContext
│   ├── context-builder.test.ts   # NOVO
│   ├── compose.ts                # NOVO: textos movidos de agents/history.ts e agents/memory.ts
│   ├── compose.test.ts           # NOVO: testes movidos de history.test.ts e memory.test.ts
│   ├── clip.ts                   # NOVO: clipText, a clipSummary com teto
│   └── clip.test.ts              # NOVO: testes movidos de summary.test.ts
├── config/env.ts                 # loadContextEnv
├── agents/
│   ├── history.ts                # REMOVIDO, com history.test.ts
│   ├── memory.ts                 # fica só recallOrNothing, com score no tipo
│   ├── summary.ts                # LITERAL_LIMIT; usa clipText e messageLine de src/context
│   ├── context-meter.ts          # contextParts recebe o BuildContext
│   └── conversation.ts           # chama buildContext; contextCuts nas métricas
├── http/
│   ├── schemas.ts                # metrics.contextCuts
│   └── server.ts                 # opção budget
├── index.ts                      # lê os tetos antes de abrir a base
└── summary-bench.ts              # passa DEFAULT_CONTEXT_BUDGET
.env.example
CLAUDE.md
```

Os testes que montam o texto esperado trocam o caminho dos imports: `src/agents/conversation.test.ts`,
`src/agents/context-meter.test.ts`, `src/agents/memory.test.ts`, `src/agents/summary.test.ts` e `src/http/server.test.ts`.
`src/config/env.test.ts` ganha os casos novos.

**Não mudam**: `src/agents/{strategy,react,plan-and-execute,reflection,trace,prompts,memory-tools,learning,failure,tools,ops-tool-defs,index}.ts`,
`src/context/tokens.ts`, `src/arena.ts`, `src/bench.ts`, `src/learning-bench.ts`, `src/mcp/`, `src/memory/`, `src/store/` e
`src/scripts/`.

**Notas em contratos já publicados** (FR-022): 007 (`history.md`), 008 (`memory.md`), 010 (`context.md`) e 011 (`summary.md` e
`http-chat.md`).

**Structure Decision**: `src/context/context-builder.ts` é o caminho pedido. Como `src/context/` não pode importar o agente, os
textos que ele monta vêm junto, num arquivo separado das regras de corte.

## Complexity Tracking

Nenhuma violação.
