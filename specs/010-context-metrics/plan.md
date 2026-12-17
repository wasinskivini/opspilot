# Implementation Plan: Medição de contexto

**Branch**: `010-context-metrics` | **Date**: 2026-12-14 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/010-context-metrics/spec.md`

## Summary

`runChat` cria um medidor por pedido e o entrega à estratégia como callback. Em cada chamada ao modelo, ele separa
os textos enviados em seis fontes e, quando a resposta chega, lê o uso informado pelo provedor. No fim, `metrics`
ganha `promptTokens` (soma real, ou nulo) e `contextBreakdown` (estimativa, 1 token a cada 4 caracteres). Nada do
que vai ao modelo muda. Um script bash mantém uma conversa de 8 turnos e imprime a curva.

Um protótipo com o `ChatOpenAI` real e a rede trocada contou 100% dos caracteres enviados, nas duas estratégias,
com e sem reflexão, em menos de 1 ms por pedido (research R3 e R7).

## Technical Context

**Language/Version**: TypeScript ESM `strict`, Node.js 22 LTS. Script em bash, compatível com a 3.2 do macOS

**Primary Dependencies**: as atuais (`@langchain/core`, `@langchain/openai`, LangGraph, zod, Express). Nenhuma
nova. O script usa `curl` e `jq`, que já vêm no macOS em uso

**Storage**: nenhuma mudança. As métricas não são guardadas

**Testing**: `node:test` via tsx. `ScriptedModel` para a lógica, `ChatOpenAI` com `fetch` falso para comparar com o
corpo enviado, e um servidor HTTP local falso para o script

**Target Platform**: servidor Node local (macOS arm64)

**Project Type**: serviço HTTP com agente, mais um script de linha de comando

**Performance Goals**: no máximo 10 ms por pedido (SC-004). Medido: menos de 1 ms com 297 mil caracteres

**Constraints**: nenhuma chamada a mais, nenhum texto nas métricas, saída da arena, do bench e do MCP sem mudança,
`npm test` sem rede

**Scale/Scope**: 2 módulos novos, 1 script, e mudanças de poucas linhas em 6 arquivos

Sem NEEDS CLARIFICATION.

## Constitution Check

| Princípio | Antes da pesquisa | Depois do desenho |
|---|---|---|
| I. Agent-First | ✅ não é capacidade operacional: observa o grafo sem mudá-lo | ✅ callback do próprio LangChain |
| II. Camadas | ✅ | ✅ `src/context/` são funções puras de Service, sem importar agente nem HTTP. O medidor fica no agente. A rota só repassa |
| III. Validação na fronteira | ✅ | ✅ o uso do provedor é lido com zod; a resposta passa por `ChatResponse`. O script é um cliente: o que ele envia é validado pelo `/chat` |
| IV. Erros de domínio | ✅ nenhum erro novo | ✅ uso ausente é `null`, não erro |
| V. Test-First | ✅ | ✅ cada módulo e o script nascem com teste, sem LLM real |
| VI. Funções puras | ✅ | ✅ estimar, ler o uso e separar por fonte são puras; o estado fica num objeto por pedido |
| VII. Sem secrets | ✅ | ✅ só números nas métricas; o script não lê `.env` |

**Resultado**: aprovado nas duas avaliações, sem exceções.

## Project Structure

### Documentation (this feature)

```text
specs/010-context-metrics/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── http-chat.md         # delta da 009
│   ├── context.md           # módulos, atribuição por fonte e casos de teste
│   └── conversa-longa.md    # linha de comando do script
├── checklists/requirements.md
└── tasks.md                 # /speckit-tasks
```

### Source Code (repository root)

```text
src/
├── context/
│   ├── tokens.ts                  # NOVO: estimateTokens, readPromptTokens, ContextBreakdown
│   └── tokens.test.ts             # NOVO
├── agents/
│   ├── context-meter.ts           # NOVO: splitContext (pura) e ContextMeter (callback)
│   ├── context-meter.test.ts      # NOVO
│   ├── strategy.ts                # RunOptions ganha `callbacks`
│   ├── react.ts                   # repassa `callbacks`
│   ├── plan-and-execute.ts        # repassa `callbacks`; usa `describeTools`
│   ├── reflection.ts              # repassa `callbacks` às suas próprias chamadas
│   ├── prompts.ts                 # `describeTools`, extraída do plan-and-execute
│   ├── conversation.ts            # cria o medidor e monta as métricas
│   └── testing/
│       ├── fake-openai.ts         # NOVO: ChatOpenAI com fetch falso, extraído de learning.test.ts
│       └── scripted-model.ts      # repassa `usage_metadata`
├── http/
│   ├── schemas.ts                 # ChatResponse.metrics
│   └── server.ts                  # passa `tools` a runChat
└── scripts/
    ├── conversa-longa.sh          # NOVO
    └── conversa-longa.test.ts     # NOVO
package.json                       # script `conversa-longa`
CLAUDE.md
```

**Não mudam**: `src/agents/{history,memory,memory-tools,learning,tools,ops-tool-defs,trace,index}.ts`,
`src/arena.ts`, `src/bench.ts`, `src/learning-bench.ts`, `src/index.ts`, `src/mcp/`, `src/memory/`, `src/store/` e
`src/http/errors.ts`.

**Structure Decision**: `src/context/tokens.ts` é o arquivo pedido e só tem funções puras. O medidor conhece a
composição do pedido e o LangChain, então fica em `src/agents/`. O script fica com os outros em `src/scripts/`, onde
o `npm test` já encontra o teste dele.

## Complexity Tracking

Nenhuma violação.
