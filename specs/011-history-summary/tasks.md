---

description: "Task list: Resumo do histórico da conversa"
---

# Tasks: Resumo do histórico da conversa

**Input**: Design documents from `specs/011-history-summary/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: pedidos pelo usuário ("com teste fake"), pela spec (FR-025) e pela constituição (princípio V). Em cada fase, os
testes vêm antes da implementação e devem falhar primeiro, salvo onde a tarefa diz que eles só comprovam algo já entregue.

**Organization**: tarefas agrupadas por user story. A US1 resume e entrega o resumo à execução, a US2 comprova que isso só
acontece na hora certa, a US3 impede que uma falha derrube o pedido e a US4 mostra o evento.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivo diferente, sem dependência de tarefa incompleta)
- **[Story]**: história da spec (US1 a US4)
- Projeto único: tudo em `src/` na raiz do repositório

---

## Phase 1: Setup

**Purpose**: linha de base

- [X] T001 Rodar `npm run typecheck` e `npm test` e confirmar que estão verdes. Gravar numa pasta temporária, fora do repositório, o `shasum` dos arquivos que não podem mudar: em `src/agents/`, `strategy.ts`, `react.ts`, `plan-and-execute.ts`, `reflection.ts`, `trace.ts`, `prompts.ts`, `memory.ts`, `memory-tools.ts`, `tools.ts`, `ops-tool-defs.ts` e `index.ts`; mais `src/arena.ts`, `src/arena.test.ts`, `src/bench.ts`, `src/bench.test.ts`, `src/learning-bench.ts`, `src/http/errors.ts`, `src/mcp/*.ts`, `src/memory/memory-store.ts`, `src/memory/embeddings.ts`, `src/store/sqlite-db.ts`, `src/store/sqlite-ops-store.ts`, `src/store/memory.ts`, `src/store/seed-data.ts` e `src/scripts/conversa-longa.sh`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: a tabela, o contrato novo do store e duas extrações sem mudança de comportamento

**⚠️ CRITICAL**: nenhuma história começa antes desta fase. No fim dela, o `/chat` se comporta exatamente como hoje.

- [X] T002 [P] Extrair `failureType` de `src/agents/learning.ts` para `src/agents/failure.ts`, sem mudar o texto que ela produz, e criar `src/agents/failure.test.ts`: erro de domínio → código; erro com `status` → nome e número; erro comum → nome; valor que não é erro → tipo; nunca a mensagem. Os testes de `src/agents/learning.test.ts` continuam verdes sem mudança
- [X] T003 [P] Em `src/context/tokens.ts`, extrair de `readPromptTokens` a função `readMessageTokens(message)` de contracts/summary.md, e acrescentar a `src/context/tokens.test.ts` os casos dela: valor presente; ausente, 0, negativo, fracionário e valor que não é mensagem → `null`. `readPromptTokens` passa a usá-la, com os testes atuais sem mudança
- [X] T004 Reescrever os usos de `lastMessages` em `src/store/sqlite-conversation-store.test.ts` com `load` e acrescentar todos os casos de contracts/conversation-store.md (devem falhar): `load` com e sem resumo e com outra conversa intercalada; `saveSummary` que cria, substitui com cobertura maior ou igual e ignora a menor; os `CHECK`; arquivo reaberto; base anterior à feature com mensagens, operações e memórias; seed, `reset()` e `restore()` preservando resumos; tabela com outras colunas. O caso do limite de 12 sai daqui, e o de 1.000 mensagens em menos de 100 ms passa a usar `load`
- [X] T005 Em `src/domain/schemas.ts`, criar data-model.md `StoredMessage` (`StoredMessage.id`) e data-model.md `ConversationSummary` (`ConversationSummary.summary`, `ConversationSummary.coveredUntil`, `ConversationSummary.updatedAt`). Em `src/store/conversation-store.ts`, trocar `lastMessages` por `load` e `saveSummary`, com `LoadedConversation`. Em `src/store/sqlite-conversation-store.ts`, criar a tabela data-model.md `conversation_summaries` (`conversation_summaries.conversation_id`, `conversation_summaries.summary`, `conversation_summaries.covered_until`, `conversation_summaries.updated_at`), ler o resumo antes das mensagens (research R2) e gravar com a instrução única de research R4. Fazer T004 passar (depende de T004)
- [X] T006 Adaptar quem usava `lastMessages`, sem mudar comportamento: `src/agents/conversation.ts` usa `load` e fica com as `HISTORY_LIMIT` últimas mensagens; `src/http/server.ts` passa a exigir `create`, `append`, `load` e `saveSummary`; e os testes `src/index.test.ts`, `src/memory/memory-store.test.ts`, `src/agents/conversation.test.ts` e `src/http/server.test.ts`. Rodar `npm run typecheck` e `npm test` (depende de T005)

**Checkpoint**: resumos podem ser guardados e lidos. Nada ainda os produz.

---

## Phase 3: User Story 1 - Conversa longa sem esquecer o começo (Priority: P1) 🎯 MVP

**Goal**: o que sai das 8 mensagens recentes vira um resumo mesclado ao anterior, e ele acompanha o pedido.

**Independent Test**: com um modelo falso que devolve um resumo conhecido, no 9º turno a execução recebe o resumo das 8
primeiras mensagens e as 8 recentes por inteiro.

### Tests for User Story 1 ⚠️

- [X] T007 [P] [US1] Escrever `src/agents/summary.test.ts` (deve falhar: o módulo não existe) para as funções puras: `messagesToSummarize` com 0, 8, 14, 15, 16, 24 e 60 mensagens, conferindo quais entram; `clipSummary` com os casos de contracts/summary.md e research R6, sempre com `estimateTokens` do resultado até 200
- [X] T008 [US1] Acrescentar a `src/agents/summary.test.ts` (devem falhar) o caminho feliz de `refresh`, com `src/agents/testing/fake-openai.ts` para ver o corpo enviado: primeiro resumo, sem a linha do anterior; mescla, com o anterior e só as mensagens novas, nunca as já cobertas; fora da hora não há chamada, e a visão traz o resumo guardado e as não cobertas; no máximo 40 mensagens por vez; nenhuma ferramenta no pedido; mensagem com quebra de linha ou que imita os marcadores continua numa linha; resposta do copiloto acima de 4.000 caracteres cortada e marcada; o prompt traz as regras da FR-009, FR-011 e FR-012; resumo longo guardado já cortado; `saveSummary` chamado com o id da última mensagem incorporada (depende de T007)
- [X] T009 [P] [US1] Acrescentar a `src/agents/history.test.ts` (devem falhar): sem resumo, o texto é idêntico ao atual, inclusive com histórico; com resumo, a ordem é resumo, mensagens, regras e mensagem atual, com as duas regras a mais de contracts/summary.md; resumo com quebra de linha ou com "Mensagem atual" continua numa linha só; por fora da reflexão, a estratégia, o crítico e a regeneração recebem o resumo
- [X] T010 [P] [US1] Acrescentar a `src/agents/context-meter.test.ts` (devem falhar) o resumo em `contextParts`: a invariante `memories + history + message === composed` continua, e o resumo fica inteiro em `history`; nos testes contra o corpo enviado, um cenário com resumo em ReAct, plan-and-execute e reflexão. Trocar o uso de `HISTORY_LIMIT` por `LITERAL_LIMIT` no caso do tamanho máximo, que agora tem 16 mensagens e um resumo, ainda em menos de 10 ms
- [X] T011 [US1] Acrescentar a `src/agents/conversation.test.ts` e `src/http/server.test.ts` os casos da US1 (devem falhar), com um modelo falso só para o resumo: no 9º turno, resumo das 8 primeiras e 8 literais; no 13º, o resumo mesclado; até 14 mensagens, todas literais e nenhuma chamada de resumo; trocar de estratégia e pedir `reflect` mantém o resumo; `historyMessages` é o número de literais; `contextBreakdown.history` inclui o resumo, e `llmCalls` e `promptTokens` não contam a chamada dele; id desconhecido é 404 sem chamada de resumo; recall e resumo correm em paralelo. No harness `start()`, um `summarizer` com modelo próprio, para não gastar o roteiro da estratégia (depende de T006)

### Implementation for User Story 1

- [X] T012 [US1] Criar `src/agents/summary.ts` com os limites de data-model.md "Limites" (`RECENT_MESSAGES`, `SUMMARIZE_EVERY`, `SUMMARIZE_AT_MOST`, `SUMMARY_MAX_TOKENS`, `MESSAGE_EXCERPT`), `messagesToSummarize` e `clipSummary`. Fazer T007 passar (depende de T005, T007)
- [X] T013 [US1] Em `src/agents/history.ts`, trocar `HISTORY_LIMIT` por data-model.md "Limites" `LITERAL_LIMIT` e acrescentar o resumo opcional a `composeInput` e `withHistory`; em `src/agents/context-meter.ts`, recebê-lo em `contextParts`. Fazer T009 e T010 passarem (depende de T009, T010)
- [X] T014 [US1] Em `src/agents/summary.ts`, criar o prompt, o pedido em linhas JSON e `createSummarizer` com `refresh`, conforme contracts/summary.md e research R5: texto simples, validado com zod, cortado e guardado. Fazer T008 passar (depende de T008, T012, T013)
- [X] T015 [US1] Em `src/agents/conversation.ts`, acrescentar `ChatContext.summarizer` e seguir a sequência de contracts/summary.md, com recall e `refresh` em paralelo; em `src/http/server.ts`, a opção obrigatória `summarizer`; em `src/index.ts`, criá-lo com o mesmo modelo do agente; em `src/http/schemas.ts`, a nova faixa de data-model.md `ChatResponse.metrics.historyMessages`. Fazer T011 passar; rodar `npm run typecheck` e `npm test` (depende de T011, T014)

**Checkpoint**: conversas longas lembram o começo. Uma falha no resumo ainda derruba o pedido: não usar no dia a dia antes
da US3.

---

## Phase 4: User Story 2 - Resumir só quando vale a pena (Priority: P1)

**Goal**: uma chamada a cada 4 turnos, e o resumo guardado reaproveitado nos demais, inclusive depois de reiniciar.

**Independent Test**: contar as chamadas de resumo numa conversa de 20 turnos com modelo falso, reabrindo a base no meio.

### Tests for User Story 2 ⚠️

Comprovam a regra entregue em T012 a T015. Se algum falhar, corrigir na T019.

- [X] T016 [US2] Acrescentar a `src/agents/conversation.test.ts`, com base em arquivo temporário: em 20 turnos, 3 chamadas de resumo, nos turnos 9, 13 e 17, com os literais da tabela de research R3; a cada turno, toda mensagem gravada está no resumo ou vai literal (SC-001, SC-002); no fim, as 40 mensagens continuam na tabela, inteiras (FR-015); base fechada e reaberta no 11º turno, com o mesmo resumo e sem chamada; outra conversa intercalada não muda nem recebe nada
- [X] T017 [US2] Acrescentar a `src/agents/conversation.test.ts`: conversa antiga de 60 mensagens resume 40, depois 14, e entra no ciclo; com `src/agents/testing/gated-model.ts` segurando o resumo de um pedido do 9º turno enquanto outros pedidos da mesma conversa avançam até o resumo seguinte, o atrasado usa o seu na resposta e não substitui o que cobre mais (FR-014); com mensagens e resumos de tamanho fixo, o texto do histórico tem o mesmo tamanho no 9º e no 37º turno (SC-005) (depende de T016)
- [X] T018 [P] [US2] Em `src/scripts/conversa-longa.test.ts`, o servidor falso passa a devolver `historyMessages` como o real (0 a 14, depois 8), e um caso de 10 turnos confere as linhas 8 a 10. `src/scripts/conversa-longa.sh` não muda

### Implementation for User Story 2

- [X] T019 [US2] Corrigir em `src/agents/summary.ts`, `src/agents/conversation.ts` ou `src/store/sqlite-conversation-store.ts` o que T016 e T017 revelarem; rodar `npm run typecheck` e `npm test` (depende de T017, T018)

**Checkpoint**: o custo é o prometido, e o resumo sobrevive ao reinício.

---

## Phase 5: User Story 3 - O resumo nunca derruba o pedido (Priority: P1)

**Goal**: falha, demora ou resultado vazio só adiam o resumo para o pedido seguinte.

**Independent Test**: com um resumo que falha, um que demora e um vazio, a resposta é 200, o resumo anterior fica intacto
e o próximo pedido tenta de novo.

### Tests for User Story 3 ⚠️

- [X] T020 [US3] Acrescentar a `src/agents/summary.test.ts` (devem falhar): erro 429 do modelo, modelo que nunca responde com `timeoutMs` curto, texto vazio, só espaços e `saveSummary` que lança → visão com o resumo anterior e as não cobertas, `saveSummary` sem efeito e uma linha de log com o tipo do erro, sem trechos da conversa, do resumo nem da mensagem do erro; resposta que chega depois do prazo não é gravada; sinal externo abortado antes e durante a chamada → rejeita com o motivo dele, sem gravar e sem log
- [X] T021 [US3] Acrescentar a `src/agents/conversation.test.ts` e `src/http/server.test.ts` (devem falhar): falha no 9º turno → 200, 16 literais e o resumo tentado de novo no 10º, cobrindo tudo o que ficou; falhas do 9º ao 14º → nunca mais de 16 literais, as mais recentes, e no 15º um só resumo cobre as 20 pendentes; falha com resumo anterior → ele continua no contexto; execução que termina em 504 ou 500 depois do resumo pronto → o resumo continua guardado, e a troca não é gravada; cliente que desconecta durante o resumo → nada é gravado e a estratégia não roda (SC-006) (depende de T020)

### Implementation for User Story 3

- [X] T022 [US3] Em `src/agents/summary.ts`, aplicar data-model.md "Limites" `SUMMARY_TIMEOUT_MS` com `runWithDeadline` só em volta da chamada, tratar cada falha conforme research R7 e contracts/summary.md, com `failureType` de `src/agents/failure.ts`, e relançar só o motivo do sinal do pedido. Fazer T020 e T021 passarem; rodar `npm run typecheck` e `npm test` (depende de T002, T021)

**Checkpoint**: as três histórias P1 completas. Pode ir para uso.

---

## Phase 6: User Story 4 - Ver quando e o que foi resumido (Priority: P2)

**Goal**: o `trace` começa com `summarize` quando o resumo foi refeito no pedido.

**Independent Test**: o evento aparece só nos turnos com resumo novo, e o texto dele é o guardado na base.

### Tests for User Story 4 ⚠️

- [X] T023 [US4] Acrescentar a `src/agents/summary.test.ts` (devem falhar) o evento de `refresh`: número de mensagens incorporadas, texto já cortado, igual ao guardado, e `promptTokens` informado ou nulo; `null` fora da hora e em cada falha da T020
- [X] T024 [US4] Acrescentar a `src/http/server.test.ts` (devem falhar): em 20 turnos, o evento aparece só no 9º, no 13º e no 17º, sempre na primeira posição e uma vez só, com as duas estratégias e com `reflect`; num turno com falha, não aparece; o resto do `trace` é igual ao da estratégia; `ChatResponse` recusa evento de tipo desconhecido; `RunResult` continua recusando `summarize` (depende de T023)

### Implementation for User Story 4

- [X] T025 [US4] Em `src/agents/summary.ts`, criar o schema data-model.md "Evento `summarize`" (`SummarizeEvent.type`, `SummarizeEvent.messages`, `SummarizeEvent.summary`, `SummarizeEvent.promptTokens`), preenchido com `readMessageTokens` de `src/context/tokens.ts`; em `src/agents/conversation.ts`, pôr o evento na frente do `trace`; em `src/http/schemas.ts`, ampliar data-model.md `ChatResponse.trace`, sem tocar em `src/agents/trace.ts` nem `src/agents/strategy.ts`. Fazer T023 e T024 passarem; rodar `npm run typecheck` e `npm test` (depende de T003, T022, T024)

**Checkpoint**: as quatro histórias completas.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T026 Escrever `src/summary-bench.test.ts` (deve falhar: o módulo não existe) com os casos de contracts/summary-bench.md e modelo falso, sem pausas entre as chamadas (depende de T025)
- [X] T027 Criar `src/summary-bench.ts` conforme contracts/summary-bench.md e research R9, com a conversa fixa de 44 turnos e base em memória, sem abrir `OPSPILOT_DB`; acrescentar `summary-bench` aos scripts de `package.json`. Fazer T026 passar (depende de T026)
- [X] T028 [P] Atualizar `CLAUDE.md`: na linha `npm run dev`, o resumo no lugar das 12 últimas mensagens, o evento `summarize`, a chamada a mais a cada 4 turnos e o link do contrato; a linha `npm run summary-bench`, com o custo; em Ambiente, a tabela `conversation_summaries`; em Convenções, o resumo entre a leitura da conversa e a composição, `withHistory` com o resumo, e que a falha dele nunca derruba o pedido
- [X] T029 [P] Anotar a mudança da 011 nos contratos publicados (FR-024): `specs/007-persistent-conversation/contracts/http-chat.md`, `specs/007-persistent-conversation/contracts/conversation-store.md`, `specs/007-persistent-conversation/contracts/history.md`, `specs/010-context-metrics/contracts/http-chat.md`, `specs/010-context-metrics/contracts/context.md` e `specs/010-context-metrics/quickstart.md`
- [X] T030 Rodar `npm run typecheck` e `npm test`, comparar o `shasum` de T001 (todos iguais) e aplicar mutações temporárias em `src/agents/summary.ts`, `src/agents/history.ts`, `src/agents/conversation.ts`, `src/agents/context-meter.ts` e `src/store/sqlite-conversation-store.ts` para conferir que os testes pegam: resumir a cada pedido; resumir uma das 8 recentes; mandar ao modelo mensagens já cobertas; `>=` trocado por `<` em `saveSummary`; sem teto de literais; falha que lança; gravar depois do prazo; resumo fora de `history`; evento fora da primeira posição (depende de T027)
- [X] T031 Comprovar sem cota: subir `src/index.ts` numa porta livre, com base temporária criada antes desta feature (só com as tabelas antigas) e o provedor trocado por um falso; rodar `src/scripts/conversa-longa.sh` com 10 turnos, conferir `historyMessages` 14, 8 e 10 nos três últimos, reiniciar o servidor e continuar a conversa com o mesmo resumo. Registrar a saída no fim de `specs/011-history-summary/tasks.md` (depende de T030)
- [ ] T032 Executar os passos 2 a 4 de `specs/011-history-summary/quickstart.md` com o modelo real. **Gasta cota** (20 a 30 chamadas): pedir confirmação antes. Registrar no fim deste arquivo o resumo produzido e o tempo do pedido que o fez (depende de T031)
- [ ] T033 Executar `npm run summary-bench` com o modelo real (SC-003 e SC-004). **Gasta cota** (20 a 30 chamadas): pedir confirmação antes, em outro dia se a T032 já tiver usado a cota de 50. Registrar o resultado em `specs/011-history-summary/research.md`, R9. Abaixo da meta, ajustar o prompt em `src/agents/summary.ts` e medir de novo só com nova confirmação (depende de T031)

---

## Dependencies & Execution Order

```text
Setup (T001) → Foundational (T002–T006) → US1 (T007–T015) → US2 (T016–T019) → US3 (T020–T022) → US4 (T023–T025) → Polish (T026–T033)
```

- **US1** depende só da base.
- **US2** comprova o que a US1 entregou. Não depende da US3 nem da US4.
- **US3** depende da US1. Está depois da US2 porque as duas editam `src/agents/conversation.test.ts`.
- **US4** depende da US3: o evento não pode aparecer quando há falha.
- **T032 e T033** são as únicas com custo.

### Within Each User Story

Testes → implementação → `npm run typecheck` e `npm test` verdes antes da próxima história.

### Parallel Opportunities

- **Foundational**: T002, T003 e a sequência T004 → T005.
- **US1**: T007, T009 e T010, em arquivos diferentes.
- **US2**: T018 ao lado de T016 e T017.
- **US3 e US4**: em sequência, porque usam os mesmos arquivos.
- **Polish**: T028 e T029 ao lado de T026 e T027.

## Parallel Example: User Story 1

```text
Task: "T007 testes das funções puras em src/agents/summary.test.ts"
Task: "T009 testes do texto composto em src/agents/history.test.ts"
Task: "T010 testes da medição em src/agents/context-meter.test.ts"
```

---

## Implementation Strategy

### MVP First

Setup + Foundational + **US1**: a conversa longa deixa de esquecer o começo. Para uso real, esperar a **US3**.

### Incremental Delivery

1. US1 → o resumo existe, é mesclado e chega à execução.
2. US2 → prova de que custa uma chamada a cada 4 turnos.
3. US3 → seguro para o plantão.
4. US4 → visível no `trace`.
5. Polish → bench, documentação, mutações e, com confirmação, o modelo real.

## Notes

- `npm test` nunca chama o modelo real.
- O teste de recall com 1.000 fatos (`src/memory/`) pode falhar com a máquina muito carregada: repetir antes de investigar.
- Commit só quando o usuário pedir; `git push` só com aprovação manual.

## Resultado (2026-12-14)

- **Prompt**: o usuário definiu o `SUMMARIZER_PROMPT` ao pedir a implementação. Está em `src/agents/summary.ts` sem mudança,
  seguido de regras curtas para o que a spec exige e ele não diz (FR-009 a FR-012).
- **T019**: nada a corrigir; os testes da US2 passaram com o que a US1 entregou.
- **T030**: 21 mutações, todas detectadas. Os 28 arquivos protegidos estão iguais.
- **T031**: servidor do projeto com provedor falso, sobre uma base só com a tabela `messages` e uma conversa de 60 mensagens.
  Os valores de `promptTokens` são inventados por ele.

```text
turno  promptTokens  estimativa  llmCalls  historyMessages
    1          1962        1634         1                0
    2          2156        1793         1                2
    3          2203        1828         1                4
    4          2252        1865         1                6
    5          2292        1894         1                8
    6          2339        1930         1               10
    7          2384        1964         1               12
    8          2429        1998         1               14
    9          2388        1975         1                8
   10          2431        2007         1               10
```

  Depois de reiniciar o servidor, a mesma conversa seguiu com 12 e 14 mensagens e o resumo guardado, e o refez no 13º turno,
  com o anterior. A conversa antiga resumiu 40 mensagens, depois 14, e parou de resumir. Conversa inexistente: 404. Nada no
  stderr, nenhum incidente e nenhuma memória.
- **T032 e T033**: pendentes, porque gastam cota e pedem confirmação.
