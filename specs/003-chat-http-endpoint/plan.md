# Implementation Plan: Endpoint HTTP de Chat (`POST /chat`)

**Branch**: `003-chat-http-endpoint` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/003-chat-http-endpoint/spec.md`

## Summary

Um servidor Express (`src/http/server.ts`, iniciado por `npm run dev`) expõe `POST /chat`:

- **Validação**: o corpo `{ message, strategy?, reflect? }` passa por um schema zod estrito.
- **Estratégia**: vem de um catálogo único em `src/agents/index.ts` (padrão `react`). Com
  `reflect: true`, a estratégia é envolvida por `withReflection`.
- **Prazo**: a execução roda com 180 s de limite.
- **Resposta**: é o `RunResult` da 001/002 (`answer`, `trace`, `metrics`, `stoppedBy`, `error?`,
  `reflection?`), validado antes de sair. A resposta parcial também volta com 200.

Os erros seguem um formato único `{ error: { code, message, … } }`:

| Status | Caso |
|---|---|
| 400 | corpo inválido (issues do zod) |
| 413 | corpo grande demais |
| 422 | estratégia desconhecida |
| 504 | tempo esgotado |
| 404 | rota inexistente |
| 500 | falha inesperada |

Interrupção (Clarifications Q2):
- `RunOptions` ganha um `signal?: AbortSignal` opcional, que a ReAct, a plan-and-execute e a
  reflexão repassam ao LangGraph e ao modelo;
- o prazo esgotado ou a desconexão do cliente abortam o sinal, e nenhuma nova chamada ao modelo
  nem ação nas ferramentas começa.

A arena passa a usar o mesmo catálogo, sem mudar o comportamento. Os testes de integração sobem o
app numa porta efêmera, com estratégias falsas e prazo de 50 ms, sem rede.

## Technical Context

**Language/Version**: TypeScript 7.0 (ESM, `strict: true`) sobre Node.js 22 LTS (22.23)

**Primary Dependencies**: as das features 001 e 002, sem novas. Esta feature passa a usar o
`express` 5.3.0, que já era dependência. As demais: `zod` 4.6.7, `@langchain/core` 1.5.1,
`@langchain/langgraph` 1.7.5, `@langchain/openai` 1.8.5 (via OpenRouter)

**Storage**: as bases da 001, escolhidas com `--store` na inicialização (JSON `data/db.json` por
padrão, memória ou MySQL). Abertas uma vez; o servidor não restaura o seed entre pedidos

**Testing**: `node:test` via tsx, em `src/**/*.test.ts`:
- integração HTTP com o `fetch` nativo contra `127.0.0.1:<porta efêmera>`;
- estratégias falsas e o `ScriptedModel`;
- sem rede externa

**Target Platform**: servidor HTTP local (macOS/Linux) com Node 22, escutando em `127.0.0.1:3000`
por padrão

**Project Type**: web service + CLI + biblioteca interna de agentes (projeto único)

**Performance Goals**:
- rejeições (400, 413, 422, 404) em menos de 1 s, sem chamar o modelo (SC-001, SC-002);
- nenhuma resposta depois de 181 s (SC-003)

**Constraints**:
- prazo de 180 s por pedido, inclusive a reflexão;
- nenhuma chamada ou ação depois do prazo (SC-009);
- corpo de até 100 kb e `message` de até 4.000 caracteres;
- testes sem rede em menos de 5 s (SC-008);
- comportamento das estratégias inalterado sem `signal`;
- arena inalterada

**Scale/Scope**:
- novos: `src/http/` (`server.ts`, `schemas.ts`, `errors.ts` e o teste), `src/agents/index.ts`,
  `src/agents/deadline.ts`;
- `src/index.ts` deixa de ser vazio;
- ajustes pequenos em `strategy.ts`, `react.ts`, `plan-and-execute.ts`, `reflection.ts`,
  `scripted-model.ts`, `arena.ts`, `domain/errors.ts` e `config/env.ts`;
- uso local pelo plantonista e pelas ferramentas dele: poucos pedidos simultâneos

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Princípio | Como o plano cumpre | Status |
|---|---|---|
| I. Agent-First Architecture | O HTTP é infraestrutura fina sobre o catálogo de estratégias. Nenhuma capacidade operacional nova nasce fora do grafo; o endpoint só expõe o agente | ✅ |
| II. Camadas Explícitas | `http/` (Controller) → `agents/index.ts` + `agents/deadline.ts` (Agent) → `tools` → `store`. `http/` não importa `store` nem `tools`: recebe `deps` prontos. `src/index.ts` é a raiz de composição, como `arena.ts`. Nenhuma camada importa a de cima | ✅ |
| III. Validação na Fronteira | Corpo do pedido com `z.strictObject`, resposta 200 com `ChatResponse.parse`, erros com `ErrorBody.parse`, `PORT`/`HOST` com zod em `config/env.ts`, `--store` com zod. O erro de validação do pedido é de protocolo (`InvalidBodyError`, camada HTTP) | ✅ |
| IV. Erros como Classes | `UnknownStrategyError` e `ExecutionTimeoutError` são `DomainError` em `domain/errors.ts`, sem status HTTP. A tradução para status acontece só em `http/errors.ts` (`toHttpError`) | ✅ |
| V. Test-First | Testes escritos antes do código: `http/server.test.ts`, `agents/index.test.ts`, `agents/deadline.test.ts` e casos de interrupção nos testes das estratégias e da reflexão. Todos sem banco nem LLM reais | ✅ |
| VI. Funções Puras | `toHttpError`, o mapeamento de issues e `resolveStrategy` são puros. O relógio do prazo (`setTimeout`) fica isolado em `deadline.ts`, com prazo injetável. Modelo, ferramentas e base são injetados via `deps` | ✅ |
| VII. Sem Secrets | Só variáveis novas sem segredo (`PORT`, `HOST`), acrescentadas ao `.env.example`. Erros 500 não vazam detalhes, e mensagens de configuração nomeiam a variável sem o valor | ✅ |
| Stack | Express (já dependência), zod, `node:test`; nenhuma dependência nova; sem chamada direta à OpenAI | ✅ |

**Re-check pós-design (Phase 1)**: ✅. Os contratos mantêm a 001 e a 002 compatíveis:
- `RunOptions.signal` é opcional e sem ele nada muda;
- a interrupção reaproveita `stoppedBy: "error"`, sem valor novo no enum;
- a arena deriva do catálogo exatamente os mesmos 4 nomes.

A mudança no contrato das estratégias foi pedida na Clarification Q2 e está registrada em
[contracts/strategy-catalog.md](./contracts/strategy-catalog.md).

## Project Structure

### Documentation (this feature)

```text
specs/003-chat-http-endpoint/
├── plan.md                  # este arquivo
├── research.md              # Phase 0: decisões R1–R12
├── data-model.md            # Phase 1: ChatRequest, ChatResponse, ErrorBody, erros, RunOptions.signal, catálogo
├── quickstart.md            # Phase 1: roteiro de validação
├── contracts/
│   ├── http-chat.md         # POST /chat: pedido, respostas, garantias, inicialização
│   └── strategy-catalog.md  # catálogo, delta da arena, RunOptions.signal, runWithDeadline
├── checklists/
│   └── requirements.md      # qualidade da spec (16/16)
└── tasks.md                 # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
src/
├── index.ts                    # PREENCHIDO: --store, env, base, modelo, ferramentas, createApp, listen, sinais
├── arena.ts                    # usa o catálogo: nomes n e reflect:n derivados; sem REGISTRY próprio
├── http/                       # NOVO (Controller)
│   ├── server.ts               # createApp({ catalog, deps, timeoutMs }), listen(app, { port, host })
│   ├── schemas.ts              # ChatRequest, ChatResponse (= RunResult), ErrorBody, Issue
│   ├── errors.ts               # InvalidBodyError, toIssues(zodError), toHttpError(err) (pura)
│   └── server.test.ts          # integração: fetch contra porta efêmera, estratégias falsas
├── agents/
│   ├── index.ts                # NOVO: STRATEGIES, DEFAULT_STRATEGY, resolveStrategy
│   ├── index.test.ts           # NOVO
│   ├── deadline.ts             # NOVO: CHAT_TIMEOUT_MS, runWithDeadline
│   ├── deadline.test.ts        # NOVO
│   ├── strategy.ts             # + RunOptions.signal; mensagem "execução interrompida"
│   ├── react.ts                # + signal na config do stream
│   ├── plan-and-execute.ts     # + signal na config do stream
│   ├── reflection.ts           # + signal no crítico e na regeneração; throwIfAborted antes de cada chamada
│   ├── testing/scripted-model.ts  # + respeita options.signal no _generate
│   └── (*.test.ts)             # + casos de interrupção em react, plan-and-execute, reflection
├── domain/errors.ts            # + UnknownStrategyError, ExecutionTimeoutError
└── config/env.ts               # + loadServerEnv (PORT, HOST)

.env.example                    # + PORT, HOST (comentados, opcionais)
CLAUDE.md                       # tabela de comandos: npm run dev sobe o servidor
```

**Structure Decision**: projeto único, como na 001 e na 002, com a camada Controller nova em
`src/http/`, irmã de `arena.ts` e `bench.ts` (Controllers de CLI). O catálogo e o prazo ficam em
`agents/`, porque escolher, compor e interromper estratégias é orquestração do agente. O HTTP só
traduz pedido e erro. `bench.ts` não muda: ele usa a variante `--no-replanner`, que não faz parte
do catálogo.

## Complexity Tracking

Sem violações da constituição. Nada a justificar.
