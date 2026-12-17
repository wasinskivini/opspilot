---

description: "Task list: Registro de pedidos com trace e logs estruturados"
---

# Tasks: Registro de pedidos com trace e logs estruturados

**Input**: Design documents from `specs/015-request-trace/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: pedidos pela constituição (princípio V) e pela spec (SC-001 a SC-007). Em cada fase, os testes vêm antes da
implementação e devem falhar primeiro, salvo onde a tarefa diz que eles só comprovam algo já entregue. Nenhum teste usa rede.

**Organization**: a fase 2 cria o store. A US1 registra e consulta os pedidos respondidos, a US2 os que falham, a US3 troca o log
do servidor por JSON, e a US4 garante que uma falha do registro ou do log nunca chega ao plantonista.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivo diferente, sem dependência de tarefa incompleta)
- **[Story]**: história da spec (US1 a US4)
- Projeto único: tudo em `src/` na raiz do repositório

---

## Phase 1: Setup

**Purpose**: linha de base

- [X] T001 Rodar `npm run typecheck` e `npm test` e confirmar que estão verdes, anotando o número de testes (918 no fim da 014).
  Numa pasta temporária, fora do repositório, gravar: (a) o `shasum` dos arquivos da lista "Não mudam" de
  `specs/015-request-trace/plan.md`; (b) uma cópia de `src/`, para refazer a referência se a pasta se perder; (c) para os 6
  pedidos de referência da 014 e para um 503, um 504, um 400, um 404 e um 422, com o `ChatOpenAI` real sobre provedor falso: o
  status, o corpo da resposta e os corpos enviados ao modelo. É a referência da FR-021

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: o store de pedidos existe e guarda qualquer desfecho

**⚠️ CRITICAL**: nenhuma história começa antes desta fase.

- [X] T002 Escrever `src/store/sqlite-request-store.test.ts` (deve falhar: o módulo não existe) com os casos de
  `specs/015-request-trace/contracts/request-store.md`, inclusive a falha num evento do meio sem deixar nada gravado (FR-008) e a
  base da 014 aberta sem perder dados
- [X] T003 Criar `RequestNotFoundError` em `src/domain/errors.ts` (data-model.md `RequestNotFoundError.code`); o contrato
  `RequestStore` e o schema `RequestRecord` em `src/store/request-store.ts`; e `SqliteRequestStore` em
  `src/store/sqlite-request-store.ts`, pelo `openSqlite` e `inTransaction` (research R3). Campos do pedido: data-model.md
  `requests.id`, data-model.md `requests.started_at`, data-model.md `requests.duration_ms`, data-model.md `requests.outcome`,
  data-model.md `requests.status`, data-model.md `requests.error_code`, data-model.md `requests.conversation_id`, data-model.md
  `requests.user_id`, data-model.md `requests.message`, data-model.md `requests.route`, data-model.md `requests.stopped_by`, data-model.md `requests.llm_calls`,
  data-model.md `requests.latency_ms`, data-model.md `requests.history_messages`, data-model.md `requests.prompt_tokens`,
  data-model.md `requests.model_used`, data-model.md `requests.context_breakdown` e data-model.md `requests.context_cuts`. Campos
  do evento: data-model.md `trace_events.request_id`, data-model.md `trace_events.seq`, data-model.md `trace_events.node`,
  data-model.md `trace_events.type` e data-model.md `trace_events.payload`

**Checkpoint**: o store grava e lê de volta; nada o usa ainda.

---

## Phase 3: User Story 1 - Reabrir um pedido depois que ele terminou (Priority: P1) 🎯 MVP

**Goal**: toda resposta do `/chat` traz `requestId`, e `GET /requests/:id` devolve o registro e o trace de um pedido respondido.

**Independent Test**: mandar uma pergunta, guardar só o id, reabrir a base e consultar: `trace` e `metrics` iguais aos da
resposta.

### Tests for User Story 1 ⚠️

- [X] T004 [P] [US1] Em `src/http/errors.test.ts` (devem falhar): `RequestNotFoundError` e o `URIError` de uma URL malformada viram
  404 `REQUEST_NOT_FOUND`, com a mensagem de `specs/015-request-trace/contracts/http.md`; `ErrorBody` aceita e dispensa
  `requestId`; a mensagem da rota inexistente cita as duas rotas
- [X] T005 [P] [US1] Escrever `src/http/request-record.test.ts` (deve falhar: o módulo não existe): de uma resposta 200, completa e
  parcial, ao `RequestRecord`, e dele ao corpo do `GET`, com `trace` e `metrics` idênticos; campos sem valor em `null`
- [X] T006 [US1] Em `src/http/server.test.ts` (devem falhar), com um `SqliteRequestStore` em `:memory:` no harness: `requestId` igual
  no corpo e no cabeçalho em 200, 400, JSON malformado, 404, 413 e 422, e o id do cliente ignorado (FR-001, FR-002); `GET`
  devolve o mesmo trace e as mesmas métricas, com `message` (FR-005, FR-006, FR-013), logo depois da resposta (FR-009); pedidos
  simultâneos sem mistura; 404 para id inexistente, malformado (`/requests/%E0`) e de pedido recusado (FR-012, FR-014); o `GET` não
  chama o modelo nem grava (FR-015); outras rotas sem `requestId`; `createApp` sem `requests` é recusado

### Implementation for User Story 1

- [X] T007 [US1] Em `src/http/schemas.ts`, `requestId` em `ChatResponse` e, opcional, em `ErrorBody`, o corpo `REQUEST_NOT_FOUND` e
  `RequestResponse`; em `src/http/errors.ts`, os dois 404 e a mensagem da rota inexistente (research R11)
- [X] T008 [US1] Criar `src/http/request-record.ts`: funções puras da resposta ao `RequestRecord` e dele ao `RequestResponse`
  (data-model.md "Desfechos", linha da resposta)
- [X] T009 [US1] Em `src/http/server.ts`: o id criado antes do `express.json` (research R5), no cabeçalho e em todo corpo do `/chat`;
  a opção `requests`, obrigatória como `sessions`; a gravação antes da resposta 200; e a rota `GET /requests/:id`
- [X] T010 [US1] Em `src/index.test.ts` e `src/scripts/seed.test.ts` (devem falhar) e depois em `src/index.ts`: `openStores` abre e
  fecha o `SqliteRequestStore` na mesma base e o entrega ao `createApp`; um registro sobrevive a fechar e reabrir (SC-001) e ao
  `npm run seed`, que não muda de saída

**Checkpoint**: MVP. Um pedido respondido pode ser reaberto pelo id, depois de reiniciar.

---

## Phase 4: User Story 2 - Investigar um pedido que falhou (Priority: P1)

**Goal**: 503, 504, 500 e cliente que saiu também deixam registro, com o que foi feito até ali.

**Independent Test**: os dois modelos falham depois de `list_alerts`: 503 com `requestId`, e o `GET` traz o código do erro e a
ferramenta no trace.

### Tests for User Story 2 ⚠️

- [X] T011 [P] [US2] Em `src/graph/trace.test.ts` (devem falhar): `attributeNodes` com andamento parcial: sem rota decidida, só
  `summarize` e `fallback` do contexto ou do roteador; com rota e sem entrega, nenhum evento em `resposta`; entregue, o trace de
  hoje
- [X] T012 [P] [US2] Em `src/graph/production-graph.test.ts` (devem falhar): `onProgress` recebe de cada nó o que o data-model diz
  (data-model.md `ChatProgress.conversationId`, data-model.md `ChatProgress.summarize`, data-model.md `ChatProgress.decision`,
  data-model.md `ChatProgress.outcome`, data-model.md `ChatProgress.metrics`, data-model.md `ChatProgress.fallback`, data-model.md
  `ChatProgress.result`), inclusive a troca de modelo numa etapa que não concluiu; sem `onProgress`, nada muda
- [X] T013 [P] [US2] Em `src/http/request-record.test.ts` (devem falhar): um registro para cada linha de data-model.md "Desfechos" (FR-003, FR-004); com
  o resultado do grafo pronto e a falha depois, o trace completo; com o resultado da estratégia, as métricas preenchidas, e sem
  ele, `null`
- [X] T014 [US2] Em `src/http/server.test.ts` (devem falhar): 503 depois de `list_alerts`, com o `ChatOpenAI` real sobre provedor
  falso; 504 com o modelo travado depois de uma ferramenta, nas três rotas; 500 de uma estratégia que lança e de uma fora do
  contrato; cliente que desconecta. Em todos: o registro com os eventos até a falha, com argumentos e resultados (FR-007, SC-002, SC-003), a conversa sem a troca e nenhum
  aprendizado (FR-011), e `requestId` no corpo e no cabeçalho quando há resposta. Uma estratégia que ignora o sinal atrasa a
  resposta em no máximo `SETTLE_MS`, e o que ela devolve depois não altera o registro

### Implementation for User Story 2

- [X] T015 [US2] Em `src/graph/trace.ts`, o trace parcial em `attributeNodes`; em `src/graph/production-graph.ts`, `onProgress` no
  `GraphContext`, chamado por cada nó, e as métricas extraídas numa função usada pela rota e pela `resposta` (data-model.md
  `ChatProgress.metrics`; research R1 e R2)
- [X] T016 [US2] Em `src/http/request-record.ts`, do andamento e do erro ao registro; em `src/http/server.ts`, a espera pelo grafo em
  falha (data-model.md `SETTLE_MS`) e a gravação em todo desfecho com execução começada, inclusive sem cliente para responder

**Checkpoint**: todo pedido executado pode ser investigado, com sucesso ou não.

---

## Phase 5: User Story 3 - Acompanhar o servidor pelos logs (Priority: P2)

**Goal**: o stderr do servidor em JSON, uma linha por acontecimento, com o id do pedido e só metadados.

**Independent Test**: pedidos com um texto marcado na mensagem, no modelo e na ferramenta: toda linha é JSON, a sequência de um id é
a do registro, e o texto marcado não aparece.

### Tests for User Story 3 ⚠️

- [X] T017 [P] [US3] Escrever `src/obs/events.test.ts`, `src/obs/logger.test.ts` e `src/obs/request-context.test.ts` (devem falhar: os
  módulos não existem) com os casos de `specs/015-request-trace/contracts/logging.md`: os campos de cada `type` com um texto marcado
  em todo campo de texto, nome de ferramenta inventado, ordem dos campos e níveis, `requestId` em execuções simultâneas e fora de
  um pedido, e `textLog` contra as linhas atuais
- [X] T018 [P] [US3] Em `src/agents/memory.test.ts` (deve falhar), a linha do recall só com o tipo, e `TIMEOUT` no prazo (research R7).
  Nos testes de `src/agents/{learning,summary,model-resilience}.test.ts`, `src/graph/router.test.ts`, `src/route-bench.test.ts`,
  `src/index.test.ts` e `src/http/server.test.ts`, receber as linhas por `textLog`, sem mudar os textos esperados

### Implementation for User Story 3

- [X] T019 [US3] Criar `src/obs/events.ts` com `LogEvent` (data-model.md `LogEvent`) e `traceMetadata`, `src/obs/logger.ts` com
  `createLogger` e `textLog`, e `src/obs/request-context.ts` com `withRequestId`. Nenhum import de outra camada (research R6, R7, R9)
- [X] T020 [US3] Emitir `LogEvent` (FR-018) em `src/agents/learning.ts`, `src/agents/memory.ts`, `src/agents/summary.ts`,
  `src/agents/model-resilience.ts` e `src/graph/router.ts`, com `textLog` como padrão; passar o `log` ao recall pelo `GraphContext`
  em `src/graph/production-graph.ts`; e receber as linhas por `textLog` em `src/learning-bench.ts`, `src/summary-bench.ts` e
  `src/route-bench.ts`, com a mesma saída (FR-022)
- [X] T021 [US3] Em `src/http/server.test.ts` (devem falhar), com o log capturado: `request.start`, um `trace` por evento na ordem do
  registro e `request.end`, para 200, 503, 504, 500, cliente que saiu e pedido recusado (FR-016, SC-005); pedidos simultâneos; o
  aprendizado com o id do pedido que o originou; o erro interno com tipo e posições, sem a mensagem (FR-019); o texto marcado em
  nenhuma linha, e o `userId` também não (SC-004, FR-017)
- [X] T022 [US3] Em `src/http/server.ts`, a opção `log`, obrigatória, o pedido inteiro dentro de `withRequestId`, as linhas do pedido
  (research R8) e o `internal.error`; em `src/index.ts`, um `createLogger` só, entregue ao modelo, ao roteador, ao resumo, ao
  refletor e ao `createApp`, e a falha ao encerrar como `server.shutdown_failed`

**Checkpoint**: `grep -v '^{'` no stderr do servidor só mostra o aviso do `node:sqlite`.

---

## Phase 6: User Story 4 - O registro nunca atrapalha o plantonista (Priority: P2)

**Goal**: falha ao gravar ou ao escrever o log não muda a resposta.

**Independent Test**: com a gravação falhando, a mesma resposta de sempre e uma linha `request.save_failed`.

### Tests for User Story 4 ⚠️

- [X] T023 [US4] Em `src/http/server.test.ts` (devem falhar), com um store que rejeita e com a base fechada: em 200, 503 e 504, o
  status e o corpo de sempre (SC-007), `request.save_failed` só com o tipo, `recorded: false` no `request.end`, e 404 no `GET`
  (FR-010); o aprendizado continua rodando depois do 200. Em `src/obs/logger.test.ts`, uma escrita que lança não chega a quem
  chamou (FR-020)

### Implementation for User Story 4

- [X] T024 [US4] Em `src/http/server.ts`, isolar a falha da gravação (research R10); em `src/obs/logger.ts`, isolar a falha da
  escrita

**Checkpoint**: o registro e o log podem falhar sem o plantonista perceber.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T025 [P] Atualizar `CLAUDE.md`: `requestId`, `GET /requests/:id`, as tabelas novas, o formato do log, `src/obs/` como folha fora
  das camadas, e as convenções (linha nova no log é um acontecimento novo em `LogEvent`, sem texto; evento novo de trace precisa de
  metadados; o padrão dos módulos é `textLog`). Trocar o trecho do roteador que cita a linha de texto do stderr. Notas "Mudado na
  015" em `specs/003-chat-http-endpoint/contracts/http-chat.md`, `specs/014-model-fallback/contracts/http-chat.md`,
  `specs/013-unified-graph/contracts/production-graph.md` e nos contratos que fixam linhas de log:
  `specs/008-semantic-memory/contracts/memory.md`, `specs/009-learning-reflector/contracts/learning.md`,
  `specs/011-history-summary/contracts/summary.md`, `specs/013-unified-graph/contracts/router.md` e
  `specs/014-model-fallback/contracts/model-resilience.md`
- [X] T026 Rodar `npm run typecheck` e `npm test` (verdes); conferir o `shasum` dos arquivos de T001; repetir os pedidos de T001 e
  comparar: corpos iguais, salvo `requestId` e tempos, e os mesmos corpos enviados ao modelo (FR-021); medir a gravação de 50
  eventos no servidor (SC-006); numa cópia do projeto, aplicar mutações ao código novo e confirmar que todas são detectadas.
  Registrar em "Resultado", em `specs/015-request-trace/tasks.md`
- [X] T027 Servidor de `src/index.ts` com provedor falso local, sem `.env`, com a tabela do passo 2 de
  `specs/015-request-trace/quickstart.md`. Parar o servidor e apagar a base temporária
- [ ] T028 Passo 3 de `specs/015-request-trace/quickstart.md` com o modelo real. **Gasta cota** (de 2 a 3 chamadas): só com a
  confirmação do usuário

---

## Dependencies & Execution Order

- **Setup**: primeiro; T026 compara com ele
- **Foundational (fase 2)**: depende do Setup; bloqueia todas as histórias
- **US1 (fase 3)**: depende da fase 2. T004 e T005 em paralelo; depois T006 a T010 em sequência
- **US2 (fase 4)**: depende da US1 (`request-record.ts` e a gravação no servidor). T011, T012 e T013 em paralelo; depois T014 a T016
- **US3 (fase 5)**: T017 a T020 só dependem da fase 2; T021 e T022 dependem da US2, porque as linhas saem do mesmo trace
- **US4 (fase 6)**: depende da US3 (a falha aparece no log)
- **Polish (fase 7)**: depois das histórias; T028 só com confirmação

Até a fase 6, uma falha ao gravar o registro vira 500. Por isso, o servidor só deve ir para uso depois da US4.

### Parallel Example: User Story 1

```text
T004 src/http/errors.test.ts            (404 do registro e da URL malformada)
T005 src/http/request-record.test.ts    (da resposta ao registro, e de volta)
```

### Parallel Example: User Story 2

```text
T011 src/graph/trace.test.ts            (trace parcial)
T012 src/graph/production-graph.test.ts (andamento por etapa)
T013 src/http/request-record.test.ts    (registro de cada desfecho)
```

### Parallel Example: User Story 3

```text
T017 src/obs/*.test.ts                  (formato, metadados e id)
T018 testes atuais das linhas           (por textLog)
```

---

## Implementation Strategy

### MVP First

Fases 1 a 3: com a US1, toda resposta traz o id, e um pedido respondido pode ser reaberto. Validar com T006 e T010, sem custo.

### Incremental Delivery

1. Fase 2: store, sem mudança de comportamento
2. US1: id e consulta dos pedidos respondidos
3. US2: registro das falhas, com o trace parcial
4. US3: log em JSON, com o id em cada linha
5. US4: falhas do registro isoladas da resposta
6. Polish: documentação, referência, mutações e provedor falso; modelo real só com confirmação

---

## Notes

- Estratégias, reflexão, contexto, memória, arena, bench, MCP e seed não mudam (lista em `plan.md`).
- Nenhuma tarefa lê o `.env`. Só a T028 gasta cota.
- Um `npm run dev` já no ar precisa ser reiniciado para usar o código novo.

---

## Resultado

2026-12-15, sem custo de modelo. Aberta: T028 (modelo real).

| Verificação | Resultado |
|---|---|
| `npm run typecheck` e `npm test` | verdes; 1.044 testes (918 na linha de base) |
| Arquivos protegidos (39) | `shasum` igual ao da T001 |
| FR-021: 11 pedidos de referência (6 respondidos, 503, 504, 400, 404 e 422) | corpos e textos enviados ao modelo idênticos, salvo `requestId` e tempos |
| SC-006: gravar 50 eventos de 4 kB, em arquivo, 300 vezes | mediana de 1,1 ms, p99 de 5,1 ms, máximo de 5,4 ms (limite: 50 ms) |
| Mutações no código novo | 50 de 51 detectadas |
| Servidor com provedor falso (passo 2 do quickstart) | todos os passos como esperado |

- A mutação que escapa tira a checagem de `res.destroyed` depois da execução, que já existia. Nenhum teste conseguiu chegar a ela: a
  saída do cliente aborta o pedido antes. Ela fica como proteção.
- Do esboço do usuário entraram `userId`, `seq` a partir de 0 e o evento inteiro em `payload`. A gravação ficou no servidor (R1).
- Defeito da 013 encontrado pelos testes do 504 e corrigido: a chamada ao modelo em curso não era cancelada com o pedido (research
  R12).
- O relógio e o gerador de id não são injetáveis: nenhum teste precisou.
