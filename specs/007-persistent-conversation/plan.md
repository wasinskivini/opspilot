# Implementation Plan: Conversa persistente no `POST /chat`

**Branch**: `007-persistent-conversation` | **Date**: 2026-12-11 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/007-persistent-conversation/spec.md`

## Summary

O `POST /chat` passa a aceitar e devolver `conversationId`. As mensagens ficam numa tabela `messages`,
na mesma base SQLite, atrás de um contrato `ConversationStore` (`create`, `append`, `lastMessages`)
separado do `OpsStore`.

As 12 mensagens anteriores entram no prompt por um decorador, `withHistory`, aplicado por fora da
estratégia já resolvida (e da reflexão). Nenhuma estratégia muda.

Uma função `runChat`, na camada de agente, carrega o histórico, executa, grava a troca só se a
execução terminou dentro do prazo e acrescenta `metrics.historyMessages`. A rota continua validando, chamando e traduzindo erros.

## Technical Context

**Language/Version**: TypeScript ESM (`strict: true`) sobre Node.js 22 LTS (v22.23.4 local)

**Primary Dependencies**: nenhuma nova. `express`, `zod` 4, `node:sqlite`, `node:crypto`
(`randomUUID`)

**Storage**: SQLite em `OPSPILOT_DB`, tabela nova `messages` com índice; `:memory:` nos testes e com
`--store memory`

**Testing**: `node:test` via `tsx`. Store em `:memory:` (arquivo temporário só para reabertura e base
antiga); HTTP com a estratégia falsa já usada na 003; reflexão com `ScriptedModel`

**Target Platform**: servidor local em macOS/Linux, Node 22

**Project Type**: serviço web + CLIs de um agente LangGraph (projeto único em `src/`)

**Performance Goals**: leitura + gravação da conversa < 100 ms com 1.000 mensagens (SC-008). O
protótipo mediu menos de 1 ms

**Constraints**:
- arena, bench e MCP sem mudança de comportamento nem de saída;
- nada gravado em 504, 500 ou desconexão durante a execução;
- sem histórico, a entrada da estratégia é idêntica à de hoje;
- `npm test` sem rede e sem tocar `data/`

**Scale/Scope**: 5 módulos novos, 1 tabela, 1 campo no pedido, 2 na resposta, 1 código de erro

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Princípio | Status | Como o plano atende |
|---|---|---|
| I. Agent-First | ✅ (com nota) | O histórico é contexto da execução, não uma capacidade operacional nova. Entra como decorador de estratégia, como a reflexão (002), sem abstração acima do grafo. |
| II. Camadas | ✅ | Rota (Controller) → `runChat`/`withHistory` (Agent) → `ConversationStore` (Model). A rota recebe o store injetado e só o repassa. SQL apenas em `src/store/`. |
| III. Validação | ✅ | `conversationId` no `ChatRequest`; resposta e erro 404 nos schemas de saída; linhas da base validadas por `ConversationMessage` na leitura. |
| IV. Erros como classes | ✅ | `ConversationNotFoundError` é `DomainError`; só `src/http/errors.ts` o traduz para 404. |
| V. Test-First | ✅ | Cada módulo novo nasce com teste, em `:memory:`, sem LLM nem rede. |
| VI. Funções puras | ✅ | `composeInput` é pura; relógio, gerador de id e store são injetados. |
| VII. Sem secrets | ✅ | Nenhuma variável nova. As mensagens ficam na base local, em `data/`, ignorada pelo git. |
| Stack | ✅ | Sem dependência nova. O checkpointer SQLite do LangGraph foi descartado por exigir driver externo (research R4). |

**Re-check pós-design (Phase 1)**: sem violações. Complexity Tracking não se aplica.

## Project Structure

### Documentation (this feature)

```text
specs/007-persistent-conversation/
├── plan.md
├── research.md                  # R1–R10
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── http-chat.md             # delta do contrato da 003
│   ├── conversation-store.md
│   └── history.md               # withHistory, texto composto, runChat
├── checklists/requirements.md
└── tasks.md                     # /speckit-tasks (ainda não criado)
```

### Source Code (repository root)

```text
src/domain/
├── schemas.ts                        # + MessageRole, ConversationMessage, NewMessage
└── errors.ts                         # + ConversationNotFoundError

src/store/
├── sqlite-db.ts                      # NOVO: abertura comum (pasta, conexão, DDL, colunas, tradução de erro)
├── sqlite-ops-store.ts               # passa a usar sqlite-db.ts; sem mudança de comportamento
├── conversation-store.ts             # NOVO: interface ConversationStore
├── sqlite-conversation-store.ts      # NOVO: tabela messages
└── sqlite-conversation-store.test.ts # NOVO

src/agents/
├── history.ts                        # NOVO: HISTORY_LIMIT, composeInput, withHistory
├── history.test.ts                   # NOVO
├── conversation.ts                   # NOVO: runChat
└── conversation.test.ts              # NOVO

src/http/
├── schemas.ts                        # ChatRequest, ChatResponse, ErrorBody
├── errors.ts                         # ConversationNotFoundError → 404
├── errors.test.ts                    # + caso 404
├── server.ts                         # + opção conversations; a rota chama runChat
└── server.test.ts                    # harness com :memory:; casos de conversa

src/index.ts                          # abre e fecha o SqliteConversationStore junto com a base
CLAUDE.md                             # conversa no /chat, tabela messages, seed preserva conversas
```

Sem mudança em `react.ts`, `plan-and-execute.ts`, `reflection.ts`, `prompts.ts`, `src/agents/index.ts`,
`src/arena.ts`, `src/bench.ts`, `src/mcp/` e `src/scripts/seed.ts`.

**Structure Decision**: projeto único em `src/`. Os módulos novos ficam nas camadas que já existem; não
há pasta nova.

## Implementation Notes

- **Ordem segura**:
  1. extrair `sqlite-db.ts`, com `sqlite-ops-store.test.ts` verde **sem ser tocado** (prova que o
     refactor não mudou nada);
  2. domínio e `SqliteConversationStore`;
  3. `history.ts` e `conversation.ts`;
  4. HTTP e `src/index.ts`;
  5. `CLAUDE.md`.
- **Primeiro teste do store**: ida e volta de texto especial, para fechar o ponto do NUL (research R10).
- **Rota**: `resolveStrategy` (422) continua antes de `runWithDeadline`; dentro dele, `runChat` com o
  `signal` do prazo. O 404 sai do `runChat`, antes de qualquer execução.
- **Conferir o sinal antes de gravar** é obrigatório: as estratégias não lançam quando interrompidas,
  devolvem `stoppedBy: "error"` (research R6). O teste de 504 deve esperar a estratégia falsa terminar
  e só então conferir que a tabela continua vazia.
- **Testes existentes que mudam de expectativa** em `server.test.ts`, por causa do contrato novo:
  - os que comparam o corpo inteiro com o resultado da estratégia passam a esperar também
    `conversationId` e `metrics.historyMessages`;
  - o de `timeoutMs` inválido precisa passar `conversations`, senão lança pelo motivo errado.
- **Referência do usuário** (recebida no `/speckit-implement`): o `runChat` segue o nome, a ordem e o
  retorno dela. Duas diferenças: a pergunta é gravada junto com a resposta, depois da execução (FR-013,
  FR-014), e o histórico entra por `withHistory`, não como parâmetro de `strategy.run` (FR-008).
- **`src/index.ts`**: se a segunda conexão falhar, fechar a primeira antes de sair com código 2. Com
  `--store memory`, o caminho das conversas é `":memory:"`.

## Complexity Tracking

Nenhuma violação da constituição; seção não se aplica.
