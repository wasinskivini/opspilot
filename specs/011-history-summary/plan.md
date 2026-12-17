# Implementation Plan: Resumo do histórico da conversa

**Branch**: `011-history-summary` | **Date**: 2026-12-14 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/011-history-summary/spec.md`

## Summary

Ao continuar uma conversa, `runChat` carrega o resumo guardado e todas as mensagens que ele ainda não cobre. Com 8 ou mais
delas fora das 8 últimas, uma chamada ao modelo junta o resumo anterior a essas mensagens, e o resultado substitui o
anterior na tabela `conversation_summaries`. O pedido segue com o resumo, as mensagens não cobertas por inteiro e, no
`trace`, o evento `summarize`. Uma falha ou 15 s de espera só adiam o resumo para o pedido seguinte.

A simulação com a base real deu resumos nos turnos 9, 13 e 17, no máximo 14 mensagens literais e nenhuma invisível,
inclusive com outra conversa intercalada e a base reaberta no meio (research R3).

## Technical Context

**Language/Version**: TypeScript ESM `strict`, Node.js 22 LTS

**Primary Dependencies**: as atuais (`@langchain/core`, `@langchain/openai`, LangGraph, zod, Express). Nenhuma nova

**Storage**: SQLite via `node:sqlite`. Uma tabela nova, `conversation_summaries`, criada ao abrir a base. `messages` não
muda

**Testing**: `node:test` via tsx. `ScriptedModel`, `GatedModel` e `fakeOpenAi` no lugar do modelo; base `:memory:`, e
arquivo temporário para reabertura e base antiga

**Target Platform**: servidor Node local (macOS arm64)

**Project Type**: serviço HTTP com agente

**Performance Goals**: uma chamada a mais a cada 4 turnos, a partir do 9º; no máximo 15 s de atraso nesse pedido (SC-006).
Carregar a conversa: 0,5 ms medido com 1.000 mensagens pendentes

**Constraints**: resumo de até 800 caracteres (200 tokens estimados); até 16 mensagens literais; sem histórico, entrada
idêntica à de hoje; arena, bench e MCP sem mudança; `npm test` sem rede

**Scale/Scope**: 3 módulos novos e mudanças em 11 arquivos de produção

Sem NEEDS CLARIFICATION.

## Constitution Check

| Princípio | Antes da pesquisa | Depois do desenho |
|---|---|---|
| I. Agent-First | ✅ não é capacidade operacional: prepara a entrada do grafo, como o histórico (007) e as memórias (008) | ✅ nenhuma estratégia muda |
| II. Camadas | ✅ | ✅ SQL só no store, que não conhece limites nem modelo. O resumo fica no agente, e a rota só repassa |
| III. Validação na fronteira | ✅ | ✅ o texto do modelo e as linhas da base passam por zod; a resposta, por `ChatResponse` |
| IV. Erros de domínio | ✅ nenhum erro novo | ✅ falha do resumo não é erro do pedido; id desconhecido continua `ConversationNotFoundError` |
| V. Test-First | ✅ | ✅ cada módulo nasce com teste, sem LLM real e sem a base de desenvolvimento |
| VI. Funções puras | ✅ | ✅ decidir, cortar e compor são puras; modelo, base e log são injetados |
| VII. Sem secrets | ✅ | ✅ o prompt manda omitir segredos; o log traz só o tipo do erro |

**Resultado**: aprovado nas duas avaliações, sem exceções.

## Project Structure

### Documentation (this feature)

```text
specs/011-history-summary/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── http-chat.md             # delta da 010: evento, historyMessages, garantias
│   ├── conversation-store.md    # delta da 007: load e saveSummary
│   ├── summary.md               # módulos, prompt, texto composto e casos de teste
│   └── summary-bench.md         # medição com o modelo real
├── checklists/requirements.md
└── tasks.md                     # /speckit-tasks
```

### Source Code (repository root)

```text
src/
├── domain/schemas.ts                     # StoredMessage e ConversationSummary
├── store/
│   ├── conversation-store.ts             # load e saveSummary; sai lastMessages
│   └── sqlite-conversation-store.ts      # tabela conversation_summaries
├── context/tokens.ts                     # readMessageTokens, extraída de readPromptTokens
├── agents/
│   ├── summary.ts                        # NOVO: decisão, prompt, corte, createSummarizer, evento
│   ├── summary.test.ts                   # NOVO
│   ├── failure.ts                        # NOVO: failureType, extraída de learning.ts
│   ├── learning.ts                       # importa failureType
│   ├── history.ts                        # resumo em composeInput e withHistory; LITERAL_LIMIT
│   ├── context-meter.ts                  # contextParts recebe o resumo
│   └── conversation.ts                   # carrega, refaz o resumo, põe o evento no trace
├── http/
│   ├── schemas.ts                        # trace com summarize; historyMessages até 16
│   └── server.ts                         # opção summarizer
├── index.ts                              # cria o summarizer
├── summary-bench.ts                      # NOVO
└── summary-bench.test.ts                 # NOVO
package.json                              # script `summary-bench`
CLAUDE.md
```

Os testes que usam `lastMessages` ou `HISTORY_LIMIT` passam a usar o contrato novo: `src/index.test.ts`,
`src/memory/memory-store.test.ts`, `src/store/sqlite-conversation-store.test.ts`, `src/agents/conversation.test.ts`,
`src/agents/context-meter.test.ts`, `src/http/server.test.ts` e `src/scripts/conversa-longa.test.ts`.

**Não mudam**: `src/agents/{strategy,react,plan-and-execute,reflection,trace,prompts,memory,memory-tools,tools,ops-tool-defs,index}.ts`,
`src/arena.ts`, `src/bench.ts`, `src/learning-bench.ts`, `src/mcp/`, `src/memory/memory-store.ts`, os demais stores e
`src/scripts/conversa-longa.sh`.

**Notas em contratos já publicados** (FR-024): 007 (`http-chat.md`, `conversation-store.md` e `history.md`) e 010
(`http-chat.md`, `context.md` e o `quickstart.md`, que cita 12 no 7º turno).

**Structure Decision**: `summary.ts` fica ao lado de `history.ts` e `learning.ts`, e segue a forma do refletor: uma fábrica
que recebe modelo, store, prazo e log. A tabela fica no store das conversas, porque resumo e mensagens são lidos juntos.

## Complexity Tracking

Nenhuma violação.
