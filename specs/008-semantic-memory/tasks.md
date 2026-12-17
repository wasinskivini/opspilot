---

description: "Task list: Memória semântica por usuário"
---

# Tasks: Memória semântica por usuário

**Input**: Design documents from `specs/008-semantic-memory/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: pedidos explicitamente (pedido original: "recall acha fato sem palavra em comum"; spec FR-022 e
FR-023; constituição, princípio V). Em cada fase, os testes vêm antes da implementação e devem falhar
primeiro, salvo onde a tarefa diz que eles só comprovam algo já entregue.

**Organization**: tarefas agrupadas por user story. US1 entrega gravar e lembrar; US2, US3 e US4 dependem
dela.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivo diferente, sem dependência de tarefa incompleta)
- **[Story]**: história da spec (US1, US2, US3, US4)
- Projeto único: tudo em `src/` na raiz do repositório

---

## Phase 1: Setup

**Purpose**: spec alinhada ao plano, linha de base e dependência nova

- [X] T001 Com a aprovação explícita do usuário, aplicar em `specs/008-semantic-memory/spec.md` os 4 itens de plan.md, "Ajustes pendentes na spec" (modelo multilíngue, correção abaixo de 0,92, fato em primeira pessoa, recall acima de 10 s). Sem a aprovação, parar aqui e perguntar: T015, T024, T026 e T029 implementam esses itens
- [X] T002 Rodar `npm run typecheck` e `npm test` e confirmar que estão verdes. Gravar numa pasta temporária, fora do repositório, o `shasum` dos arquivos que não podem mudar: `src/agents/react.ts`, `src/agents/plan-and-execute.ts`, `src/agents/reflection.ts`, `src/agents/history.ts`, `src/agents/tools.ts`, `src/agents/tools.test.ts`, `src/agents/prompts.ts`, `src/agents/index.ts`, `src/arena.ts`, `src/arena.test.ts`, `src/bench.ts`, `src/bench.test.ts`, `src/scripts/seed.ts`, `src/mcp/*.ts` e `src/store/*.ts`
- [X] T003 Instalar `@huggingface/transformers@^4.3.2` como dependência de produção, atualizando `package.json` e `package-lock.json`, e confirmar que typecheck e testes seguem verdes. Se o npm avisar que bloqueou scripts de instalação, não os liberar: T012 mostra se eles fazem falta (research R11) (depende de T002)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: tipos, erros e o cálculo de proximidade

**⚠️ CRITICAL**: nenhuma história começa antes desta fase

- [X] T004 [P] Acrescentar em `src/domain/schemas.ts`: `UserId` (data-model.md `UserId`), `MemoryId` (data-model.md `Memory.id`), `Fact` (data-model.md `Memory.fact`), `Memory` com a data (data-model.md `Memory.createdAt`) e `RecalledMemory` (data-model.md `RecalledMemory.score`). Em `src/domain/errors.ts`: `MemoryNotFoundError` (`MEMORY_NOT_FOUND`) e `MemoryUnavailableError` (`MEMORY_UNAVAILABLE`), com mensagens em português e sem o texto de fatos
- [X] T005 [P] Criar `src/memory/testing/fake-embed.ts`: um `Embed` falso em que cada texto recebe um vetor de 384 posições, normalizado, definido pelo teste. Texto não definido recebe um vetor ortogonal aos demais. Deve contar as chamadas e permitir simular falha e demora
- [X] T006 Escrever `src/memory/embeddings.test.ts` (deve falhar: o módulo não existe) com uma carga falsa em `createEmbed`: chamadas simultâneas carregam uma vez; falha na carga não fica guardada, e a chamada seguinte tenta de novo; importar o módulo não carrega nada; o vetor devolvido é uma cópia (contracts/memory.md, "Casos de teste", cálculo)
- [X] T007 Implementar `src/memory/embeddings.ts` conforme contracts/memory.md e research R1 e R3: modelo, `dtype: "q8"` e revisão fixados em constantes; `import()` dinâmico da biblioteca; cache em `./data/models`; `pooling: "mean"` e `normalize: true`; `loadModel({ localOnly })`; `embed` como singleton. Fazer T006 passar (depende de T003, T006)
- [X] T008 Criar `src/scripts/model.ts` e o script `model` em `package.json` (`tsx src/scripts/model.ts`): baixa e carrega o modelo, confere que a saída tem 384 posições e imprime a pasta. Falha → mensagem sem stack e código 2. Rodar `npm run model` uma vez (baixa cerca de 130 MB para `data/models`) (depende de T007)

**Checkpoint**: cálculo disponível e testado; nada ligado ao `/chat` ainda.

---

## Phase 3: User Story 1 - O copiloto lembra do que importa, em qualquer conversa (Priority: P1) 🎯 MVP

**Goal**: com `userId`, o agente grava fatos com `remember`, e os mais próximos em sentido acompanham cada
mensagem, em qualquer conversa.

**Independent Test**: gravar um fato, abrir uma conversa nova com o mesmo `userId` e uma pergunta de sentido
próximo, sem palavra em comum, e conferir que o fato chega à execução.

### Tests for User Story 1 ⚠️

> **NOTE: escrever primeiro e ver falhar**

- [X] T009 [P] [US1] Escrever `src/memory/memory-store.test.ts` com cálculo falso: `selectRecall` nos limites exatos (0,3 não entra, 0,3001 entra), top-3 em ordem e empate pelo mais recente; `remember` cria e `recall` encontra; usuário sem fatos não chama o cálculo; `Fact` inválido recusado sem gravar; `CHECK` do tamanho do BLOB; varredura de SQL só literal em `memory-store.ts`. Em arquivo temporário: reabertura; base anterior à feature, com incidente e conversa, sem perda de dados; `reset()` e `restore()` do `SqliteOpsStore` não apagam memórias; 1.000 fatos em menos de 200 ms
- [X] T010 [P] [US1] Escrever `src/agents/memory.test.ts` para `composeWithMemories` e `withMemories`: sem fatos, entrada idêntica; uma linha JSON por fato, com id e data; fato com quebra de linha ou com "Pedido:" continua numa linha só; regras de uso presentes; `withHistory(withMemories(withReflection(base)))` entrega fatos e histórico à estratégia, ao crítico e à regeneração (`ScriptedModel`)

### Implementation for User Story 1

- [X] T011 [US1] Implementar em `src/memory/memory-store.ts` a interface `MemoryStore`, as constantes de data-model.md ("Constantes"), `selectRecall` e o `SqliteMemoryStore` com `remember` (só criação, por enquanto) e `recall`, sobre `openSqlite`/`inTransaction` de `src/store/sqlite-db.ts`. Esquema de data-model.md, "Esquema SQLite", incluindo a restrição de data-model.md `memories.embedding`. O cálculo acontece antes da transação, e os bytes lidos são copiados antes de virar `Float32Array`. Fazer T009 passar (depende de T004, T005, T009)
- [X] T012 [US1] Escrever `src/memory/recall.semantic.test.ts` com o modelo real e `localOnly`, sobre `SqliteMemoryStore(":memory:")`: um caso isolado, com um único par sem nenhuma palavra em comum (o teste verifica isso antes de medir), e o conjunto de research R1 com as metas do SC-001 e do SC-002. Sem o modelo em `data/models`, pular com a instrução `npm run model`; qualquer outra falha reprova. **Ponto de parada**: se as metas não forem atingidas, interromper e relatar os números antes de T013 (depende de T008, T011)
- [X] T013 [US1] Implementar `composeWithMemories` e `withMemories` em `src/agents/memory.ts`, com o texto de contracts/memory.md. Fazer T010 passar (depende de T010)
- [X] T014 [P] [US1] Escrever `src/agents/memory-tools.test.ts` para `remember`: grava para o usuário da closure; devolve `{ memory, replaced }`; o schema tem só `fact`, e um `userId` nos argumentos não muda o usuário; erro de domínio no formato `{ error: { code, message } }`; a descrição cumpre as 6 regras, pede primeira pessoa e proíbe segredos
- [X] T015 [US1] Implementar `createMemoryTools(memories, userId)` em `src/agents/memory-tools.ts` com `remember`, usando `runOp`/`opText` de `src/agents/ops-tool-defs.ts` e a descrição de contracts/memory.md, sem a frase que cita `forget` (entra em T026). Fazer T014 passar (depende de T011, T014)
- [X] T016 [US1] Acrescentar os casos da US1 (devem falhar). Em `src/agents/conversation.test.ts`: com `userId`, os fatos chegam à estratégia; a troca gravada não contém fatos; id de conversa desconhecido rejeita sem fazer recall; sinal abortado durante o recall não executa nem grava. Em `src/http/server.test.ts`: harness com `SqliteMemoryStore(":memory:")` e cálculo falso em `memories`; fato gravado numa conversa e lembrado em outra; as duas estratégias do harness e `reflect: true` recebem o fato. Em `src/index.test.ts`: a memória sobrevive a fechar e reabrir com `sqlite`, é descartada com `memory`, e uma tabela `memories` incompatível fecha as conexões já abertas (depende de T013, T015)
- [X] T017 [US1] Em `src/agents/conversation.ts`, acrescentar data-model.md `ChatInput.userId` e data-model.md `ChatContext.memories`, na sequência de contracts/memory.md: carregar a conversa → recall → conferir o sinal → executar `withHistory(withMemories(strategy))` → conferir o sinal → gravar (depende de T016)
- [X] T018 [US1] Em `src/http/schemas.ts`, acrescentar data-model.md `ChatRequest.userId` com as mensagens de contracts/http-chat.md. Em `src/http/server.ts`, acrescentar data-model.md `ChatAppOptions.memories` e, só com `userId`, somar `createMemoryTools(memories, userId)` às ferramentas passadas a `resolveStrategy` (depende de T017)
- [X] T019 [US1] Em `src/index.ts`, abrir o `SqliteMemoryStore` em `openStores` (data-model.md `OpenedStores.memories`), com o `embed` real, que só carrega no primeiro uso; fechar as conexões já abertas se a terceira falhar; passar a `createApp`. Fazer T016 passar; rodar `npm run typecheck` e `npm test` (depende de T018)

**Checkpoint**: gravar e lembrar funcionam de ponta a ponta no servidor (MVP).

---

## Phase 4: User Story 2 - Cada pessoa tem a sua memória (Priority: P1)

**Goal**: nada de uma pessoa alcança outra, e quem não se identifica usa o copiloto como hoje.

**Independent Test**: fatos parecidos para dois usuários; a busca de um nunca traz o do outro.

> Estes testes comprovam o que a US1 entregou. Se algum falhar, corrigir no módulo indicado.

- [X] T020 [P] [US2] Acrescentar a `src/memory/memory-store.test.ts`: B não recebe fato de A, mesmo com similaridade 1; o mesmo texto para A e B gera dois registros; `vini` e `Vini` são pessoas diferentes. Correção, se preciso, em `src/memory/memory-store.ts`
- [X] T021 [P] [US2] Acrescentar a `src/http/server.test.ts`: sem `userId`, a entrada é idêntica à de hoje, as ferramentas recebidas pela fábrica da estratégia não incluem as de memória e o cálculo não é chamado; com `userId`, elas estão lá; dois pedidos simultâneos de pessoas diferentes não se misturam; mensagem pedindo para agir como A, num pedido de B, grava para B; uma conversa iniciada por A e continuada por B usa as memórias de B. Correção, se preciso, em `src/http/server.ts`
- [X] T022 [P] [US2] Acrescentar a `src/http/errors.test.ts` as issues de `userId` `null`, número, vazio, só espaços e com 129 caracteres (contracts/http-chat.md, "400: casos novos"), e o aceite de 128. Correção, se preciso, em `src/http/schemas.ts`

**Checkpoint**: US1 e US2 completas. É o mínimo para mais de uma pessoa usar.

---

## Phase 5: User Story 3 - Corrigir e esquecer (Priority: P2)

**Goal**: variações quase idênticas substituem o fato, e `forget` apaga de vez.

**Independent Test**: gravar uma variação acima de 0,92 e ver um só registro, com o texto novo; apagar e ver
que o fato não volta.

### Tests for User Story 3 ⚠️

- [X] T023 [P] [US3] Acrescentar a `src/memory/memory-store.test.ts` (devem falhar): `findDuplicate` nos limites exatos (0,92 não, 0,9201 sim) e a mais próxima entre várias; substituição mantém o id, troca texto, vetor e data, e devolve o texto antigo em `replaced`; abaixo do limite ficam os dois; duplicata de outra pessoa não é tocada; dois `remember` iguais e simultâneos deixam um registro; `forget` apaga; id inexistente, malformado ou de outra pessoa → o mesmo `MemoryNotFoundError`, sem apagar; o id apagado não é reutilizado, nem depois de reabrir
- [X] T024 [P] [US3] Acrescentar a `src/agents/memory-tools.test.ts` (devem falhar): `forget` devolve `{ forgotten }`; `MEMORY_NOT_FOUND` no formato de erro; schema só com `id` no formato `MEM-NNN`; as 6 regras; a descrição de `remember` orienta a apagar o fato antigo numa correção

### Implementation for User Story 3

- [X] T025 [US3] Implementar em `src/memory/memory-store.ts` `findDuplicate`, a substituição em `remember` (ler, comparar e gravar numa única transação) e `forget`. Fazer T023 passar (depende de T023)
- [X] T026 [US3] Acrescentar `forget` a `createMemoryTools` em `src/agents/memory-tools.ts` e completar a descrição de `remember`, conforme contracts/memory.md. Fazer T024 passar (depende de T024, T025)
- [X] T027 [US3] Acrescentar a `src/http/server.test.ts` um fluxo com o ReAct real e `ScriptedModel`: gravar, corrigir com `forget` + `remember`, perguntar em outra conversa e ver só o fato novo no prompt; `remember` e `forget` aparecem no `trace`. Correção, se preciso, em `src/http/server.ts` (depende de T026)

**Checkpoint**: memória corrigível, sem versões quase iguais.

---

## Phase 6: User Story 4 - O copiloto funciona mesmo sem a memória (Priority: P2)

**Goal**: falha ou demora no cálculo não impede a resposta, e a memória volta sozinha.

**Independent Test**: com um cálculo que sempre falha, um pedido com `userId` recebe 200 sem memória, e a
falha fica no stderr.

### Tests for User Story 4 ⚠️

- [X] T028 [P] [US4] Acrescentar os casos de falha (devem falhar). Em `src/agents/memory.test.ts`, para `recallOrNothing`: falha → `[]` e uma linha no log, sem a mensagem nem fatos; demora além do limite injetado → `[]`, e o cálculo continua; sucesso não registra nada. Em `src/memory/memory-store.test.ts`: falha do cálculo em `remember` e `recall` → `MemoryUnavailableError`, sem gravar. Em `src/agents/memory-tools.test.ts`: `remember` devolve `MEMORY_UNAVAILABLE`. Em `src/http/server.test.ts`: cálculo fora do ar → 200, com a mesma entrada de um pedido sem memória; cálculo que volta → o pedido seguinte lembra, sem reiniciar

### Implementation for User Story 4

- [X] T029 [US4] Em `src/memory/memory-store.ts`, traduzir a falha do cálculo em `MemoryUnavailableError`, guardando a causa. Em `src/agents/memory.ts`, implementar `recallOrNothing` com limite de 10 s e log injetado (só tipo e mensagem do erro). Em `src/agents/conversation.ts`, usá-lo no lugar do recall direto, com o stderr como padrão. Fazer T028 passar (depende de T028)

**Checkpoint**: as quatro histórias completas.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T030 [P] Atualizar `CLAUDE.md`: `userId` e as ferramentas de memória na linha `npm run dev`, com o link do contrato; a linha `npm run model`; `npm run seed` preserva memórias; em Ambiente, a tabela `memories`, o modelo em `data/models`, o acesso a `huggingface.co` só no primeiro uso ou no `npm run model`, e que Linux não foi verificado; em Stack, a dependência nova; em Convenções, `src/memory/` como parte da camada Model
- [X] T031 [P] Acrescentar no topo de `specs/007-persistent-conversation/contracts/http-chat.md` a referência ao delta da 008
- [X] T032 Rodar `npm run typecheck` e `npm test` em duas situações: com o modelo presente e com `data/models` renomeada temporariamente (o teste semântico deve aparecer como pulado, e nenhuma pasta nova deve surgir em `data/`). Comparar o `shasum` de T002: todos os arquivos da lista devem estar iguais
- [ ] T033 Executar os passos 3 a 5 de `specs/008-semantic-memory/quickstart.md` com o modelo de linguagem real (usa a chave do OpenRouter e tem custo; pedir confirmação antes), incluindo `plan-and-execute`. Para o SC-003, 10 repetições com pelo menos 9 acertos; abaixo disso, ajustar a descrição de `remember` em `src/agents/memory-tools.ts` ou o texto composto em `src/agents/memory.ts` e repetir. Registrar o resultado no fim deste arquivo

---

## Dependencies & Execution Order

### Phase Dependencies

```text
Setup (T001–T003) → Foundational (T004–T008) → US1 (T009–T019) ─┬─ US2 (T020–T022) ─┐
                                                                ├─ US3 (T023–T027) ─┼─ Polish (T030–T033)
                                                                └─ US4 (T028–T029) ─┘
```

- **T001** depende da aprovação do usuário e bloqueia o restante.
- **T012** é um ponto de parada: sem as metas, não seguir para o prompt e as ferramentas.
- **US2, US3 e US4** dependem só da US1, mas editam arquivos em comum (`memory-store.test.ts`,
  `memory-tools.test.ts`, `server.test.ts`, `memory-store.ts`). Para uma pessoa só, seguir a ordem do
  arquivo.

### Within Each User Story

Testes → implementação → `npm run typecheck` e `npm test` verdes antes da próxima história.

### Parallel Opportunities

- **Foundational**: T004 e T005.
- **US1**: T009 e T010; T014 pode ser escrita enquanto T013 é feita.
- **US2**: T020, T021 e T022.
- **US3**: T023 e T024.
- **Polish**: T030 e T031.

## Parallel Example: User Story 2

```text
Task: "T020 isolamento no store em src/memory/memory-store.test.ts"
Task: "T021 isolamento e ausência de userId em src/http/server.test.ts"
Task: "T022 validação de userId em src/http/errors.test.ts"
```

---

## Implementation Strategy

### MVP First

Setup + Foundational + **US1**: o copiloto grava e lembra entre conversas. Nesse ponto ainda não há
`forget` nem substituição de duplicatas, e uma falha no cálculo responde 500. Parar e validar.

### Incremental Delivery

1. US1 → gravar e lembrar.
2. US2 → isolamento comprovado. É P1: não usar com mais de uma pessoa antes dela.
3. US3 → corrigir e esquecer.
4. US4 → falha da memória não derruba o chat. Necessária antes do uso em plantão.
5. Polish → documentação e validação com modelo real.

## Notes

- Limites exatos só são testados nas funções puras (research R7).
- `npm test` nunca baixa o modelo: o download acontece só em `npm run model` ou no primeiro uso do servidor.
- Commit só quando o usuário pedir; `git push` só com aprovação manual.

## Registro da implementação (2026-12-11)

- **T012**: SC-001 8/10 e SC-002 5/5 com o modelo real, sem rede.
- **T032**: 540 testes verdes com o modelo. Sem ele, o teste semântico e os dois de cache são pulados, e nada é
  criado em `data/`. Os 29 arquivos que não podiam mudar estão iguais.
- **Defeito achado na T032 e corrigido**: a biblioteca acessava a rede em toda carga do modelo, o que deixaria
  a memória fora do ar sem internet, mesmo com o modelo em cache. Ver research.md R4.
- **T033**: substituída. A ferramenta `remember`, que ela media, saiu na 009; o mesmo resultado passa a ser medido
  pelo SC-007 da 009 (`specs/009-learning-reflector/tasks.md`, T027).
