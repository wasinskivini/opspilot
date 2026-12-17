---

description: "Task list: Orçamento de contexto por seção"
---

# Tasks: Orçamento de contexto por seção

**Input**: Design documents from `specs/012-context-budget/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: pedidos pelo usuário ("tetos baixos cortam na ordem certa"), pela spec (FR-023) e pela constituição (princípio V).
Em cada fase, os testes vêm antes da implementação e devem falhar primeiro, salvo onde a tarefa diz que eles só comprovam algo
já entregue.

**Organization**: tarefas agrupadas por user story. A US1 corta e monta, a US2 comprova que toda estratégia recebe o mesmo
texto, a US3 lê os tetos do ambiente e a US4 mostra os cortes.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivo diferente, sem dependência de tarefa incompleta)
- **[Story]**: história da spec (US1 a US4)
- Projeto único: tudo em `src/` na raiz do repositório

---

## Phase 1: Setup

**Purpose**: linha de base

- [X] T001 Rodar `npm run typecheck` e `npm test` e confirmar que estão verdes. Gravar numa pasta temporária, fora do repositório: (a) o `shasum` dos arquivos que não podem mudar, que são os da lista "Não mudam" de `specs/012-context-budget/plan.md` e os testes deles; (b) o texto que `withHistory(withMemories(...))` entrega hoje, em JSON, para todas as combinações de 0, 1 e 3 fatos, com e sem resumo e 0, 2, 8 e 16 mensagens, sem a combinação de resumo sem mensagens, incluindo textos com aspas, quebras de linha e os próprios marcadores

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: levar para `src/context/` o que o builder vai usar, sem mudança de comportamento

**⚠️ CRITICAL**: nenhuma história começa antes desta fase. No fim dela, o `/chat` envia exatamente o mesmo texto de hoje.

- [X] T002 Criar `src/context/clip.test.ts` com os casos de `clipSummary` que hoje estão em `src/agents/summary.test.ts`, agora com `clipText(texto, 200)`, e mais: tetos 0 (`""`), 1 e 20; texto exatamente no teto; emoji no ponto do corte, que nunca fica pela metade; e `estimateTokens` do resultado sempre até o teto. Deve falhar. Depois, criar `src/context/clip.ts` com `clipText(text, maxTokens)`, conforme `contracts/context-builder.md`, e fazer `src/agents/summary.ts` usá-la com `SUMMARY_MAX_TOKENS` no lugar de `clipSummary`, que sai
- [X] T003 [P] Criar `src/context/compose.test.ts` com os casos de `composeInput`, com e sem resumo, de `src/agents/history.test.ts` e os de `composeWithMemories` de `src/agents/memory.test.ts`, sem mudar o que eles conferem. Deve falhar: o módulo não existe
- [X] T004 Criar `src/context/compose.ts` com `composeInput`, `composeWithMemories`, `messageLine` e os textos das regras, movidos de `src/agents/history.ts` e `src/agents/memory.ts` sem mudar uma letra. `LITERAL_LIMIT` vai para `src/agents/summary.ts`. Os decoradores `withHistory` e `withMemories` ficam por enquanto, importando de `src/context/compose.ts`. Acertar os imports de `src/agents/context-meter.ts`, `src/agents/summary.ts`, `src/http/schemas.ts` e dos testes que usam essas funções. Nada em `src/context/` importa `src/agents/` nem `src/http/` (depende de T002 e T003)
- [X] T005 Em `src/agents/memory.ts`, `recallOrNothing` passa a devolver `RecalledMemory[]`. Em `src/agents/memory.test.ts`, o caso de sucesso confere também o `score`. Rodar `npm run typecheck` e `npm test`, e comparar o texto montado com o de T001 (depende de T004)

**Checkpoint**: mesmos textos, em outro lugar. Nada ainda é cortado.

---

## Phase 3: User Story 1 - Contexto com tamanho previsível (Priority: P1) 🎯 MVP

**Goal**: resumo, janela e memórias ficam dentro dos tetos padrão, e o que sai primeiro é o menos útil.

**Independent Test**: com tetos baixos, `buildContext` mantém as mensagens mais novas, os fatos de maior `score` e o começo do
resumo, e a mensagem atual vai inteira.

### Tests for User Story 1 ⚠️

- [X] T006 [P] [US1] Escrever `src/context/context-builder.test.ts` (deve falhar: o módulo não existe) com os casos de `contracts/context-builder.md`: sem cortes, janela, memórias, resumo, independência e intocáveis. Cada caso confere `text`, `sentMessages` e `cuts`. Nos de ordem de corte, baixar o teto passo a passo e conferir quem sai em cada passo: primeiro a mensagem mais antiga, primeiro o fato de menor `score`
- [X] T007 [US1] No mesmo `src/context/context-builder.test.ts`, as propriedades de `contracts/context-builder.md`, com entradas geradas por semente fixa: teto respeitado em cada seção (com os tetos padrão, no máximo 1.700 no total, SC-004), janela sem buracos, o que o teto menor mantém contido no que o maior mantinha, `memories + history + message === text`, mesma entrada → mesma saída e entrada não modificada. Mais o pior caso, com mensagens de 4.000 caracteres, em menos de 10 ms na melhor de 5 (depende de T006)
- [X] T008 [P] [US1] Em `src/context/compose.test.ts`, o caso novo "só resumo" da tabela "Texto montado" de `contracts/context-builder.md`: rótulo próprio, regras de uso, nenhuma menção às "mensagens abaixo" e nenhum rótulo de mensagens
- [X] T009 [P] [US1] Em `src/agents/context-meter.test.ts`, passar a montar as partes com `contextParts(buildContext(...), tools)`. Os casos continuam conferindo o mesmo. O de tamanho máximo usa tetos altos, para seguir medindo 16 mensagens de 4.000 caracteres. Acrescentar: com cortes, a divisão por fonte continua somando o corpo enviado, e `history` e `memories` só contam o que ficou
- [X] T010 [P] [US1] Em `src/agents/conversation.test.ts`: passar `budget` em toda chamada a `runChat`; trazer de `src/agents/history.test.ts` e `src/agents/memory.test.ts` os casos de composição (as opções chegam à estratégia, e crítico e regeneração recebem conversa, resumo e fatos); e acrescentar, com tetos baixos: `historyMessages` conta só as que foram; as mensagens, o resumo e os fatos guardados não mudam; a mensagem cortada entra no resumo seguinte; os resumos acontecem nos mesmos turnos que com tetos altos (FR-015); e o refletor da 009 não é afetado, porque recebe só a mensagem
- [X] T011 [P] [US1] Em `src/http/server.test.ts`, `start` passa `DEFAULT_CONTEXT_BUDGET`, com opção de trocá-lo. Casos novos: `createApp` sem `budget`, ou com um teto inválido, é recusado; com tetos baixos, pelo HTTP, a execução recebe só o que cabe, e `historyMessages` acompanha

### Implementation for User Story 1

- [X] T012 [US1] Em `src/context/compose.ts`, implementar o caso "só resumo" e fazer T008 passar. Os demais textos não mudam
- [X] T013 [US1] Criar `src/context/context-builder.ts`: `ContextBudget` conforme data-model.md `ContextBudget.summary`, data-model.md `ContextBudget.window` e data-model.md `ContextBudget.memories`; `DEFAULT_CONTEXT_BUDGET`; `ContextCuts` conforme data-model.md `ContextCuts.messages`, data-model.md `ContextCuts.memories` e data-model.md `ContextCuts.summary`; `ContextSections`; `BuiltContext`, com data-model.md `BuiltContext.sentMessages`; e `buildContext`, com a ordem de corte de research R4 e R5. Em empate de `score`, decide `createdAt` e, se igual, o `id`. Fazer T006 e T007 passarem (depende de T012)
- [X] T014 [US1] Em `src/agents/context-meter.ts`, `contextParts(context, tools)` usa as partes do `BuiltContext`, sem compor texto. Fazer T009 passar (depende de T013)
- [X] T015 [US1] Ligar tudo. `src/agents/conversation.ts`: data-model.md `ChatContext.budget`, obrigatório; chamar `buildContext` uma vez depois do recall e do resumo, executar a estratégia com `text` e preencher data-model.md `metrics.historyMessages` com `sentMessages`. `src/http/server.ts`: opção `budget`, validada por `ContextBudget`, repassada a `runChat`. `src/index.ts` e `src/summary-bench.ts`: `DEFAULT_CONTEXT_BUDGET`. Remover `withMemories` de `src/agents/memory.ts` e apagar `src/agents/history.ts` e `src/agents/history.test.ts`, conferindo antes que cada caso deles está em T003 ou T010. Fazer T010 e T011 passarem, com `npm run typecheck` e `npm test` verdes (depende de T014)

**Checkpoint**: o `/chat` já corta pelos tetos padrão. Dentro deles, o texto é o de antes.

---

## Phase 4: User Story 2 - O mesmo contexto em qualquer estratégia (Priority: P1)

**Goal**: prova de que há um só lugar de montagem e de que nenhuma estratégia precisa saber dele.

**Independent Test**: o mesmo pedido, com tetos baixos, entrega o mesmo texto às duas estratégias, com e sem reflexão.

### Tests for User Story 2 ⚠️

Comprovam o que a US1 entregou: devem passar logo. Se algum falhar, é defeito da US1.

- [X] T016 [US2] Em `src/agents/conversation.test.ts`, com `fakeOpenAi` (`src/agents/testing/`) e as estratégias reais (ReAct, plan-and-execute, e as duas com reflexão e regeneração), a mesma conversa com tetos baixos: toda chamada que leva o pedido contém o mesmo texto montado, e nenhuma contém um trecho cortado. As instruções do sistema e as ferramentas são iguais às da execução com tetos altos (FR-003, SC-005)
- [X] T017 [P] [US2] Em `src/http/server.test.ts`, uma estratégia nova, só acrescentada ao catálogo, recebe o contexto já cortado, com e sem `reflect` (cenário 4)
- [X] T018 [US2] Comparar o texto de `buildContext` com `DEFAULT_CONTEXT_BUDGET` ao gravado em T001, nas combinações que cabem nos tetos, e com tetos altos nas demais: idênticos (SC-003). Conferir com `grep` que só `src/context/context-builder.ts` usa `composeInput` e `composeWithMemories` em produção, e com o `shasum` de T001 que as estratégias, a arena e o bench não mudaram. Corrigir em `src/context/` ou `src/agents/conversation.ts` o que aparecer (depende de T016 e T017)

**Checkpoint**: trocar de estratégia não muda o contexto.

---

## Phase 5: User Story 3 - Ajustar os tetos sem mexer no código (Priority: P2)

**Goal**: os três tetos vêm do ambiente, e um valor errado impede a subida.

**Independent Test**: subir o servidor sem as variáveis, com uma válida e com uma inválida.

### Tests for User Story 3 ⚠️

- [X] T019 [US3] Em `src/config/env.test.ts`, os casos de `loadContextEnv` listados em `contracts/configuration.md` (devem falhar). O padrão esperado é `DEFAULT_CONTEXT_BUDGET`

### Implementation for User Story 3

- [X] T020 [US3] Em `src/config/env.ts`, `loadContextEnv(env)` com as variáveis e a mensagem de `contracts/configuration.md`, que preenchem data-model.md `ContextBudget.summary`, data-model.md `ContextBudget.window` e data-model.md `ContextBudget.memories`. Os padrões vêm de `DEFAULT_CONTEXT_BUDGET`, sem repetir os números. Em `src/index.ts`, ler os tetos junto das outras variáveis, antes de abrir a base, e passá-los a `createApp` no lugar do padrão (depende de T019)
- [X] T021 [P] [US3] Acrescentar a `.env.example` as três variáveis, em branco, com o padrão e o efeito do zero num comentário curto. Só esse arquivo: nunca abrir o `.env`. Se a edição for bloqueada, entregar as linhas ao usuário
- [X] T022 [US3] Subir `src/index.ts` sem custo e conferir: sem variáveis, com uma válida (a linha de início aparece) e o passo 4 de `specs/012-context-budget/quickstart.md`, com código 2 e sem criar a base. Usar outra porta, uma base temporária e encerrar só o processo iniciado aqui (depende de T020)

**Checkpoint**: um teto muda com uma variável e um reinício.

---

## Phase 6: User Story 4 - Ver o que ficou de fora (Priority: P2)

**Goal**: `metrics.contextCuts` em toda resposta 200.

**Independent Test**: comparar os números da resposta com o que a execução recebeu, com e sem cortes.

### Tests for User Story 4 ⚠️

- [X] T023 [US4] Devem falhar. Em `src/agents/conversation.test.ts`, `contextCuts` com cortes em cada seção, com os três ao mesmo tempo, com a mensagem mais recente cortada em parte (conta como 1) e sem cortes (zeros e `false`); as mensagens barradas por `LITERAL_LIMIT` não contam (research R8). Em `src/http/server.test.ts`, o campo aparece em toda resposta 200, com e sem cortes; não aparece nos corpos de erro; só traz dois números e um booleano; e um `contextCuts` ausente ou com campo a mais é recusado por `ChatResponse`. Atualizar os resultados esperados que comparam `metrics` inteiro

### Implementation for User Story 4

- [X] T024 [US4] Em `src/agents/conversation.ts`, incluir `cuts` como `contextCuts` em `ChatResult.metrics`. Em `src/http/schemas.ts`, data-model.md `ChatResponse.metrics.contextCuts`, com o `ContextCuts` de `src/context/context-builder.ts`. `Metrics`, `RunResult` e `src/scripts/conversa-longa.sh` não mudam. Fazer T023 passar (depende de T023)

**Checkpoint**: um corte nunca passa despercebido.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T025 [P] Atualizar os contratos publicados com uma nota curta que aponta para os da 012 (FR-022): `specs/007-persistent-conversation/contracts/history.md` e `specs/008-semantic-memory/contracts/memory.md` (composição em `src/context/compose.ts`, sem decoradores), `specs/010-context-metrics/contracts/context.md` (assinatura de `contextParts`), `specs/011-history-summary/contracts/summary.md` (`clipText`, `LITERAL_LIMIT`) e `specs/011-history-summary/contracts/http-chat.md` (garantia 1 e `contextCuts`)
- [X] T026 [P] Atualizar `CLAUDE.md`: linha do `npm run dev` (tetos, `contextCuts` e o contrato novo), variáveis em "Ambiente", e, em "Convenções", `src/context/`, histórico e memória por `buildContext` em vez de `withHistory` e `withMemories`, e a regra de que texto novo no pedido do `/chat` entra pelo builder, com teto
- [X] T027 Numa cópia do projeto fora do repositório, aplicar uma mutação por vez e confirmar que algum teste falha: cortar a mensagem mais nova primeiro; pular a que não cabe e seguir; cortar o fato de maior `score`; confiar na ordem da lista de fatos; inverter o empate; cortar um fato pela metade; contar rótulos no teto; passar a folga de uma seção para outra; cortar a mensagem atual; teto com `<` em vez de `<=`; sumir com a mensagem mais recente grande; deixar rótulos de seção vazia; aceitar teto negativo; `historyMessages` antes dos cortes; `contextCuts` zerado. Criar em `src/context/context-builder.test.ts`, ou no teste do módulo, o caso que faltar
- [X] T028 Subir o servidor de `src/index.ts` com um provedor falso local e uma base temporária e manter uma conversa de 10 turnos com respostas de cerca de 1.450 caracteres, com os tetos padrão e depois com `CONTEXT_BUDGET_WINDOW=4000`: conferir `historyMessages` e `contextCuts` com a tabela de research R6, os resumos no 9º turno nos dois casos, o stderr vazio e a base sem nenhuma mensagem perdida. Registrar a tabela em "Resultado", no fim de `specs/012-context-budget/tasks.md`
- [X] T029 Rodar `npm run typecheck` e `npm test`, conferir o `shasum` de T001 e reler `specs/012-context-budget/spec.md` contra o que foi entregue, requisito por requisito (depende de T025 a T028)
- [X] T030 Passos 2 e 3 de `specs/012-context-budget/quickstart.md` com o modelo real. **Gasta cota** (de 4 a 6 chamadas): só com a confirmação do usuário

---

## Phase 8: Esboço do usuário para o `buildContext`

**Purpose**: aplicar o esboço enviado em 2026-12-14 (research R4.1). Ele substitui o corte do resumo feito em T006 e T013.

- [X] T031 Em `src/context/context-builder.test.ts`, `src/agents/conversation.test.ts`, `src/agents/context-meter.test.ts`, `src/http/server.test.ts` e `src/config/env.test.ts`: resumo inteiro com qualquer teto acima de zero, breakdown por seção e `history` no lugar de `window`. Devem falhar
- [X] T032 Em `src/context/context-builder.ts`: seções com itens, teto e regra de corte (`never`, `oldestFirst`, `lowestScoreFirst`), `fitToBudget`, montagem, data-model.md `BuildContext.breakdown` e `cutsOf`. Ajustar `src/agents/conversation.ts`, `src/agents/context-meter.ts` e `src/config/env.ts` (depende de T031)
- [X] T033 Atualizar a spec, os contratos e `CLAUDE.md`, repetir as mutações, a comparação com os textos de T001 e o servidor com provedor falso, e conferir os gates em `specs/012-context-budget/tasks.md` (depende de T032)

## Phase 9: Nomes e teto do resumo (clarificação de 2026-12-15)

**Purpose**: um `.env` com `CONTEXT_BUDGET_HISTORY` e `CONTEXT_BUDGET_SYSTEM` era ignorado sem aviso, e o teto do resumo não
mudava nada acima de zero (spec, Clarifications 2026-12-15; FR-013a, FR-013b).

- [X] T034 Em `src/config/env.test.ts`: o nome da janela passa a ser `CONTEXT_BUDGET_HISTORY`; nomes desconhecidos com o
  prefixo (genérico, `CONTEXT_BUDGET_SYSTEM`, `CONTEXT_BUDGET_WINDOW`) impedem a subida; em branco e outro prefixo são
  ignorados; junto com valor inválido; o `.env` de quatro linhas do usuário. Em `src/agents/summary.test.ts`: teto 100 e 400,
  prompt idêntico com o padrão, `summaryCap` e teto inválido. Rodar antes do código e ver falhar
- [X] T035 Em `src/config/env.ts`: `CONTEXT_BUDGET_HISTORY` e a recusa de nomes desconhecidos (`contracts/configuration.md`)
- [X] T036 Em `src/agents/summary.ts`: `createSummarizer({ maxTokens })`, `summarizerPrompt(maxTokens)` e `summaryCap`; em
  `src/index.ts`, o teto do resumo vai ao summarizer
- [X] T037 Atualizar spec, `data-model.md`, `research.md`, `quickstart.md`, os contratos, as notas da 011, `CLAUDE.md` e
  `.env.example`; conferir a subida com as quatro linhas do usuário e mutações sobre o código novo

---

## Dependencies & Execution Order

```text
Setup (T001) → Foundational (T002–T005) → US1 (T006–T015) ─┬→ US2 (T016–T018)
                                                           ├→ US3 (T019–T022)
                                                           └→ US4 (T023–T024)
