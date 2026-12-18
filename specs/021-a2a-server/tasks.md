---

description: "Task list: Ops-pilot como agente A2A"
---

# Tasks: Ops-pilot como agente A2A

**Input**: Design documents from `specs/021-a2a-server/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: exigidos pela constituição (princípio V) e pela spec (SC-001 a SC-007). Em cada fase, os testes vêm antes da
implementação e devem falhar primeiro.

- Nenhum teste usa rede nem modelo real: o app de teste usa `ScriptedModel`, o store em memória e SQLite `:memory:`.
- Os "casos N" se referem à lista de [contracts/a2a.md](./contracts/a2a.md#casos-de-teste-sem-rede-modelo-roteirizado).
- A tarefa marcada **(custo)** usa o modelo real e só roda depois de informar a cota e receber a aprovação do usuário.

**Organization**: o que todas as histórias usam vai na fase 2: configuração, schemas do protocolo, a origem no registro, a
autenticação e a execução do `/chat` extraída para ser compartilhada. Depois, cada história entrega uma parte:

- **US1**: o cartão e o `SendMessage` de ponta a ponta.
- **US2**: as recusas e a garantia de que a chave não vaza.
- **US3**: a permissão de leitura.
- **US4**: contexto, `GetTask` e idempotência.
- **US5**: limites e estatísticas.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivo diferente, sem dependência de tarefa incompleta)
- **[Story]**: história da spec (US1 a US5)

---

## Phase 1: Setup

**Purpose**: linha de base e os dois pontos da pesquisa a conferir

- [X] T001 Rodar `npm run typecheck` e `npm test` e confirmar que estão verdes, anotando o número de testes do servidor e da
  tela. Numa pasta temporária, fora do repositório, gravar o `shasum` dos arquivos de `src/mcp/`, `web/src/`, `src/arena.ts`,
  `src/bench.ts`, `src/team/` e `src/agents/{react,plan-and-execute,reflection}.ts`. Eles são conferidos na T040 (FR-020)
- [X] T002 Conferir os dois pontos marcados "(conferir)" em `specs/021-a2a-server/research.md`:
  - A forma de `SecurityRequirement` (§4.5 de https://a2a-protocol.org/latest/specification/).
  - Se o `@a2a-js/sdk` publicado cobre a 1.0, com `npm view @a2a-js/sdk version` (sem instalar).

  Registrar o resultado em R2 e R4. Se a forma diferir, corrigir o exemplo do cartão em
  `specs/021-a2a-server/contracts/a2a.md`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: a configuração, os tipos do protocolo, a origem no registro, a autenticação e a execução compartilhada

**⚠️ CRITICAL**: nenhuma história começa antes desta fase. No fim dela, `npm run typecheck` e `npm test` estão verdes, e sem
`a2a` o app é idêntico ao de hoje.

- [X] T003 [P] Escrever em `src/config/env.test.ts` (deve falhar) os casos de `loadA2aEnv` de
  [contracts/configuration.md](./contracts/configuration.md):
  - Vazia: desabilitado.
  - Válida: clientes, padrão de `tasksPerHour` e padrão de `url` a partir de `HOST` e `PORT`.
  - Inválidos, conforme data-model.md `A2aClient.name`, `A2aClient.permission` e `A2aClient.key`: item fora do formato,
    permissão desconhecida, chave curta, nome repetido e chave repetida.
  - Inválidos, conforme data-model.md `A2aConfig.tasksPerHour` e `A2aConfig.url`: `tasksPerHour` 0 e 1001, e `url` sem
    protocolo.
  - Em todos os casos de erro, a mensagem cita a posição do item e nunca contém a chave do teste.
- [X] T004 Implementar `loadA2aEnv(env, server)` em `src/config/env.ts` (data-model.md `A2aClient.name`,
  `A2aClient.permission`, `A2aClient.key`, `A2aConfig.clients`, `A2aConfig.tasksPerHour`, `A2aConfig.url`). Os erros saem em
  `ConfigError`, como em `loadCorsEnv`
- [X] T005 [P] Escrever em `src/http/a2a/protocol.test.ts` (deve falhar) os schemas do subconjunto A2A 1.0 (research R1 e R2):
  - O envelope JSON-RPC 2.0, com `id` string, número ou `null`.
  - `SendMessageRequest`, conforme data-model.md "Mensagem recebida" (`messageId`, `role`, `parts`, `contextId`, `taskId`) e
    `configuration` (`acceptedOutputModes`, `historyLength`, `returnImmediately`, `taskPushNotificationConfig`):
    - Só `ROLE_USER`.
    - De 1 a 20 partes.
    - Uma parte com `raw`, `url` ou `data` é distinguida de uma parte inválida, para dar -32005 e não -32602.
    - O texto junto tem de 1 a 4000 caracteres, com `MESSAGE_MAX` importado de `src/http/schemas.ts`.
  - `GetTaskRequest`.
  - `Task`, `AgentCard` e o corpo de erro, conforme data-model.md `Task.*` e `AgentCard`.
  - Os códigos de [contracts/a2a.md](./contracts/a2a.md#erros).
- [X] T006 Implementar `src/http/a2a/protocol.ts`:
  - Os schemas zod.
  - `A2aError` (código, mensagem fixa, HTTP, `data` opcional) e as constantes dos códigos.
  - `messageText(parts)`, que junta as partes com `"\n\n"`.
- [X] T007 [P] Escrever em `src/store/sqlite-request-store.test.ts` (deve falhar) os 6 casos de
  [contracts/http.md](./contracts/http.md#registro-requeststore-contrato-da-015), com data-model.md `RequestRecord.client`,
  `RequestRecord.messageId` e a tabela `request_origins`. O caso 6 cria uma base com o DDL anterior a esta feature e a reabre
- [X] T008 Em `src/store/request-store.ts`:
  - `RequestRecord` ganha `client` e `messageId`, presentes juntos ou `null` juntos (superRefine), e `RequestFacts` ganha
    `client`.
  - A interface ganha `loadFor`, `findByMessage` e `ownsContext`.

  Em `src/store/sqlite-request-store.ts`:
  - A tabela `request_origins` vai no `SCHEMA` e no `EXPECTED_COLUMNS`, e é gravada na transação de `save`.
  - Os prepared statements novos e `listSince` com `LEFT JOIN request_origins` (research R12).
- [X] T009 Em `src/http/request-record.ts`:
  - `ReceivedRequest` ganha `client?` e `messageId?`, levados a `completedRecord` e `failedRecord`.
  - `toRequestResponse` passa a não levar `messageId` para fora.

  Ajustar `src/http/request-record.test.ts`: um pedido do `/chat` grava os dois campos `null`
- [X] T010 [P] Escrever em `src/http/a2a/auth.test.ts` (deve falhar):
  - `authenticate(header, clients)` devolve o cliente certo.
  - Devolve `null` para: sem cabeçalho, outro esquema, `Bearer` vazio, chave de outro tamanho e chave com um caractere
    trocado.
  - Percorre todos os clientes, sem sair na primeira comparação (contando as chamadas a um comparador injetado).
- [X] T011 Implementar `src/http/a2a/auth.ts` com SHA-256 e `timingSafeEqual` (research R4)
- [X] T012 Em `src/obs/events.ts`:
  - Os acontecimentos `a2a.refused`, `a2a.replayed` e `a2a.insecure_host`.
  - `client?` em `request.start` e `request.end` (research R14).

  Em `src/obs/events.test.ts`, um caso por acontecimento novo, conferindo que só levam os campos previstos
- [X] T013 Refatorar `src/http/server.ts` sem mudar o comportamento:
  - Extrair do handler do `/chat` a execução (`Exchange`, `runWithDeadline`, `runChat`, `conclude`, `settled`) para uma função
    interna que receba `{ message, conversationId?, tools, override?, reflect, userId?, preface?, origin? }`, para o `/a2a`
    usar.
  - `ChatAppOptions` ganha `a2a?` (`A2aConfig` e a versão do pacote), ainda sem rotas.

  `npm test` continua verde sem mudar `src/http/server.test.ts`

**Checkpoint**: a fundação está pronta. As histórias podem começar.

---

## Phase 3: User Story 1 - Um agente de fora descobre e consulta o plantão (Priority: P1) 🎯 MVP

**Goal**: o cartão publicado, e uma tarefa de consulta com chave válida respondida como o `/chat` responderia

**Independent Test**: com o app de teste e um cliente `read`, ler o cartão, mandar um `SendMessage` e receber
`TASK_STATE_COMPLETED` com o artefato; o store não muda (casos 1, 2, 5 e 16)

### Tests for User Story 1

- [X] T014 [P] [US1] Escrever em `src/http/a2a/card.test.ts` (deve falhar) o caso 1:
  - Os campos obrigatórios da 1.0 (data-model.md `AgentCard`).
  - `url` e `version` vindos da configuração.
  - As capacidades todas `false`.
  - Nenhum nome de cliente nem chave no JSON serializado.
- [X] T015 [P] [US1] Escrever em `src/http/a2a/task.test.ts` (deve falhar):
  - `toTask` de uma `ChatResponse` (data-model.md `Task.id`, `Task.contextId`, `Task.status.state`, `Task.status.timestamp`,
    `Task.artifacts`, `Task.metadata`).
  - `toTask` de um erro de 503, 504 e 500 (`Task.status.message` com o texto fixo por `code` de
    [contracts/a2a.md](./contracts/a2a.md#sendmessage)), com `metadata.error`.
  - `toTask` de um `RequestRecord` `completed` (o texto sai do último `answer` com `node: "resposta"`) e `failed`.
  - Um registro `client_closed` vira `TASK_STATE_FAILED` com `CLIENT_CLOSED` (data-model.md, Task).
- [X] T016 [US1] Escrever em `src/http/a2a/routes.test.ts` (deve falhar), com `createApp` e `a2a` habilitado:
  - Casos 2, 5, 12 e 13.
  - Caso 16: o cliente mínimo escrito no próprio teste.
  - Corpo malformado (-32700), envelope inválido (-32600), corpo acima de 100 KB (-32600, HTTP 413), método desconhecido
    (-32601) e mensagem inválida (-32602 com `data`).
  - `X-Request-Id` igual ao `Task.id`.

### Implementation for User Story 1

- [X] T017 [P] [US1] Implementar `src/http/a2a/card.ts` (`agentCard(config, version)`, puro; research R15)
- [X] T018 [P] [US1] Implementar `src/http/a2a/task.ts` (`toTask` das três origens, puro; research R7)
- [X] T019 [US1] Implementar `src/http/a2a/routes.ts`:
  - `GET /.well-known/agent-card.json`, com `Cache-Control`.
  - `POST /a2a`, com o middleware de autenticação antes do `express.json` (401 com desafio; research R4).
  - A conferência da versão (`A2A-Version`, cabeçalho ou query).
  - O despacho dos métodos: `SendMessage` executa pela função extraída na T013, com a mensagem de `messageText`, sem
    `strategy`, `reflect` nem `userId`, e com `origin: { client, messageId }`. Os demais seguem a tabela de
    [contracts/a2a.md](./contracts/a2a.md#erros).
  - A tradução de `A2aError` e dos erros do `/chat` para JSON-RPC.

  Montar em `src/http/server.ts` só quando `a2a` vier. Sem ele, as duas rotas caem no 404 `NOT_FOUND`
- [X] T020 [US1] Em `src/index.ts`:
  - Chamar `loadA2aEnv` junto das outras configurações (exit 2 em erro).
  - Passar `a2a` ao `createApp` com a versão do `package.json`.
  - Acrescentar à linha de subida `A2A: N clientes (R leitura, W escrita)`.

  Em `.env.example`, o bloco de [contracts/configuration.md](./contracts/configuration.md). Em `src/index.test.ts`, a
  subida com o A2A desabilitado e habilitado

**Checkpoint**: o MVP funciona. Um agente lê o cartão e faz consultas.

---

## Phase 4: User Story 2 - Agente desconhecido não entra (Priority: P1)

**Goal**: nenhum pedido sem chave válida, ou de navegador fora da lista, chega ao modelo ou ao store, e a chave nunca vaza

**Independent Test**: os casos 3, 4 e 15. O medidor do modelo roteirizado registra zero chamadas, o store e a base ficam
iguais, e a chave não aparece em nenhuma saída

- [X] T021 [P] [US2] Em `src/http/a2a/routes.test.ts`:
  - Caso 3: sem chave, chave errada, `Bearer` vazio e `Basic`. Cada um dá 401 com `WWW-Authenticate`, o corpo de
    [contracts/a2a.md](./contracts/a2a.md#endpoint), zero chamadas ao modelo, nenhum registro e `a2a.refused` com `reason:
    "unauthenticated"` no log.
  - Caso 4: `Origin` fora da lista dá 403 `ORIGIN_NOT_ALLOWED` antes da autenticação.
  - Uma origem permitida não ganha `Authorization` em `Access-Control-Allow-Headers`.
- [X] T022 [P] [US2] Escrever em `src/http/a2a/secrets.test.ts` o caso 15:
  - Com uma chave conhecida, percorrer os caminhos de sucesso, 401, -32602, falha do modelo e `GetTask`.
  - Procurar a chave nas linhas de log capturadas, nos corpos e cabeçalhos das respostas e em todas as tabelas da base
    `:memory:`.
  - Os caminhos 429 e `GetTask` entram na T034 e na T030, que acrescentam os seus passos a este teste.
- [X] T023 [US2] Em `src/index.ts`, emitir `a2a.insecure_host` na subida quando o A2A está habilitado e `HOST` não é
  `127.0.0.1`, `::1` nem `localhost` (FR-019). Em `src/index.test.ts`, os dois casos
- [X] T024 [US2] Corrigir em `src/http/a2a/routes.ts` e `src/http/a2a/auth.ts` o que a T021 e a T022 acusarem, até passarem

**Checkpoint**: o A2A só atende quem tem chave, e a chave não aparece em lugar nenhum.

---

## Phase 5: User Story 3 - Agir sobre incidentes só com permissão para isso (Priority: P1)

**Goal**: com `read`, nenhuma rota recebe as ferramentas de escrita, e a resposta diz que a credencial não pode agir. Com
`write`, as ações seguem as regras de hoje

**Independent Test**: os casos 6 e 7, nas 4 rotas, inclusive `team`

### Tests for User Story 3

- [X] T025 [P] [US3] Em `src/agents/tools.test.ts` (deve falhar):
  - `WRITE_TOOL_NAMES` é exatamente `["open_incident", "resolve_incident"]`.
  - Toda ferramenta de `createTools` fora dessa lista é de leitura, conferido por uma lista explícita dos nomes de leitura.
    Uma ferramenta nova faz o teste falhar até ser classificada.
- [X] T026 [P] [US3] Em `src/context/context-builder.test.ts` (deve falhar):
  - `BuildInput.preface` entra no começo da seção `message` e nunca é cortado.
  - A invariante `memories + history + message === text` continua valendo.

  Em `src/agents/context-meter.test.ts`, um cenário com prefácio, em que a soma das fontes continua igual ao corpo enviado
- [X] T027 [US3] Em `src/http/a2a/routes.test.ts`:
  - Caso 6: para cada rota de `ROUTES`, forçada pelo roteador roteirizado, o modelo pede `open_incident`. A ferramenta não
    está entre as oferecidas, o store fica igual e o corpo enviado ao modelo contém o prefácio de leitura.
  - Caso 7: com `write`, `open_incident` abre o incidente, e o registro traz o `client`.
  - A conversa gravada não contém o prefácio.

### Implementation for User Story 3

- [X] T028 [US3] Implementar:
  - `WRITE_TOOL_NAMES` em `src/agents/tools.ts`.
  - `preface?` em `BuildInput` (`src/context/context-builder.ts`), em `ChatInput` e no nó `contexto`
    (`src/graph/production-graph.ts`), que o repassa ao builder sem gravá-lo na conversa.
  - Em `src/http/a2a/routes.ts`: o filtro das ferramentas por `A2aClient.permission` e o prefácio por permissão, com o
    texto de research R6 (data-model.md `A2aClient.permission`, `A2aClient.name`).

**Checkpoint**: só um cliente `write` muda o plantão.

---

## Phase 6: User Story 4 - Continuar uma conversa e buscar uma tarefa (Priority: P2)

**Goal**: o mesmo `contextId` continua a conversa só para o próprio cliente; `GetTask` devolve a tarefa; o mesmo `messageId`
não executa de novo

**Independent Test**: os casos 8, 9 e 14

- [X] T029 [US4] Em `src/http/a2a/routes.test.ts` (deve falhar):
  - Caso 8: a segunda tarefa leva o histórico. O `contextId` de outro cliente, de uma conversa do `/chat` ou inexistente dá
    -32602 com a mesma mensagem, sem chamar o modelo.
  - Caso 9: o mesmo `messageId` duas vezes conta uma só execução no modelo roteirizado, a segunda resposta é igual e
    `a2a.replayed` aparece no log.
  - Caso 14: `GetTask` da própria tarefa, de outro cliente, do `/chat` e de um registro `client_closed` (que vira
    `TASK_STATE_FAILED` com `CLIENT_CLOSED`; data-model.md, Task).
- [X] T030 [US4] Implementar em `src/http/a2a/routes.ts`:
  - A conferência de `contextId` por `ownsContext` antes da admissão (research R10), passando `conversationId` à execução.
  - A idempotência por `findByMessage` antes da admissão (research R9).
  - `GetTask` por `loadFor` e `toTask`, com -32001 para `RequestNotFoundError`.

  Acrescentar o caminho do `GetTask` a `src/http/a2a/secrets.test.ts`

**Checkpoint**: tarefas entre agentes podem ter várias rodadas, e uma reconexão não repete ações.

---

## Phase 7: User Story 5 - O dono do ops-pilot vê quem usa e quanto custa (Priority: P3)

**Goal**: uma tarefa por vez e um limite por hora para cada cliente, e `/stats` dividido por canal e por cliente

**Independent Test**: os casos 10 e 11 e o delta de `/stats` e `/requests/:id` de [contracts/http.md](./contracts/http.md)

- [X] T031 [P] [US5] Escrever em `src/http/a2a/admission.test.ts` (deve falhar) `admit` e `release`, conforme data-model.md
  "Admissão":
  - Ocupado.
  - O limite na janela de 60 min, com `retryAfterSeconds` calculado da admissão mais antiga.
  - A janela que se libera com o tempo.
  - Clientes independentes.
  - O limite vindo de `A2aConfig.tasksPerHour`.
- [X] T032 [P] [US5] Em `src/stats/request-stats.test.ts` (deve falhar):
  - `byChannel` sempre com `chat` e `a2a`, nesta ordem.
  - `byClient` só com os clientes da janela, ordenado como `groupBy`.

  Em `src/http/server.test.ts`:
  - `GET /stats` com os grupos novos.
  - `GET /requests/:id` com `client` (`null` no `/chat`).
- [X] T033 [US5] Implementar:
  - `src/http/a2a/admission.ts`.
  - `byChannel` e `byClient` em `src/stats/request-stats.ts`.
  - `client` em `RequestResponse` e os grupos em `StatsResponse`, em `src/http/schemas.ts`.
- [X] T034 [US5] Em `src/http/a2a/routes.test.ts`, os casos 10 e 11 (deve falhar). Depois, em `src/http/a2a/routes.ts`:
  - Ligar `admit` antes da execução e `release` num `finally`.
  - Responder -31001 e -31002 com HTTP 429, `Retry-After` e `data.retryAfterSeconds`.
  - Emitir `a2a.refused` com `busy` ou `rate_limited`.

  Acrescentar o caminho 429 a `src/http/a2a/secrets.test.ts`

**Checkpoint**: um agente em laço não esgota o modelo do plantão, e `/stats` mostra quem consome.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: documentação, convivência e verificação final

- [X] T035 [P] Atualizar `CLAUDE.md`:
  - Na tabela de comandos, no `npm run dev`: o `POST /a2a`, o cartão e o contrato `specs/021-a2a-server/contracts/a2a.md`.
  - Em Ambiente: as três variáveis `OPSPILOT_A2A_*`.
  - Em Convenções, um bloco "A2A": chave por cliente e nunca fora da configuração; a permissão `read` pelo conjunto de
    ferramentas (`WRITE_TOOL_NAMES`); o prefácio pelo builder; a posse do contexto e da tarefa; a idempotência pelo
    `messageId`; `request_origins` em vez de colunas em `requests`; o `/chat` continua sem autenticação.
- [X] T036 [P] Acrescentar notas "Mudado na 021" em `specs/015-request-trace/contracts/http.md` (`client` no `GET
  /requests/:id`), em `specs/016-request-stats/contracts/http.md` (`byChannel` e `byClient`) e em
  `specs/012-context-budget/contracts/context-builder.md` (`preface`)
- [X] T037 [P] Se o `README.md` lista as interfaces do servidor, acrescentar o A2A em uma linha, com o link para o contrato
- [X] T038 Rodar a seção 2 de `specs/021-a2a-server/quickstart.md` com uma base descartável no scratchpad e chaves geradas na
  hora, só para a sessão, sem gravar no `.env`: o cartão, o 401, o -32004 e os dois erros de configuração. Sem custo:
  nenhum desses passos chama o modelo
- [ ] T039 **(custo)** Seção 3 de `specs/021-a2a-server/quickstart.md`, só com a aprovação do usuário depois de informar a
  cota (de 2 a 12 chamadas por tarefa, cerca de 30 no total). Registrar o resultado em `specs/021-a2a-server/research.md`,
  numa seção nova R17
- [X] T040 Conferir o `shasum` dos arquivos gravados na T001 (FR-020). Rodar `npm run typecheck` e `npm test` (servidor e
  tela) e anotar os totais. Marcar como concluídos os itens do checklist que dependem da implementação
  - Feito em 2026-12-18: `npm run typecheck` limpo; `npm test` com 1273 testes do servidor e 193 da tela, todos passando.
  - `shasum`: 62 dos 63 arquivos iguais. A exceção é `web/src/testing/fake-api.ts`, a API falsa de teste, que ganhou
    `client: null` no registro do `GET /requests/:id`: o `contract.test.ts` da tela exige que ela siga o contrato do servidor
    (contracts/http.md). Nenhum componente da tela mudou.
  - O checklist `checklists/requirements.md` já estava completo.

---

## Dependencies & Execution Order

- **Setup (T001 e T002)**: sem dependências.
- **Foundational (T003 a T013)**: depende do Setup. Os pares teste/implementação T003→T004, T005→T006, T007→T008→T009 e
  T010→T011 podem andar em paralelo entre si. T012 é independente. T013 depende de T008, T009 e T004.
- **US1 (T014 a T020)**: depende da fase 2. É o MVP.
- **US2 (T021 a T024)**: depende da US1, que tem as rotas.
- **US3 (T025 a T028)**: depende da US1. T025 e T026 podem começar já depois da fase 2.
- **US4 (T029 e T030)**: depende da US1. É independente de US2 e US3.
- **US5 (T031 a T034)**: T031 e T032 podem começar depois da fase 2. T034 depende da US1.
- **Polish (T035 a T040)**: depende das histórias que forem entregues. T039 só com aprovação.

Ordem sugerida de entrega: US1 → US2 → US3 (as três são P1; sem a US2 e a US3, o A2A não deve ser habilitado fora de um
teste) → US4 → US5.

## Parallel Example: Foundational

```text
T003 env.test.ts   T005 protocol.test.ts   T007 sqlite-request-store.test.ts   T010 auth.test.ts   T012 events.ts
```

## Parallel Example: User Story 1

```text
T014 card.test.ts → T017 card.ts
T015 task.test.ts → T018 task.ts
(depois) T016 routes.test.ts → T019 routes.ts → T020 index.ts
```

## Parallel Example: User Story 3

```text
T025 tools.test.ts   T026 context-builder.test.ts   (depois) T027 → T028
```

## Implementation Strategy

1. **MVP (fases 1 a 3)**: o cartão e as consultas com chave. Ainda não convém habilitar fora da máquina: falta a US2 conferir
   que nada vaza, e a US3 tirar a escrita de quem só lê.
2. **Seguro para uso (+ US2 e US3)**: é o mínimo para configurar um cliente de verdade.
3. **Conversas e reconexão (+ US4)**: várias rodadas por contexto, com reenvio sem repetir ações.
4. **Operação (+ US5)**: limites e consumo por cliente.

Em cada checkpoint, `npm run typecheck` e `npm test` verdes, e o commit só com o pedido do usuário.
