# Implementation Plan: Memória semântica por usuário

**Branch**: `008-semantic-memory` | **Date**: 2026-12-11 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/008-semantic-memory/spec.md`

## Summary

O `POST /chat` ganha `userId`. Com ele, até 3 fatos da pessoa, próximos em sentido da mensagem, entram no
prompt por composição, e o agente ganha as ferramentas `remember` e `forget`, presas a esse usuário.

Os fatos ficam na tabela `memories`, na mesma base SQLite, com a representação em BLOB. O cálculo é local,
com `@huggingface/transformers`, carregado só no primeiro uso.

O modelo pedido (all-MiniLM-L6-v2) foi medido em português e reprovou nas duas metas da spec. O usuário
escolheu o `paraphrase-multilingual-MiniLM-L12-v2` quantizado, que passou com os mesmos limites
([research.md](./research.md) R1).

## Technical Context

**Language/Version**: TypeScript ESM (`strict: true`) sobre Node.js 22 LTS

**Primary Dependencies**: **nova** `@huggingface/transformers@^4.3.2` (traz `onnxruntime-node`). As demais já
existem

**Storage**: SQLite em `OPSPILOT_DB`, tabela nova `memories`; modelo em `data/models` (ignorada pelo git)

**Testing**: `node:test` via `tsx`, com cálculo falso e base `:memory:`. Um teste com o modelo real, pulado
se ele não estiver na máquina

**Target Platform**: servidor local em macOS/Linux. Medido só em macOS arm64

**Project Type**: serviço web + CLIs de um agente LangGraph (projeto único em `src/`)

**Performance Goals**: recall < 200 ms com 1.000 fatos (SC-007). Medido: 4,7 ms

**Constraints**:
- sem `userId`, nada muda, e o modelo não é carregado;
- `npm test` sem rede;
- os textos não saem da máquina para o cálculo;
- falha ou lentidão da memória não derruba o pedido;
- arena, bench e MCP sem mudança

**Scale/Scope**: 4 módulos novos e 1 script, 1 tabela, 1 campo no pedido, 2 ferramentas

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Princípio | Status | Como o plano atende |
|---|---|---|
| I. Agent-First | ✅ | `remember` e `forget` são ferramentas do grafo. O recall é contexto, por decorador, como o histórico (007). |
| II. Camadas | ✅ (com nota) | `src/memory/` é da camada Store: SQL com as mesmas regras, sem conhecer agente nem HTTP. A pasta é a pedida pelo usuário; a constituição restringe a camada, não o diretório (research R5). |
| III. Validação | ✅ | `UserId`, `Fact` e o id validados por zod na entrada; linhas da base validadas na leitura. |
| IV. Erros como classes | ✅ | `MemoryNotFoundError` e `MemoryUnavailableError`, traduzidos no formato das ferramentas. |
| V. Test-First | ✅ | Cálculo falso e `:memory:`. O teste com o modelo de proximidade real não usa LLM nem rede. |
| VI. Funções puras | ✅ | `selectRecall`, `findDuplicate` e `composeWithMemories` são puras; cálculo, relógio e carga são injetados. |
| VII. Sem secrets | ✅ | Nenhuma variável nova. `remember` orienta a não gravar segredos, mas isso depende do modelo. |
| Stack | ✅ (com nota) | Dependência nova que não conflita com a tabela: não é driver de banco, framework HTTP nem chamada à OpenAI. Sugestão: emenda MINOR registrando-a. |

**Re-check pós-design (Phase 1)**: sem violações. Complexity Tracking não se aplica.

## Ajustes na spec (aplicados)

Pontos que o plano mudou em relação ao pedido original. Aprovados pelo usuário e levados para a spec em
2026-12-11 (T001), junto do limite exclusivo do recall (`score > 0.3`):

1. **Modelo**: registrar em Clarifications a troca pelo multilíngue e a medição, e retirar o risco "a medir
   no plano" de Assumptions.
2. **Correção abaixo de 0,92** (User Story 3): "me chame de Vini" → "me chame de Vinicius" dá 0,881 e **não**
   substitui sozinho. Novo cenário: o agente apaga o fato antigo e grava o novo; se os dois ficarem, vale o
   mais recente (FR-007 passa a exigir a data de cada fato).
3. **Forma do fato** (FR-011): escrito em primeira pessoa, com as palavras da pessoa.
4. **Lentidão** (FR-019): recall acima de 10 s é tratado como falha, e o pedido segue sem memória.

## Project Structure

### Documentation (this feature)

```text
specs/008-semantic-memory/
├── plan.md
├── research.md              # R1–R11, com as medições e o conjunto de referência
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── http-chat.md         # delta da 007
│   └── memory.md            # store, cálculo, texto composto, ferramentas
├── checklists/requirements.md
└── tasks.md                 # /speckit-tasks (ainda não criado)
```

### Source Code (repository root)

```text
src/memory/                        # NOVA pasta, camada Store
├── embeddings.ts                  # singleton preguiçoso, modelo e revisão fixados
├── embeddings.test.ts
├── memory-store.ts                # MemoryStore, SqliteMemoryStore, selectRecall, findDuplicate
├── memory-store.test.ts
├── recall.semantic.test.ts        # modelo real; pulado se ausente
└── testing/fake-embed.ts

