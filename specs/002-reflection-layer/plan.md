# Implementation Plan: Camada de Reflexão (Reflection)

**Branch**: `002-reflection-layer` | **Date**: 2026-11-27 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/002-reflection-layer/spec.md`

## Summary

Um decorador `withReflection(strategy, { model, maxReflections = 2 })` envolve qualquer
`ReasoningStrategy` da feature 001. Ele roda a base uma vez e, se ela respondeu, passa a resposta
por um crítico: o mesmo modelo, com saída estruturada `{ approved, feedback }`, que confere a
resposta contra as observações das ferramentas no trace.

Se o crítico reprovar, uma nova resposta é gerada numa única chamada **sem ferramentas**, com o
feedback no contexto, e é avaliada de novo. O ciclo para na aprovação ou ao chegar em
`maxReflections` regenerações.

No trace, cada crítica entra como evento `critique` com `verdict`, e cada regeneração entra como
um novo `answer`. As métricas somam as chamadas extras, e o resultado ganha `reflection:
{ approved, regenerations }`. A arena registra `reflect:react` e `reflect:plan-and-execute` e, no
resumo, mostra aprovação e regenerações.

## Technical Context

**Language/Version**: TypeScript 7.0 (ESM, `strict: true`) sobre Node.js 22 LTS

**Primary Dependencies**: as da 001, sem novas: `@langchain/core` 1.5.1, `@langchain/openai`
1.8.5 (via OpenRouter), `@langchain/langgraph` 1.7.5, `zod` 4.6.7

**Storage**: N/A nesta feature. A reflexão não lê nem grava dados; usa as bases da 001 só por
meio da estratégia envolvida (JSON por padrão)

**Testing**: `node:test` via tsx, em `src/**/*.test.ts`. Usa o `ScriptedModel` e estratégias base
falsas, sem rede

**Target Platform**: CLI local (macOS/Linux) com Node 22

**Project Type**: CLI + biblioteca interna de agentes (projeto único)

**Performance Goals**: no máximo `2 × maxReflections + 1` chamadas extras ao modelo por execução
(5 com o padrão); com aprovação imediata, exatamente 1 (SC-001, SC-003)

**Constraints**:
- testes sem rede em < 5 s (SC-006);
- nenhuma ferramenta reexecutada pela reflexão (SC-007);
- `run` nunca lança;
- sem mudança no código das estratégias base

**Scale/Scope**: 1 módulo novo (`src/agents/reflection.ts`) e ajustes pequenos em `strategy.ts`,
`trace.ts` e `arena.ts`

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Princípio | Como o plano cumpre | Status |
|---|---|---|
| I. Agent-First Architecture | A reflexão é uma capacidade do agente: um decorador na camada `agents/`, sobre o modelo LangChain/OpenRouter | ✅ |
| II. Camadas Explícitas | `arena.ts` (Controller) compõe `withReflection(createReactStrategy(deps), { model })`. `reflection.ts` (Agent) depende só do contrato `ReasoningStrategy`, do modelo e do trace. Nada importa camada acima | ✅ |
| III. Validação na Fronteira | O veredito do LLM passa por `Verdict.parse` (formato inválido = falha, nunca aprovação). `maxReflections` é validado com zod ao criar a camada. Os nomes `reflect:*` são validados pelo zod do `--strategies` | ✅ |
| IV. Erros como Classes | Falhas do modelo viram `stoppedBy: "error"`, como na 001. Erros de uso da arena continuam com `ArenaUsageError` (exit 2) | ✅ |
| V. Test-First | `reflection.test.ts` é escrito antes do código, com estratégia falsa + `ScriptedModel`. Testes de trace e arena são estendidos | ✅ |
| VI. Funções Puras | Montagem dos prompts, extração das observações, formatação e montagem do resultado são puras. Modelo e relógio são injetados | ✅ |
| VII. Sem Secrets | Nenhuma variável nova; o modelo vem da fábrica única da 001 | ✅ |
| Stack | Nenhuma dependência nova; sem chamada direta à API da OpenAI | ✅ |

**Re-check pós-design (Phase 1)**: ✅. Os contratos mantêm a 001 compatível:
- `reflection` é um campo opcional do resultado;
- `verdict` é um campo opcional da crítica;
- as colunas novas do resumo só aparecem quando há estratégia refletida.

A única exceção, documentada em [contracts/reflection.md](./contracts/reflection.md), é a garantia
2 da 001: numa estratégia refletida há um `answer` por tentativa, e o trace termina na crítica.

## Project Structure

### Documentation (this feature)

```text
specs/002-reflection-layer/
├── plan.md              # este arquivo
├── research.md          # Phase 0: decisões R1–R10
├── data-model.md        # Phase 1: Verdict, ReflectionOptions, RunResult.reflection, critique.verdict
├── quickstart.md        # Phase 1: roteiro de validação
├── contracts/
│   ├── reflection.md    # API withReflection, garantias, sequência do trace
│   └── cli.md           # delta da arena: reflect:*, metrics, resumo
├── checklists/
│   └── requirements.md  # qualidade da spec (16/16)
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
src/
├── arena.ts                    # + registro reflect:react / reflect:plan-and-execute
│                               # + formatSummary/formatMetrics com approved e regenerations
└── agents/
    ├── reflection.ts           # NOVO: withReflection, Verdict, prompts do crítico/regeneração
    ├── reflection.test.ts      # NOVO: estratégia falsa + ReAct com ScriptedModel
    ├── strategy.ts             # + RunResult.reflection (opcional)
    ├── trace.ts                # + critique.verdict (opcional) e sua formatação
    ├── trace.test.ts           # + formatação da crítica com veredito
    └── (react.ts, plan-and-execute.ts, tools.ts, model.ts sem mudanças)

src/arena.test.ts               # + nomes reflect:*, resumo com colunas condicionais
```

**Structure Decision**: projeto único, como na 001. A reflexão fica em `agents/` porque é
orquestração de LLM (camada Agent). Ela não conhece ferramentas nem store, só o contrato
`ReasoningStrategy` e o trace.

## Complexity Tracking

Sem violações da constituição. Nada a justificar.
