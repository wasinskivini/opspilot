---

description: "Task list: Refletor de aprendizado"
---

# Tasks: Refletor de aprendizado

**Input**: Design documents from `specs/009-learning-reflector/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: pedidos pela spec (FR-021) e pela constituição (princípio V). Em cada fase, os testes vêm antes da
implementação e devem falhar primeiro, salvo onde a tarefa diz que eles só comprovam algo já entregue.

**Organization**: tarefas agrupadas por user story. A US1 entrega o aprendizado; as outras dependem dela.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivo diferente, sem dependência de tarefa incompleta)
- **[Story]**: história da spec (US1, US2, US3, US4)
- Projeto único: tudo em `src/` na raiz do repositório

---

## Phase 1: Setup

**Purpose**: linha de base

- [X] T001 Rodar `npm run typecheck` e `npm test` e confirmar que estão verdes, com o modelo da memória em `data/models`. Gravar numa pasta temporária, fora do repositório, o `shasum` dos arquivos que não podem mudar: em `src/agents/`, `react.ts`, `plan-and-execute.ts`, `reflection.ts`, `history.ts`, `memory.ts`, `conversation.ts`, `tools.ts`, `tools.test.ts`, `prompts.ts` e `index.ts`; mais `src/http/schemas.ts`, `src/http/errors.ts`, `src/arena.ts`, `src/arena.test.ts`, `src/bench.ts`, `src/bench.test.ts`, `src/scripts/seed.ts`, `src/mcp/*.ts` e `src/store/*.ts`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: a conferência de segredos e a gravação cancelável

**⚠️ CRITICAL**: nenhuma história começa antes desta fase. A conferência de segredos serve à US2, mas fica aqui
porque o refletor não pode gravar nada sem ela.

- [X] T002 [P] Escrever `src/agents/secret-guard.test.ts` (deve falhar: o módulo não existe): as 4 regras de research R6; os 12 segredos e os 13 fatos legítimos do protótipo ("…cofre de segredos: Vault" documentado como barrado por engano); valor secreto da mensagem repetido no fato sem a palavra senha; as 10 mensagens com segredo de research R8, com "admin/admin123" registrada como limite conhecido; entradas hostis no tamanho máximo (fato de 500 e mensagem de 4.000 caracteres) em menos de 50 ms. Todos os valores são inventados
- [X] T003 Implementar `hasSecret(fact, message)`, pura, em `src/agents/secret-guard.ts`, conforme contracts/learning.md e research R6. Fazer T002 passar (depende de T002)
- [X] T004 [P] Acrescentar a `src/memory/memory-store.test.ts` (devem falhar) os casos do sinal em `remember`: abortado antes ou durante o cálculo, rejeita com o motivo do sinal, sem gravar e sem virar `MemoryUnavailableError`; sem sinal, tudo como na 008
- [X] T005 Em `src/memory/memory-store.ts`, acrescentar data-model.md `MemoryStore.remember` (`options.signal`) à interface e ao `SqliteMemoryStore`, conferido depois do cálculo e antes da transação. Fazer T004 passar (depende de T004)

**Checkpoint**: peças prontas; nada ligado ao `/chat` ainda.

---

## Phase 3: User Story 1 - O copiloto aprende sozinho (Priority: P1) 🎯 MVP

**Goal**: depois de uma resposta 200 com `userId`, um fato durável da mensagem é guardado, e o agente deixa de
gravar por conta própria.

**Independent Test**: enviar uma mensagem com fato durável, esperar o aprendizado e conferir que o fato
acompanha uma pergunta próxima em outra conversa.

### O refletor

- [X] T006 [US1] Escrever `src/agents/learning.test.ts` (deve falhar) com `ScriptedModel`, cálculo falso e `:memory:`: grava o fato aparado para a pessoa certa; `hasLearning` false não grava nem loga, mesmo com `fact` preenchido; o modelo recebe o prompt e só a mensagem, como JSON numa linha, mesmo com aspas e quebras de linha; repetir o fato mantém um registro; linha de log de gravação e de substituição; `learn` volta antes de a análise terminar e nunca lança, nem com falha do modelo ou do store; `drain` espera os em curso
- [X] T007 [US1] Implementar `src/agents/learning.ts`: `learningSchema` (data-model.md `Learning.hasLearning` e data-model.md `Learning.fact`, este validado por `Fact`), o prompt de contracts/learning.md e `createLearner` com `learn` e um `drain` que só espera. Saída estruturada e `safeParse` conforme research R2; `hasSecret` antes de gravar; log de contracts/learning.md ("Log"), sem nunca usar `error.message` (research R3). Prazo, ordem e limite do `drain` entram em T019. Fazer T006 passar (depende de T003, T005, T006)

### Medição com o modelo real

- [X] T008 [US1] Criar `src/learning-bench.ts`, com testes em `src/learning-bench.test.ts`, e o script `learning-bench` em `package.json` (`tsx --env-file-if-exists=.env src/learning-bench.ts`): o conjunto de research R8 copiado sem mudanças; um refletor por mensagem, com um `MemoryStore` que só captura o que seria gravado; tabela com acertos e erros dos 3 grupos e as metas; código 0 se todas forem atingidas, 1 se não, 2 em erro de configuração. A contagem é uma função pura, testada com `ScriptedModel` (10, 20 e 10 mensagens; vazamento = o valor secreto no texto gravado) (depende de T007)
- [ ] T009 [US1] **Ponto de parada**: pedir a confirmação do usuário, porque são 40 chamadas ao OpenRouter, com custo. Rodar `npm run learning-bench` e registrar o resultado em `specs/009-learning-reflector/research.md`, R8. Metas: SC-001 8/10, SC-002 19/20, SC-003 0 vazamentos. Abaixo delas, ajustar só o prompt em `src/agents/learning.ts` (e em `contracts/learning.md`), sem tocar no conjunto, registrando cada tentativa; se não chegar lá, relatar e parar. Sem a confirmação, seguir e deixar esta tarefa aberta (depende de T008)

### Ligação ao agente e ao `/chat`

- [X] T010 [US1] Reescrever `src/agents/memory-tools.test.ts` (deve falhar) para uma única ferramenta, `forget_preference`: apaga e devolve `{ forgotten }`; `MEMORY_NOT_FOUND` para id de outra pessoa, sem apagar; schema só com `id`, no formato `MEM-NNN`; um `userId` nos argumentos não muda a pessoa; as 6 regras; a descrição diz que os fatos são guardados sozinhos depois da resposta, e para não afirmar que guardou nem que não consegue (FR-018)
- [X] T011 [US1] Em `src/agents/memory-tools.ts`, aplicar data-model.md `createMemoryTools`: remover `remember`, trocar `forget` por `forget_preference` e usar a descrição de contracts/learning.md. Fazer T010 passar (depende de T010)
- [X] T012 [US1] Adaptar `src/http/server.test.ts` e acrescentar os casos da US1 (devem falhar): o harness ganha um refletor real com um segundo `ScriptedModel`, que por padrão responde `hasLearning` false, para não alterar as contagens do modelo do agente; os casos da 008 que gravavam pela ferramenta `remember` passam a gravar por `h.memories` ou pelo refletor; aprender numa conversa e lembrar em outra; mensagem com fato e pedido; sem `userId`, nenhuma análise; resposta parcial com 200 também aprende; as duas estratégias e `reflect: true` aprendem, e a estratégia recebe só `forget_preference`; `createApp` sem `learner` é recusado (depende de T007, T011)
- [X] T013 [US1] Em `src/http/server.ts`, acrescentar data-model.md `ChatAppOptions.learner` e, só com `userId`, chamar `learner.learn(userId, message)` no evento `finish` da resposta 200 (research R1) (depende de T012)
- [X] T014 [US1] Em `src/index.ts`, criar o refletor com o modelo do agente e as memórias abertas, e passá-lo a `createApp`. Fazer T012 passar; rodar `npm run typecheck` e `npm test` (depende de T013)

**Checkpoint**: o `/chat` aprende e lembra. Ainda não há prazo, ordem garantida nem espera no encerramento.

---

## Phase 4: User Story 2 - Só guarda o que deve (Priority: P1)

**Goal**: segredos, resultados inválidos e ordens contidas na mensagem não chegam à memória nem ao log.

**Independent Test**: um modelo falso que devolve segredos e lixo não consegue gravar nada.

> Estes testes comprovam a conferência ligada em T007. Se algum falhar, corrigir em `src/agents/learning.ts`. A
> parte que depende do modelo real (o que é durável) é medida em T009.

- [X] T015 [US2] Acrescentar a `src/agents/learning.test.ts`: fato com segredo, e fato que repete o segredo da mensagem sem a palavra senha, são descartados com a linha própria; "me chame de Vini, meu token é ghp_…" com o fato limpo grava só o nome; fato vazio, só com espaços ou com 501 caracteres, campo faltando, tipo errado e resultado `undefined` são descartados; mensagem que imita o prompt continua numa só linha JSON
- [X] T016 [US2] Acrescentar a `src/agents/learning.test.ts` o log sem textos: usar o `ChatOpenAI` real com um `fetch` falso, injetado em `configuration.fetch`, que devolve argumentos de tipo errado, JSON quebrado e um 400 que repete o pedido (research R3); nenhuma linha de log contém a mensagem, o fato, o segredo nem o `userId` (depende de T015)
- [X] T017 [US2] Acrescentar a `src/http/server.test.ts` um pedido com segredo, com o modelo do refletor devolvendo o segredo: resposta 200 normal e nenhum registro em `memories`

**Checkpoint**: US1 e US2 completas. É o mínimo para usar com mensagens de verdade.

---

## Phase 5: User Story 3 - Aprender nunca atrapalha (Priority: P1)

**Goal**: a resposta não espera, falhas ficam contidas, a ordem por pessoa é mantida e o servidor encerra limpo.

**Independent Test**: com a análise parada, a resposta sai no tempo de sempre; com ela falhando, nada muda para
quem pergunta.

### Tests for User Story 3 ⚠️

> **NOTE: escrever primeiro e ver falhar, salvo os que já passam pela forma como T007 e T013 foram feitas**

- [X] T018 [P] [US3] Acrescentar a `src/agents/learning.test.ts`: análise ou cálculo além do prazo → `falhou`, e nada é gravado depois, mesmo quando o cálculo termina; duas mensagens da mesma pessoa com a primeira análise mais lenta → a segunda fica como a mais recente; uma falha não trava as seguintes da mesma pessoa; pessoas diferentes não esperam umas pelas outras; `drain` termina assim que tudo acaba, aborta o que passar do limite sem gravar, e depois dele `learn` não faz nada; a fila da pessoa é removida quando esvazia
- [X] T019 [US3] Em `src/agents/learning.ts`: prazo por aprendizado com `runWithDeadline` (data-model.md `LEARNING_TIMEOUT_MS`); gravação encadeada por pessoa, com a análise começando na hora (research R4); `drain` com data-model.md `DRAIN_TIMEOUT_MS`, sinal de encerramento e recusa de novos (research R5). Fazer T018 passar (depende de T018)
- [X] T020 [US3] Acrescentar a `src/http/server.test.ts`: com a análise parada, a resposta chega em menos de 50 ms além do normal; com a análise falhando, a resposta tem o mesmo conteúdo e o pedido seguinte funciona; 400, 404, 422, 500, 504 e cliente desconectado não geram análise. Correção, se preciso, em `src/http/server.ts` (depende de T019)
- [X] T021 [US3] Acrescentar a `src/index.test.ts` (deve falhar) o encerramento: com um aprendizado em curso, a base só é fechada depois dele; com um aprendizado travado, o encerramento termina no limite e nada é gravado; a ordem é servidor, refletor, base
- [X] T022 [US3] Em `src/index.ts`, extrair o encerramento para uma função exportada (parar o servidor → `learner.drain()` → fechar a base) e usá-la em `SIGINT` e `SIGTERM`, seguida de `process.exit`, para um download de modelo travado não segurar o processo (research R5). Fazer T021 passar (depende de T019, T021)

**Checkpoint**: seguro para uso em plantão.

---

## Phase 6: User Story 4 - Esquecer uma preferência (Priority: P2)

**Goal**: apagar na hora, com confirmação, sem que o aprendizado traga o fato de volta.

**Independent Test**: apagar um fato pelo `/chat` com o ReAct real e conferir que ele não volta depois do
aprendizado daquela mensagem.

> A ferramenta foi entregue em T011. Estes testes comprovam a convivência com o refletor.

- [X] T023 [US4] Em `src/http/server.test.ts`, trocar o fluxo da 008 com o ReAct real e `ScriptedModel`: aprender "Vini"; corrigir com "não, me chame de Vinicius" (`forget_preference` no `trace`, depois o refletor grava o novo) e ver só o fato novo no prompt de outra conversa; "esqueça como eu gosto de ser chamado" apaga, o refletor devolve `hasLearning` false, e a tabela continua vazia depois do aprendizado. Correção, se preciso, em `src/agents/memory-tools.ts` ou `src/http/server.ts` (depende de T014, T019)

**Checkpoint**: as quatro histórias completas.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T024 [P] Atualizar `CLAUDE.md`: na linha `npm run dev`, o aprendizado automático e `forget_preference` no lugar de `remember` e `forget`, com o link do contrato e o custo de uma chamada a mais; a linha `npm run learning-bench`, avisando do custo; em Convenções, o refletor em `src/agents/learning.ts` (fora do grafo, depois da resposta), a ordem por pessoa, a conferência de segredos e a regra de não registrar `error.message`
- [X] T025 [P] Anotar a substituição em `specs/008-semantic-memory/`: em `contracts/http-chat.md` e `contracts/memory.md`, que as ferramentas mudaram na 009; em `tasks.md`, que a T033 passa a ser medida pelo SC-007 da 009
- [X] T026 Rodar `npm run typecheck` e `npm test`, e comparar o `shasum` de T001: todos os arquivos da lista devem estar iguais. Procurar em `src/` usos restantes das ferramentas `remember` e `forget`: só o método do store pode continuar
- [ ] T027 Executar os passos 3 a 5 de `specs/009-learning-reflector/quickstart.md` com o modelo de linguagem real (usa a chave do OpenRouter e tem custo; pedir confirmação antes), com as duas estratégias e com `reflect`. SC-007: 10 repetições com pelo menos 9 acertos. SC-005: fato disponível em até 5 s em 9 de 10. Conferir que o agente não diz que guardou nem que não consegue; se disser, ajustar a descrição em `src/agents/memory-tools.ts` e repetir. Registrar o resultado no fim deste arquivo

---

## Dependencies & Execution Order

### Phase Dependencies

```text
Setup (T001) → Foundational (T002–T005) → US1 (T006–T014) ─┬─ US2 (T015–T017) ─┐
                                                           ├─ US3 (T018–T022) ─┼─ Polish (T024–T027)
                                                           └─ US4 (T023) ──────┘
```

- **T009** é um ponto de parada com custo. Se as metas falharem, não seguir para T010.
- **US2** e **US3** dependem só da US1, mas editam os mesmos arquivos de teste. Para uma pessoa só, seguir a
  ordem do arquivo.
- **US4** depende também de T019, porque a correção conta com a ordem por pessoa.

### Within Each User Story

Testes → implementação → `npm run typecheck` e `npm test` verdes antes da próxima história.

### Parallel Opportunities

- **Foundational**: T002 e T004, cada uma seguida da sua implementação (T003 e T005).
- **US1**: T010 e T011 não dependem do refletor e podem andar junto de T006 a T008.
- **US3**: T018 pode ser escrita enquanto a US2 termina em `server.test.ts` (T017).
- **Polish**: T024 e T025.

## Parallel Example: Foundational

```text
Task: "T002 testes da conferência de segredos em src/agents/secret-guard.test.ts"
Task: "T004 testes do sinal em remember em src/memory/memory-store.test.ts"
```

---

## Implementation Strategy

### MVP First

Setup + Foundational + **US1**: o copiloto aprende e lembra. Já sai com a conferência de segredos, mas sem prazo,
ordem por pessoa nem encerramento limpo. Serve para validar, não para o plantão.

### Incremental Delivery

1. Foundational → segredos barrados em código, antes de existir qualquer gravação automática.
2. US1 → medir o prompt (T009) e só então ligar ao `/chat`.
3. US2 → prova de que segredos e lixo não passam, nem para o log.
4. US3 → prazo, ordem e encerramento. Necessária antes do uso em plantão.
5. US4 → corrigir e esquecer sem reaprender.
6. Polish → documentação e validação com modelo real.

## Notes

- `npm test` nunca chama o modelo real: só T009 e T027 têm custo, e as duas pedem confirmação.
- O conjunto de referência de research R8 não muda durante a implementação.
- Commit só quando o usuário pedir; `git push` só com aprovação manual.

## Resultado (2026-12-11)

- **T009**: aberta. A cota gratuita diária do OpenRouter acabou no meio da medição (research R8, "Medições"). Rodar
  `npm run learning-bench` com a cota renovada; abaixo das metas, só o prompt muda.
- **T018**: a remoção da fila de cada pessoa não é visível de fora do refletor, então não tem teste automático.
  Conferida à parte: 200 mensagens de 100 pessoas, 100 filas durante e 0 depois.
- **T022**: um segundo Ctrl+C durante o encerramento é ignorado. Conferido com `npm run dev` e um provedor falso:
  com um aprendizado em curso, o fato foi gravado e o processo saiu com código 0 em 2,3 s; com ele travado, saiu
  com código 0 em 5,3 s, sem gravar.
- **T027**: aberta. Precisa do modelo real, tem custo e espera a confirmação do usuário.