US2 + US3 + US4 → Polish (T025–T030)
```

- **US1** entrega o corte. As outras três só dependem dela.
- **US2 e US4** mexem em `src/agents/conversation.test.ts` e `src/http/server.test.ts`: fazer uma depois da outra.
- **US3** não toca nesses arquivos e pode andar ao lado das duas.

### Within Each User Story

Testes → implementação → `npm run typecheck` e `npm test` verdes antes da próxima história.

### Parallel Opportunities

- **Foundational**: T002 e T003.
- **US1**: T006, T008, T009, T010 e T011, em arquivos diferentes.
- **US2**: T016 e T017.
- **US3**: T021 ao lado de T019 e T020.
- **Polish**: T025 e T026.

## Parallel Example: User Story 1

```text
Task: "T006 ordem de corte em src/context/context-builder.test.ts"
Task: "T008 caso só resumo em src/context/compose.test.ts"
Task: "T009 medição em src/agents/context-meter.test.ts"
Task: "T010 runChat com tetos em src/agents/conversation.test.ts"
Task: "T011 opção budget em src/http/server.test.ts"
```

---

## Implementation Strategy

### MVP First

Setup + Foundational + **US1**: o contexto já tem tamanho previsível, com os tetos padrão.

### Incremental Delivery

1. US1 → o corte, na ordem certa.
2. US2 → prova de que vale para todas as estratégias.
3. US3 → tetos no ambiente.
4. US4 → cortes visíveis na resposta.
5. Polish → documentação, mutações, servidor no ar e, com confirmação, o modelo real.

## Notes

- `npm test` nunca chama o modelo real.
- O teste de recall com 1.000 fatos (`src/memory/`) pode falhar com a máquina muito carregada: repetir antes de investigar.
- Commit só quando o usuário pedir; `git push` só com aprovação manual.

## Resultado (2026-12-14)

- **T018**: nada a corrigir. Os 21 textos gravados antes da feature são idênticos aos de `buildContext` com os tetos padrão.
- **T022**: o servidor sobe sem as variáveis e com uma válida. Com `CONTEXT_BUDGET_MEMORIES=muito`, sai com código 2, sem criar
  a base.
- **T027**: 31 mutações, todas detectadas. Os 59 arquivos protegidos estão iguais.
- **T028**: servidor do projeto com provedor falso, 10 turnos e respostas de 1.450 caracteres. Cada par é `historyMessages` e
  `contextCuts.messages`:

```text
turno                              1     2     3     4     5     6     7     8     9    10
padrão (janela 1.200)            0/0   2/0   4/0   6/0   6/2   6/4   6/6   6/8   6/2   6/4
CONTEXT_BUDGET_WINDOW=4000       0/0   2/0   4/0   6/0   8/0  10/0  12/0  14/0   8/0  10/0
WINDOW=20 e SUMMARY=10           0/0   1/2   1/4   1/6   1/8  1/10  1/12  1/14   1/8  1/10
```

  O resumo foi refeito no 9º turno nos três casos, as 20 mensagens ficaram na base por inteiro e as instruções do sistema foram
  as mesmas. Nada no stderr, nenhum incidente e nenhuma memória.
- **T030** (2026-12-15, modelo do `.env` pelo OpenRouter, 3 pedidos, **6 chamadas**, base temporária):
  - Passo 2 (`CONTEXT_BUDGET_WINDOW=20`): `historyMessages` 1 e `contextCuts.messages` 2; a resposta anterior, de 204
    caracteres, foi cortada. Sem ela, o modelo consultou os alertas de novo e acertou (ALT-001), mas respondeu dentro de um
    bloco JSON, imitando o formato das linhas do histórico. `promptTokens` 4.492.
  - Passo 3 (tetos padrão, mesmo `ID`): `contextCuts` zerado e `historyMessages` 4; resposta em texto normal, também
    ALT-001. `promptTokens` 5.094 (602 a mais que no passo 2, ambos com 2 chamadas).
  - `contextBreakdown.history` deu 312 no passo 2: 156 por chamada, dos quais 20 são o conteúdo cortado; o resto é o texto
    fixo em volta do histórico, que o teto não cobre (conferido montando o mesmo contexto localmente).
- **T031 a T033** (esboço do usuário, depois das demais): 789 testes verdes, 25 mutações sobre o código novo, todas detectadas, e
  os 21 textos de T001 continuam idênticos. No servidor com provedor falso, as mensagens enviadas e cortadas são as da tabela
  acima, e `contextCuts.summary` só é verdadeiro com `CONTEXT_BUDGET_SUMMARY=0`.
- **T034 a T037** (2026-12-15): 801 testes verdes e typecheck limpo; 7 mutações sobre o código novo, todas detectadas. Subida
  com as quatro linhas do usuário, sem carregar o `.env`: com `CONTEXT_BUDGET_SYSTEM`, código 2, a mensagem do contrato e
  nenhuma base criada; com `CONTEXT_BUDGET_WINDOW`, a indicação do nome novo; sem `CONTEXT_BUDGET_SYSTEM`, o servidor sobe.
  Nenhuma chamada ao modelo. Os registros acima, anteriores a esta fase, usam o nome antigo `CONTEXT_BUDGET_WINDOW`.