src/agents/
├── memory.ts                      # composeWithMemories, withMemories, recallOrNothing
├── memory.test.ts
├── memory-tools.ts                # remember e forget presas ao userId
├── memory-tools.test.ts
├── conversation.ts                # runChat: + userId, + memories
└── conversation.test.ts

src/domain/schemas.ts, errors.ts   # UserId, Fact, MemoryId, Memory; dois erros
src/http/schemas.ts, server.ts     # userId; ferramentas por pedido; opção memories
src/http/server.test.ts, errors.test.ts
src/index.ts, index.test.ts        # openStores abre e fecha a memória
src/scripts/model.ts               # npm run model
package.json, CLAUDE.md
```

Sem mudança em `react.ts`, `plan-and-execute.ts`, `reflection.ts`, `history.ts`, `tools.ts`, `prompts.ts`,
`src/arena.ts`, `src/bench.ts`, `src/mcp/`, `src/scripts/seed.ts` e nos stores existentes.

**Structure Decision**: projeto único em `src/`. `src/memory/` foi pedida pelo usuário e reúne o cálculo e o
store; o que é de agente fica em `src/agents/`.

## Implementation Notes

- **Ordem segura**: domínio → `memory-store.ts` com cálculo falso → `embeddings.ts`, `npm run model` e teste
  semântico → ferramentas e decorador → `runChat` e HTTP → `index.ts` → documentação.
- **Teste semântico cedo**: repete a medição de R1 dentro do projeto. Se divergir, parar antes do restante.
- **Limites exatos só nas funções puras**: em `Float32`, 0,92 fica acima do limite (research R7).
- **`runChat`**: conferir o sinal também depois do recall, que pode ter esperado o modelo carregar.
- **Log de falha**: só o tipo e a mensagem do erro, nunca a mensagem da pessoa nem os fatos.
- **`npm test` e `data/`**: o teste semântico só lê `data/models`, com `local_files_only`.
- **Depois de instalar**: se o `npm install` bloquear os scripts do `onnxruntime-node`, o teste semântico
  mostra se isso importa na máquina em uso.

## Riscos

| Risco | Tratamento |
|---|---|
| SC-001 exatamente na meta, sem folga | o teste semântico mantém a medição visível; pares reais que falharem entram no conjunto |
| o modelo de linguagem não usar `remember`, ou gravar em 3ª pessoa | quickstart passo 3 (SC-003); o ajuste é na descrição da ferramenta |
| o planner tratar "me chame de Vini" como conversa e não gravar | quickstart passo 3, também com `plan-and-execute` |
| Linux não verificado | registrar no `CLAUDE.md` até ser testado |

## Complexity Tracking

Nenhuma violação da constituição; seção não se aplica.
