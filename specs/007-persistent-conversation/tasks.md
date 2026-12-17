---

description: "Task list: Conversa persistente no POST /chat"
---

# Tasks: Conversa persistente no `POST /chat`

**Input**: Design documents from `specs/007-persistent-conversation/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: pedidos explicitamente (pedido original: `testes ":memory:" + fake`; spec FR-021;
constituição, princípio V). Em cada fase, os testes vêm antes da implementação e devem falhar
primeiro, salvo onde a tarefa diz que eles só comprovam algo já entregue.

**Organization**: tarefas agrupadas por user story. US1 entrega a conversa; US2, US3 e US4 dependem
dela, mas são independentes entre si.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivo diferente, sem dependência de tarefa incompleta)
- **[Story]**: história da spec (US1, US2, US3, US4)
- Projeto único: tudo em `src/` na raiz do repositório

---

## Phase 1: Setup

**Purpose**: linha de base para provar, no fim, o que não mudou

- [X] T001 Rodar `npm run typecheck` e `npm test` na raiz e confirmar que estão verdes. Como o repositório ainda não tem commits, gravar fora dele (pasta temporária) o `shasum` dos arquivos que não podem mudar nesta feature: `src/store/sqlite-ops-store.test.ts`, `src/agents/react.ts`, `src/agents/plan-and-execute.ts`, `src/agents/reflection.ts`, `src/agents/prompts.ts`, `src/agents/index.ts`, `src/arena.ts`, `src/arena.test.ts`, `src/bench.ts`, `src/bench.test.ts`, `src/scripts/seed.ts` e `src/mcp/*.ts`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: o store de conversas, do qual todas as histórias dependem

**⚠️ CRITICAL**: nenhuma história começa antes desta fase

- [X] T002 Extrair de `src/store/sqlite-ops-store.ts` para `src/store/sqlite-db.ts` a abertura da base: criar a pasta, abrir com `timeout: 5000`, aplicar o DDL, conferir as colunas esperadas (`assertExpectedStructure`), fechar a conexão em caso de falha e traduzir o erro (`toUnavailable`). O `SqliteOpsStore` passa a usar o módulo e mantém nele só o esquema, as instruções e o seed, com as mesmas mensagens de erro. `src/store/sqlite-ops-store.test.ts` deve passar **sem nenhuma alteração** (research R2)
- [X] T003 [P] Acrescentar em `src/domain/schemas.ts` `MessageRole`, `ConversationMessage` e `NewMessage` (data-model.md `ConversationMessage.role`, data-model.md `ConversationMessage.content`, data-model.md `ConversationMessage.createdAt`), e em `src/domain/errors.ts` `ConversationNotFoundError` (código `CONVERSATION_NOT_FOUND`, propriedade `conversationId`, mensagem de contracts/http-chat.md, seção 404)
- [X] T004 Criar a interface `ConversationStore` em `src/store/conversation-store.ts`, com as regras de cada método em comentário (contracts/conversation-store.md) (depende de T003)
- [X] T005 Escrever `src/store/sqlite-conversation-store.test.ts` (deve falhar: a classe não existe) com os casos em `:memory:` de contracts/conversation-store.md, "Casos de teste". Começar pelo de texto especial, com um caso separado para cada item (aspas e `;`, emoji, quebra de linha, tabulação) e outro para NUL, que documenta o comportamento observado e fecha o ponto aberto em research R10. Os casos com arquivo ficam para T014 (depende de T004)
- [X] T006 Implementar `SqliteConversationStore` em `src/store/sqlite-conversation-store.ts` sobre `sqlite-db.ts`: DDL e índice de data-model.md, "Esquema SQLite"; `create` sem gravação; `append` em `BEGIN IMMEDIATE` com tudo ou nada; `lastMessages` com `ORDER BY id DESC LIMIT ?` invertido e linhas validadas por `ConversationMessage`; `now` e `newId` injetáveis. Fazer T005 passar e registrar o resultado do NUL em `specs/007-persistent-conversation/research.md` R10 (depende de T002, T005)

**Checkpoint**: store pronto e testado em `:memory:`; store de operações inalterado.

---

## Phase 3: User Story 1 - Continuar a conversa com o copiloto (Priority: P1) 🎯 MVP

**Goal**: o `/chat` devolve `conversationId`, e um pedido com ele recebe o histórico, em qualquer
estratégia e na reflexão.

**Independent Test**: com estratégia falsa, o segundo pedido da conversa entrega à execução a pergunta
e a resposta anteriores, em ordem, mais a mensagem nova.

### Tests for User Story 1 ⚠️

> **NOTE: escrever primeiro e ver falhar**

- [X] T007 [P] [US1] Escrever `src/agents/history.test.ts` com os casos de contracts/history.md para `composeInput` e `withHistory`, menos os de `runChat` (T008, T017). Incluir a reflexão real (`withReflection` + `ScriptedModel`): o crítico e a regeneração recebem o histórico, conferido em `model.received`
- [X] T008 [P] [US1] Escrever `src/agents/conversation.test.ts` para `runChat` sobre `SqliteConversationStore(":memory:")` e estratégia falsa: conversa nova devolve id e grava a troca; continuação entrega o histórico; são gravados a mensagem original (não o texto composto) e o `answer`; resposta parcial é gravada; id desconhecido rejeita sem rodar a estratégia; sinal abortado durante a execução, exceção e resultado fora do contrato não gravam nada
- [X] T009 [US1] Adaptar `src/http/server.test.ts` e acrescentar os casos da US1 (devem falhar):
  - harness com `SqliteConversationStore(":memory:")` passado em `conversations` e exposto aos testes;
  - os casos que comparam o corpo inteiro passam a esperar também `conversationId`, e os de prazo inválido passam `conversations`, para lançar pelo motivo certo;
  - casos novos: ids diferentes para duas conversas novas; mesmo id na continuação; histórico na ordem; isolamento entre duas conversas intercaladas; continuação com outra `strategy` e com `reflect: true`; `trace` igual ao da estratégia, sem histórico

### Implementation for User Story 1

- [X] T010 [P] [US1] Implementar `HISTORY_LIMIT`, `composeInput` e `withHistory` em `src/agents/history.ts`, com o texto de contracts/history.md. Fazer T007 passar
- [X] T011 [US1] Implementar `runChat` em `src/agents/conversation.ts`, na sequência de contracts/history.md. A conferência do sinal vem **depois** da execução e **antes** de `create`/`append`, porque a estratégia interrompida não lança (research R6). Fazer T008 passar (depende de T006, T010)
- [X] T012 [US1] Em `src/http/schemas.ts`, acrescentar data-model.md `ChatRequest.conversationId`, com as mensagens de contracts/http-chat.md ("400: casos novos"), e data-model.md `ChatResponse.conversationId`. Em `src/http/server.ts`, acrescentar data-model.md `ChatAppOptions.conversations` e fazer a rota chamar `runChat` dentro de `runWithDeadline`, mantendo `resolveStrategy` antes. A rota só repassa o store, sem chamar seus métodos. Fazer T009 passar (depende de T011)
- [X] T013 [US1] Em `src/index.ts`, abrir o `SqliteConversationStore` junto com a base (`OPSPILOT_DB` com `--store sqlite`, `":memory:"` com `--store memory`), passá-lo a `createApp` e fechá-lo no mesmo `close()`. Rodar `npm run typecheck` e `npm test` (depende de T012)

**Checkpoint**: conversa funcionando de ponta a ponta no servidor (MVP).

---

## Phase 4: User Story 2 - Retomar a conversa depois de um reinício (Priority: P1)

**Goal**: a conversa sobrevive ao reinício, convive com bases antigas e não é apagada pelo seed.

**Independent Test**: gravar numa base em arquivo temporário, fechar, reabrir e ler as mesmas mensagens,
na mesma ordem.

### Tests for User Story 2 ⚠️

- [X] T014 [P] [US2] Acrescentar a `src/store/sqlite-conversation-store.test.ts` os 4 casos "arquivo" de contracts/conversation-store.md, em diretório temporário: reabertura; base criada só pelo `SqliteOpsStore`, com incidente, que ganha a tabela sem perder dados; `reset()` e `restore()` que não apagam mensagens (FR-018); tabela `messages` incompatível → `StoreUnavailableError`. Comprovam o que T006 entregou; se algum falhar, corrigir em `src/store/sqlite-conversation-store.ts`
- [X] T015 [P] [US2] Acrescentar a `src/index.test.ts` os casos da abertura (devem falhar: a função não é exportada): com `sqlite` e arquivo temporário, a conversa gravada é lida depois de fechar e reabrir; com `memory`, ela é descartada; se a base das conversas for incompatível, o erro é `StoreUnavailableError` e a conexão de operações é fechada

### Implementation for User Story 2

- [X] T016 [US2] Em `src/index.ts`, exportar a abertura das bases recebendo o tipo e o caminho por parâmetro (sem ler `process.env` dentro dela) e fechar a primeira conexão se a segunda falhar, mantendo a saída com código 2. Fazer T015 passar (depende de T015)

**Checkpoint**: US1 e US2 completas; é o "persistente" do pedido.

---

## Phase 5: User Story 3 - Histórico limitado e visível (Priority: P2)

**Goal**: no máximo 12 mensagens acompanham a pergunta, e a resposta diz quantas foram.

**Independent Test**: 8 mensagens seguidas devolvem `historyMessages` 0, 2, 4, 6, 8, 10, 12 e 12.

### Tests for User Story 3 ⚠️

- [X] T017 [P] [US3] Cobrir a métrica em `src/agents/conversation.test.ts`: 0 numa conversa nova, tamanho do histórico na continuação, demais métricas iguais às da estratégia
- [X] T018 [P] [US3] Acrescentar a `src/http/server.test.ts` (devem falhar): a sequência de 8 pedidos com os valores acima; com 14 mensagens gravadas, a execução recebe da 3ª à 14ª, e as 14 continuam na base; os casos que comparam o corpo inteiro passam a esperar também `metrics.historyMessages`
- [X] T019 [P] [US3] Acrescentar a `src/store/sqlite-conversation-store.test.ts` o caso do SC-008: com 1.000 mensagens gravadas em arquivo temporário, `lastMessages(id, 12)` mais um `append` de troca levam menos de 100 ms. Comprova o que T006 entregou

### Implementation for User Story 3

- [X] T020 [US3] Acrescentar `historyMessages` no retorno de `runChat` (`src/agents/conversation.ts`) e exigi-lo na resposta em `src/http/schemas.ts` (data-model.md `ChatResponse.metrics`, com o teto vindo de `HISTORY_LIMIT`). `src/agents/strategy.ts` não muda. `src/arena.test.ts` e `src/bench.test.ts` devem passar sem alteração (FR-019)

**Checkpoint**: limite comprovado e métrica no contrato.

---

## Phase 6: User Story 4 - Erros claros e histórico coerente (Priority: P2)

**Goal**: conversa inexistente é 404, id inválido é 400, e um pedido que falha não altera a conversa.

**Independent Test**: com a estratégia falsa, provocar 400, 404, 422, 504 e 500 e conferir status,
código, ausência de execução e mensagens gravadas.

### Tests for User Story 4 ⚠️

- [X] T021 [P] [US4] Acrescentar a `src/http/errors.test.ts` (deve falhar) `ConversationNotFoundError` → 404 `CONVERSATION_NOT_FOUND`, com o corpo exato de contracts/http-chat.md, e as issues de `conversationId` `null`, número, vazio e só espaços
- [X] T022 [P] [US4] Acrescentar a `src/http/server.test.ts`:
  - 404 para id desconhecido, em menos de 1 s, sem execução, sem chamada ao modelo e sem gravação; rota inexistente continua `NOT_FOUND` (deve falhar até T023);
  - os 4 casos 400 de `conversationId` e 422 antes do 404, sem execução nem gravação;
  - 504: esperar a estratégia falsa terminar e só então conferir que nada foi gravado, numa conversa nova e numa existente, e que a existente aceita o próximo pedido;
  - cliente desconectado, exceção e resultado fora do contrato: nada gravado;
  - `append` que falha (um `ConversationStore` falso que rejeita) → 500 genérico, sem detalhes;
  - resposta parcial (`iteration-limit` e `error`) gravada e presente no histórico seguinte;
  - dois pedidos simultâneos na mesma conversa, terminando em ordem invertida: cada um viu só o histórico inicial, e as trocas ficam inteiras, na ordem de término

### Implementation for User Story 4

- [X] T023 [US4] Acrescentar a variante `CONVERSATION_NOT_FOUND` em `src/http/schemas.ts` (data-model.md `ErrorBody.conversationId`) e a tradução para 404 em `src/http/errors.ts`. Fazer T021 e T022 passar; se um caso de gravação falhar, corrigir em `src/agents/conversation.ts`

**Checkpoint**: as quatro histórias completas.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T024 [P] Atualizar `CLAUDE.md`: na linha `npm run dev`, `conversationId` no pedido e na resposta, `historyMessages` e o link de `specs/007-persistent-conversation/contracts/http-chat.md`; em `npm run seed`, que as conversas são preservadas; em Ambiente, a tabela `messages` e o `SqliteConversationStore`; em Convenções, o contrato `ConversationStore` na camada Model
- [X] T025 [P] Em `specs/003-chat-http-endpoint/contracts/http-chat.md`, acrescentar no topo a referência ao delta da 007 e marcar a garantia 7 ("Pedidos independentes") como substituída (FR-020)
- [X] T026 Rodar `npm run typecheck` e `npm test`; confirmar que `data/` não mudou com os testes e comparar o `shasum` de T001: todos os arquivos da lista devem estar iguais
- [ ] T027 Executar os passos 2 a 5 de `specs/007-persistent-conversation/quickstart.md` com modelo real (usa a chave do OpenRouter e tem custo; pedir confirmação antes). Para o SC-001, 10 repetições da conversa de referência com pelo menos 9 acertos; abaixo disso, ajustar o texto composto em `src/agents/history.ts` e repetir. Registrar o resultado no fim deste arquivo

---

## Dependencies & Execution Order

### Phase Dependencies

```text
Setup (T001) → Foundational (T002–T006) → US1 (T007–T013) ─┬─ US2 (T014–T016) ─┐
                                                           ├─ US3 (T017–T020) ─┼─ Polish (T024–T027)
                                                           └─ US4 (T021–T023) ─┘
```

- **US1** depende só da Foundational.
- **US2, US3 e US4** dependem da US1 e são independentes entre si. Três arquivos são comuns, então
  quem trabalhar em paralelo precisa combinar as edições: `src/http/server.test.ts` e
  `src/http/schemas.ts` (US3 e US4), e `src/store/sqlite-conversation-store.test.ts` (US2 e US3).

### Within Each User Story

Testes → implementação → gates (`npm run typecheck` e `npm test` verdes) antes da próxima história.

### Parallel Opportunities

- **Foundational**: T002 e T003.
- **US1**: T007 e T008; T010 pode começar junto com T009.
- **US2**: T014 e T015.
- **US3**: T017, T018 e T019.
- **US4**: T021 e T022.
- **Polish**: T024 e T025.

## Parallel Example: User Story 3

```text
Task: "T017 casos da métrica em src/agents/conversation.test.ts"
Task: "T018 sequência de 8 pedidos e limite de 12 em src/http/server.test.ts"
Task: "T019 desempenho com 1.000 mensagens em src/store/sqlite-conversation-store.test.ts"
```

---

## Implementation Strategy

### MVP First

Setup + Foundational + **US1**: o plantonista já continua uma conversa. O 404 ainda sai como 500
genérico até a US4, e a métrica só aparece na US3. Parar e validar antes de seguir.

### Incremental Delivery

1. US1 → conversa funcionando.
2. US2 → persistência comprovada. É P1: não considerar a feature entregue sem ela.
3. US3 → métrica e limite no contrato.
4. US4 → erros claros e histórico coerente nas falhas.
5. Polish → documentação e validação com modelo real.

## Notes

- Nenhuma dependência nova e nenhuma variável de ambiente nova.
- SQL só literal, com valores como parâmetros; `exec` só para DDL e controle de transação.
- Commit só quando o usuário pedir; `git push` só com aprovação manual.
