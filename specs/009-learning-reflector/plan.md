# Implementation Plan: Refletor de aprendizado

**Branch**: `009-learning-reflector` | **Date**: 2026-12-11 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/009-learning-reflector/spec.md`

## Summary

Depois de cada resposta 200 a um pedido com `userId`, um refletor lê só a mensagem da pessoa e, por saída
estruturada `{ hasLearning, fact }`, decide se há um fato durável. O fato passa por uma conferência de segredos
em código e é gravado com `memories.remember`, em segundo plano e na ordem das respostas de cada pessoa.

O agente perde `remember` e `forget` e ganha `forget_preference`, que apaga pelo id. A base, o pedido e a
resposta do `/chat` não mudam.

## Technical Context

**Language/Version**: TypeScript ESM (`strict: true`) sobre Node.js 22 LTS

**Primary Dependencies**: as existentes (LangChain, zod, Express). Nenhuma nova

**Storage**: a tabela `memories` da 008, sem mudança

**Testing**: `node:test` via `tsx`, com `ScriptedModel`, cálculo falso e `:memory:`. Qualidade do prompt: script à
parte, com o modelo real

**Target Platform**: servidor local em macOS/Linux

**Project Type**: serviço web + CLIs de um agente LangGraph (projeto único em `src/`)

**Performance Goals**: menos de 50 ms a mais na resposta (SC-004); fato disponível em até 5 s (SC-005)

**Constraints**:
- a resposta nunca espera nem muda por causa do aprendizado;
- nenhum texto da pessoa no log, nem por mensagens de erro de terceiros;
- `npm test` sem rede e sem LLM real;
- arena, bench, MCP e pedidos sem `userId` sem mudança

**Scale/Scope**: 2 módulos e 1 script novos, 1 ferramenta no lugar de 2, 1 chamada a mais ao modelo por resposta
com `userId`

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Princípio | Status | Como o plano atende |
|---|---|---|
| I. Agent-First | ✅ (com nota) | `forget_preference` é ferramenta do grafo. O refletor fica na camada Agent, mas fora do grafo: como nó, a resposta esperaria por ele, contra a FR-011 (research R1). |
| II. Camadas | ✅ | A rota só avisa que respondeu. A análise fica em `src/agents/`, e a gravação usa o contrato `MemoryStore`. |
| III. Validação | ✅ | A saída do modelo passa por `learningSchema` e `Fact` antes de chegar ao store. |
| IV. Erros como classes | ✅ | Reusa `ExecutionTimeoutError`, `MemoryUnavailableError` e `MemoryNotFoundError`. |
| V. Test-First | ✅ | Modelo e cálculo falsos. O script com modelo real não faz parte do `npm test`. |
| VI. Funções puras | ✅ | `hasSecret` e o prompt são puros; modelo, store e log são injetados. |
| VII. Sem secrets | ✅ | A conferência em código não depende do modelo. Os segredos dos testes são inventados. |
| Stack | ✅ | Sem dependência nova. |

**Re-check pós-design (Phase 1)**: sem violações. Complexity Tracking não se aplica.

## Project Structure

### Documentation (this feature)

```text
specs/009-learning-reflector/
├── plan.md
├── research.md              # R1–R8, com o conjunto de referência
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── http-chat.md         # delta da 008
│   └── learning.md          # refletor, prompt, log, segredos, ferramenta
├── checklists/requirements.md
└── tasks.md                 # /speckit-tasks (ainda não criado)
```

### Source Code (repository root)

```text
src/agents/
├── learning.ts              # NOVO: prompt, schema, createLearner (learn, drain)
├── learning.test.ts
├── secret-guard.ts          # NOVO: hasSecret
├── secret-guard.test.ts
├── memory-tools.ts          # só forget_preference
└── memory-tools.test.ts

src/memory/memory-store.ts   # remember: + signal
src/http/server.ts           # opção learner; learn no `finish` da resposta 200
src/index.ts                 # cria o learner; encerra com drain, depois fecha a base
src/learning-bench.ts        # NOVO: npm run learning-bench
package.json, CLAUDE.md
```

Com testes em `memory-store.test.ts`, `server.test.ts` e `index.test.ts`.

Sem mudança em `react.ts`, `plan-and-execute.ts`, `reflection.ts`, `history.ts`, `memory.ts`, `conversation.ts`,
`tools.ts`, `prompts.ts`, `arena.ts`, `bench.ts`, `src/mcp/` e nos schemas HTTP.

**Structure Decision**: projeto único em `src/`. O refletor é de agente; `src/memory/` continua só com store e
cálculo. O script fica ao lado de `arena.ts` e `bench.ts`.

## Implementation Notes

- **Ordem segura**: `secret-guard` → `signal` em `remember` → `learning.ts` → script e **medição** → ferramenta →
  HTTP → encerramento → documentação.
- **Medição cedo**: o prompt é o maior risco. Medir com R8 antes de ligar ao `/chat`, com a confirmação do
  usuário por causa do custo. Se não atingir as metas, ajustar só o prompt e registrar as tentativas.
- **`finish`, não `close`**: `close` também dispara em desconexão.
- **Nunca logar `error.message`** de erros da análise: ela pode conter o fato (research R3).
- **Contratos da 008**: anotar no topo que as ferramentas mudaram aqui, e que a T033 da 008 passa a ser o SC-007.

## Riscos

| Risco | Tratamento |
|---|---|
| O modelo guarda pedidos pontuais ou deixa passar fatos | medição antes da integração; na dúvida, `hasLearning` false |
| Segredo sem formato reconhecível | só o prompt protege; registrado como limite (research R6) |
| O agente diz que guardou, ou que não consegue | orientação na descrição da ferramenta; conferir no quickstart |
| Fato errado gravado sem a pessoa saber | linha no log com o id; `forget_preference` quando ele for lembrado |
| Correção não apaga o antigo | vale o mais recente, como na 008 |
| Segundo fato da mesma mensagem se perde | consequência do formato pedido |
