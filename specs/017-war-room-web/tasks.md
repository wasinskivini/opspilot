---

description: "Task list: War room: a tela do plantão"
---

# Tasks: War room: a tela do plantão

**Input**: Design documents from `specs/017-war-room-web/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md),
[contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: exigidos pela constituição (princípio V). Em cada fase, os testes vêm antes da implementação e devem falhar primeiro.
Nenhum usa rede nem o modelo real.

**Organization**: uma fase por história. A US5 (P2) vem logo depois da US1 porque, sem ela, o navegador não deixa a tela falar com a
API real; as demais seguem a prioridade da spec.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivo diferente, sem dependência de tarefa incompleta)
- **[Story]**: história da spec (US1 a US5)
- A tela fica em `web/`, e o servidor, em `src/`. Antes de mexer em `web/`, ler `.github/instructions/design.instructions.md`
- "Com a API falsa" = `fetch` injetado, atendido por `web/src/testing/fake-api.ts`

---

## Phase 1: Setup

**Purpose**: linha de base e o workspace da tela de pé

- [X] T001 Rodar `npm run typecheck` e `npm test` e anotar o número de testes (1059, com 2 pulados, em 2026-12-16). Numa pasta
  temporária, fora do repositório, gravar o `shasum` dos arquivos da lista "Não mudam" de `specs/017-war-room-web/plan.md`
- [X] T002 Criar o workspace: em `package.json`, `workspaces: ["web"]`, o script `web` e os scripts `test` e `typecheck` cobrindo
  também a tela; `web/package.json` (dependências do plan.md; scripts `dev`, `build`, `preview`, `typecheck`, `test` e `fake-api`),
  `web/tsconfig.json` (JSX e DOM, separado do da raiz), `web/vite.config.ts` (`base` e porta fixa, research R9), `web/index.html`
  (`lang="pt-BR"`), `web/src/main.tsx` (o único a importar CSS) e um `web/src/App.tsx` só com o `h1`. Rodar `npm install` e conferir
  que `npm run mcp` continua só com o protocolo no stdout (research R1)
- [X] T003 Criar `web/src/testing/dom.ts` (jsdom, com o substituto de `showModal` e `close`, research R2) e `web/src/App.test.tsx`
  com um teste que encontra o `h1`. `npm test` e `npm run typecheck` verdes na raiz

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: tokens, schemas, cliente da API e a API falsa, usados por todas as histórias

**⚠️ CRITICAL**: nenhuma história da tela começa antes desta fase. A US5 só depende da T001.

- [X] T004 [P] Escrever `web/src/styles/tokens.test.ts` (deve falhar): todo token de cor das instruções de design existe, com
  `light-dark()`; cada par de texto e fundo tem contraste de 4.5:1, e bordas de campo, foco e ícones, 3:1, nos dois temas; os
  tokens de espaço são os oito da escala; `web/src/styles/app.css` e `web/src/components/` não têm valor de cor. Depois, criar
  `web/src/styles/tokens.css` e a base de `web/src/styles/app.css` (research R8)
- [X] T005 [P] Escrever `web/src/api/schemas.test.ts` (deve falhar): resposta 200 com campos a mais é aceita; evento de tipo
  desconhecido, ou conhecido e fora do formato, vira `unknown` sem derrubar os demais nem mudar a ordem; erro com código
  desconhecido é aceito. E `web/src/api/contract.test.ts` (deve falhar): os tipos de `ChatTraceEvent` (`src/graph/trace.ts`) e os
  códigos de `ErrorBody` (`src/http/schemas.ts`) são exatamente os que a tela conhece, fora a lista à parte dos previstos para
  a feature de aprovação, que o servidor ainda não pode ter (research R3)
- [X] T006 Criar `web/src/api/schemas.ts`: resposta 200, `ErrorBody`, a lista de códigos conhecidos, a dos previstos para a feature de aprovação
  (vazia até a T028) e data-model.md `TraceItem.type`
- [X] T007 Criar `web/src/testing/fake-api.ts`, uma função `Request → Response` com roteiro por mensagem: resposta completa, com os
  9 eventos; parcial; e cada erro de `specs/017-war-room-web/contracts/web-ui.md` "Erros". Em `web/src/api/contract.test.ts`,
  conferir as respostas 200 e de erro dela com `ChatResponse` e `ErrorBody` do servidor. Criar `web/src/testing/serve-fake-api.ts`,
  que a serve em `127.0.0.1:3001`, ou em `PORT`, com CORS, e lista os roteiros ao iniciar
- [X] T008 Escrever `web/src/api/client.test.ts` (deve falhar), com a API falsa: cada linha de data-model.md `CallResult.kind` e
  data-model.md `Failure.kind`, fora o 202; corpo enviado só com `message` e `conversationId`; prazo de 200 s com relógio injetado;
  uma única chamada em toda falha (FR-004). Depois, criar `web/src/api/client.ts` com `sendMessage`, que nunca lança

**Checkpoint**: a tela tem com quem falar, sem servidor e sem custo.

---

## Phase 3: User Story 1 - Conversar com o copiloto pela tela (Priority: P1) 🎯 MVP

**Goal**: perguntar, ler a resposta, continuar a conversa, começar outra e entender cada falha.

**Requisitos**: FR-001 a FR-007.

**Independent Test**: com `PORT=3000 npm run fake-api -w web` e `npm run web`, perguntar, continuar, começar outra conversa e
provocar cada erro.

### Tests for User Story 1 ⚠️

- [X] T009 [P] [US1] Escrever `web/src/chat/state.test.ts` (deve falhar): as transições de data-model.md `ChatState.phase` sem 202;
  data-model.md `ChatState.conversationId` mantido depois de uma falha e zerado na conversa nova; data-model.md
  `ChatState.waitingSince`; itens na ordem; envio fora de `idle` e conversa nova durante a espera ignorados (research R7)
- [X] T010 [P] [US1] Escrever `web/src/chat/error-text.test.ts` (deve falhar): cada linha de
  `specs/017-war-room-web/contracts/web-ui.md` "Erros" tem mensagem própria e a ação indicada; `MODEL_UNAVAILABLE` com e sem
  ferramentas executadas; código desconhecido usa a mensagem da API (SC-004)
- [X] T011 [US1] Em `web/src/App.test.tsx` (devem falhar), com a API falsa, os 6 cenários da US1 e
  `specs/017-war-room-web/contracts/web-ui.md` "Conversa": exemplo clicável envia; mensagem na tela antes da resposta, com o tempo
  correndo; `conversationId` na segunda mensagem e ausente depois de "nova conversa"; Enter, Shift+Enter e Enter em composição;
  vazia e acima de 4000 não enviam; parcial marcada; `requestId` copiável no erro; texto com `<img onerror>` aparece como texto
  (FR-007); clique duplo em enviar faz uma chamada (FR-003); axe sem violações nos estados vazio, esperando, com resposta e com erro

### Implementation for User Story 1

- [X] T012 [P] [US1] Criar o reducer puro em `web/src/chat/state.ts` (data-model.md `ChatState.phase`, data-model.md
  `ChatState.conversationId`, data-model.md `ChatState.waitingSince`, data-model.md `ChatState.items`, data-model.md `Item.kind`,
  data-model.md `Item.retryText`)
- [X] T013 [P] [US1] Criar `web/src/chat/error-text.ts`, pura: de data-model.md `Failure.kind` a mensagem, detalhes e ação
- [X] T014 [P] [US1] Criar `web/src/components/Composer.tsx` e `web/src/components/Waiting.tsx`: campo com `label`, motivo do bloqueio
  à vista, e tempo decorrido que não é anunciado a cada segundo
- [X] T015 [US1] Criar `web/src/components/ErrorNotice.tsx` (`role="alert"`, copiar o `requestId`, e a ação da T013 só quando
  o `App` a fornece: "ver raciocínio" chega na T036, e a engrenagem, na T041, sem botão morto até lá) e
  `web/src/components/Conversation.tsx` (`role="log"`, estado vazio com 2 a 3 exemplos, marca de parcial, quebras de linha
  preservadas)
- [X] T016 [US1] Ligar tudo em `web/src/App.tsx`, com `fetch`, relógio e URL injetáveis e a URL padrão de data-model.md
  `Settings.apiUrl`; o estilo em `web/src/styles/app.css`

**Checkpoint**: a conversa funciona com a API falsa.

---

## Phase 4: User Story 5 - Permitir a tela na API (Priority: P2)

**Goal**: o navegador usa a API só a partir das origens da lista; os demais clientes não percebem mudança.

**Requisitos**: FR-020 a FR-023.

**Independent Test**: os três `curl` de `specs/017-war-room-web/quickstart.md` §4.

### Tests for User Story 5 ⚠️

- [X] T017 [P] [US5] Em `src/config/env.test.ts` (devem falhar), `loadCorsEnv`: ausente ou em branco usa o padrão; lista com espaços;
  `*`, `null`, caminho, barra final, outro protocolo e item vazio lançam `ConfigError` com a variável e a posição, sem o valor
  (FR-020, FR-023)
- [X] T018 [P] [US5] Escrever `src/http/cors.test.ts` (deve falhar): cada linha de `specs/017-war-room-web/contracts/cors.md`
  "Respostas", num app Express mínimo
- [X] T019 [US5] Em `src/http/server.test.ts` (devem falhar), com `origins` no harness: cabeçalhos em 200, 400, JSON malformado, 404,
  413, 422, 500, 503 e 504 do `/chat`, em `/requests/:id`, em `/stats` e numa rota inexistente (FR-021); origem fora da lista dá 403 sem
  chamar a estratégia nem gravar registro, com `requestId` só no `/chat` e uma linha `rejected` no log; domínio apontado para a
  máquina local (`Host` e `Origin` iguais, fora da lista) também dá 403 (SC-007); a verificação prévia não gera linha de log nem
  registro (FR-022); sem `Origin`, mesmos status e corpos; `createApp` sem `origins` é recusado. Em `src/index.test.ts` (deve
  falhar), `OPSPILOT_CORS_ORIGINS` inválida impede a subida com código 2

### Implementation for User Story 5

- [X] T020 [P] [US5] Criar `loadCorsEnv` em `src/config/env.ts` (data-model.md `CorsConfig.origins`)
- [X] T021 [US5] Criar `src/http/cors.ts`: os cabeçalhos com a resposta à verificação prévia, a recusa e `OriginNotAllowedError`
  (research R4); o código `ORIGIN_NOT_ALLOWED` em `src/http/schemas.ts`, e o 403 em `src/http/errors.ts`
- [X] T022 [US5] Em `src/http/server.ts`, a opção obrigatória `origins` e a ordem: cabeçalhos, `requestId` do `/chat`, recusa, leitura
  do corpo; em `src/index.ts`, carregar a lista e entregá-la ao app. Ajustar as demais chamadas de `createApp` em
  `src/http/server.test.ts`
- [X] T023 [US5] Incluir `ORIGIN_NOT_ALLOWED` nos códigos conhecidos de `web/src/api/schemas.ts` (o teste da T005 acusa a falta) e
  documentar `OPSPILOT_CORS_ORIGINS` em `.env.example`, sem abrir o `.env`

**Checkpoint**: MVP. `npm run dev` e `npm run web` conversam de verdade.

---

## Phase 5: User Story 2 - Aprovar ou negar uma ação do copiloto (Priority: P1)

**Goal**: um 202 vira um cartão, com no máximo uma decisão enviada. O servidor só responde 202 na feature de aprovação.

**Requisitos**: FR-008 a FR-012.

**Independent Test**: com a API falsa, `specs/017-war-room-web/quickstart.md` §3.

### Tests for User Story 2 ⚠️

- [X] T024 [US2] Em `web/src/testing/fake-api.ts`, os roteiros de `specs/017-war-room-web/contracts/approval.md`: uma ação, duas
  seguidas, ação desconhecida, aprovação inexistente, já decidida, 504 depois de aprovar, e conexão perdida ao aprovar e ao
  negar; guardar as decisões
  recebidas, para os testes contarem
- [X] T025 [P] [US2] Em `web/src/api/client.test.ts` (devem falhar): o 202 vira `pending`; `decide` manda só `decision` para
  `/approvals/:approvalId`, com o id codificado na URL; 200, 202, 400, 404, 409 e sem resposta
- [X] T026 [P] [US2] Em `web/src/chat/state.test.ts` (devem falhar): toda linha de data-model.md `ApprovalItem.status` e da fase com
  202; nenhuma transição volta a `pending`; `decision` e `decidedAt` preenchidos no acionamento e mantidos até o fim; segunda decisão
  ignorada; falha sem confirmação cria um item `error` com a mesma decisão, e recusa não; 202 depois de aprovar cria outro cartão abaixo; conversa nova
  com cartão pendente não decide nada
- [X] T027 [US2] Escrever `web/src/components/ApprovalCard.test.tsx` (deve falhar): cada ação e situação de
  `specs/017-war-room-web/contracts/web-ui.md` "Cartão de aprovação", inclusive ação e argumento desconhecidos, um 409 com decisão
  diferente da enviada, e axe. Em `web/src/chat/error-text.test.ts` (deve falhar), ao negar, nenhum texto diz que algo pode ter sido
  executado. Em `web/src/App.test.tsx` (devem falhar), os 7 cenários da US2: clique duplo, e aprovar seguido de negar, mandam uma decisão
  (SC-002); conexão perdida não reenvia; o foco não vai para "Aprovar"; o campo não envia com cartão pendente; desmontar a página
  não decide nada (FR-009)

### Implementation for User Story 2

- [X] T028 [P] [US2] Em `web/src/api/schemas.ts`, o 202, com `pending`, o `decision` do 409 (data-model.md
  `Failure.decision`) e os dois códigos de aprovação na lista dos previstos para a feature de aprovação; em `web/src/api/client.ts`, `decide` e o resultado `pending`
  (data-model.md `CallResult.kind`)
- [X] T029 [P] [US2] Em `web/src/chat/state.ts`, o cartão e a fase `approval` (data-model.md `ApprovalItem.status`, data-model.md
  `ApprovalItem.decision`, data-model.md `ApprovalItem.decidedAt`, data-model.md `ApprovalItem.failure`, data-model.md
  `Item.decision`); em `web/src/chat/error-text.ts`, os textos ao negar
- [X] T030 [US2] Criar `web/src/components/ApprovalCard.tsx` e ligá-lo em `web/src/components/Conversation.tsx` e `web/src/App.tsx`:
  a chamada só acontece quando o cartão sai de `pending` (research R7)

**Checkpoint**: o cartão cumpre o contrato contra a API falsa.

---

## Phase 6: User Story 3 - Ver o raciocínio (Priority: P2)

**Goal**: o trace de uma resposta ou de um erro, com uma apresentação por tipo de evento.

**Requisitos**: FR-013 a FR-016.

**Independent Test**: a resposta completa da API falsa mostra os 9 tipos e um inventado, na ordem.

### Tests for User Story 3 ⚠️

- [X] T031 [P] [US3] Em `web/src/api/client.test.ts` (devem falhar): `loadRequest` devolve o trace do registro, trata o 404
  `REQUEST_NOT_FOUND` e faz uma chamada. Em `web/src/testing/fake-api.ts`, `GET /requests/:id` para os erros com registro
- [X] T032 [P] [US3] Escrever `web/src/components/DataView.test.tsx` (deve falhar): objeto, lista de objetos, lista de valores, vazio,
  `null`, aninhado, e texto com HTML
- [X] T033 [US3] Escrever `web/src/components/Reasoning.test.tsx` (deve falhar): cada linha de
  `specs/017-war-room-web/contracts/web-ui.md` "Ver raciocínio", com a etapa e os campos opcionais presentes e ausentes; o resultado
  com falha se distingue em texto; tipo inventado na forma genérica (SC-003); recolhido por padrão; numa resposta, nenhuma chamada;
  num erro, uma chamada ao abrir, com os quatro estados; recusado (400, 403, 404, 413 e 422) não
  oferece; axe com tudo aberto

### Implementation for User Story 3

- [X] T034 [P] [US3] Criar `web/src/components/DataView.tsx`: listas e tabelas, com rolagem no próprio quadro, alcançável pelo teclado
- [X] T035 [P] [US3] Criar `loadRequest` em `web/src/api/client.ts` e o schema do registro em `web/src/api/schemas.ts`
- [X] T036 [US3] Criar `web/src/components/TraceEvent.tsx`, com um caso por data-model.md `TraceItem.type` que o `tsc` obriga a
  completar, e `web/src/components/Reasoning.tsx`; ligá-los em `web/src/components/Conversation.tsx` e
  `web/src/components/ErrorNotice.tsx`

**Checkpoint**: toda resposta, e toda falha com registro, pode ser conferida.

---

## Phase 7: User Story 4 - Apontar a tela para a API certa (Priority: P2)

**Goal**: trocar a URL da API e o tema pela engrenagem, com a escolha guardada.

**Requisitos**: FR-017 e FR-018.

**Independent Test**: trocar a URL para a API falsa, recarregar e conferir que a próxima mensagem vai para ela.

### Tests for User Story 4 ⚠️

- [X] T037 [P] [US4] Escrever `web/src/settings/api-url.test.ts` (deve falhar): as regras de data-model.md `Settings.apiUrl` e cada aviso
  de `specs/017-war-room-web/contracts/web-ui.md` "Engrenagem"
- [X] T038 [P] [US4] Escrever `web/src/settings/storage.test.ts` (deve falhar): grava e lê; valor inválido guardado cai no padrão;
  `localStorage` ausente, ou que lança, usa a memória e avisa
- [X] T039 [US4] Escrever `web/src/components/SettingsDialog.test.tsx` (deve falhar): URL em uso, restaurar, erro junto ao campo com
  `aria-describedby`, confirmação com conversa aberta, salvar bloqueado na espera, tema, axe. Em `web/src/App.test.tsx` (devem
  falhar): a mensagem seguinte vai para a URL nova, sem `conversationId`; remontar mantém a URL; o erro "sem resposta" abre a
  engrenagem

### Implementation for User Story 4

- [X] T040 [P] [US4] Criar `web/src/settings/api-url.ts`, pura, e `web/src/settings/storage.ts` (data-model.md `Settings.apiUrl`,
  data-model.md `Settings.theme`)
- [X] T041 [US4] Criar `web/src/components/SettingsDialog.tsx`, com `dialog` nativo, e ligá-lo em `web/src/App.tsx` e
  `web/src/components/ErrorNotice.tsx`; em `web/index.html`, o script que aplica o tema salvo antes da primeira pintura

**Checkpoint**: todas as histórias funcionam.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [X] T042 Conferir no Chrome `specs/017-war-room-web/quickstart.md` §3 e §5, com a API falsa: cartão, recarga sob `/opspilot/` sem
  recurso ausente (FR-019, SC-008), fluxo só com o teclado e foco de volta (SC-005), 320px e zoom de 200% (SC-006), tema sem piscar, e o
  axe rodado dentro do navegador, com contraste, em cada estado da tela (SC-005), nos dois temas. O axe já está em `web/`; o que
  for preciso para injetá-lo fica fora do repositório. É a conferência final da FR-024. Corrigir o que falhar em `web/src/` e dizer o que não foi verificado (Safari e Firefox)
- [ ] T043 Conferir `specs/017-war-room-web/quickstart.md` §4 com o servidor real e, **com o aval do usuário, porque gasta cota**, o §2
  (cerca de 8 chamadas): a tela aceita um trace real, e a primeira pergunta sai sem configurar nada (SC-001). Os 30 segundos do
  SC-001 dependem de um teste com uma pessoa: deixar anotado como não verificado
- [X] T044 [P] Atualizar `CLAUDE.md`: stack e comandos da tela, `OPSPILOT_CORS_ORIGINS`, a regra das origens, `web/` nas camadas (fala só
  HTTP e não importa `src/`, salvo no teste de contrato), onde ficam os testes, e que o servidor ainda não responde 202
- [X] T045 [P] Anotar "Mudado na 017" (403 e cabeçalhos) em `specs/015-request-trace/contracts/http.md` e
  `specs/016-request-stats/contracts/http.md`
- [X] T046 Comparar o `shasum` da T001: os arquivos da lista "Não mudam" continuam iguais. `npm run typecheck` e `npm test` verdes, com
  todos os testes da T001 presentes. Passar a spec para "Implementada" em `specs/017-war-room-web/spec.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup**: T001 → T002 → T003
- **Foundational**: depois da T003. T004 é independente; T005 → T006 → T007 → T008
- **US1**: depois da fase 2
- **US5**: só depende da T001, salvo a T023, que precisa da T006
- **US2, US3 e US4**: depois da US1, porque entram na conversa e nos avisos de erro que ela cria. Entre si, são independentes
- **Polish**: depois das histórias. A T043 precisa da US5

### Arquivos compartilhados

US2, US3 e US4 mexem em `web/src/App.tsx` e `web/src/App.test.tsx`; US2 e US3, também em `web/src/api/client.ts`,
`web/src/api/schemas.ts`, `web/src/components/Conversation.tsx` e `web/src/testing/fake-api.ts`. Feitas ao mesmo tempo, essas tarefas
precisam ser integradas uma a uma.

### Parallel Opportunities

- A US5 inteira, no servidor, em paralelo com as fases 2 e 3, na tela
- Os testes de cada história marcados com [P], e as funções puras depois deles

## Parallel Example: User Story 1

```bash
Task: "T009 Testes do reducer em web/src/chat/state.test.ts"
Task: "T010 Testes dos textos de erro em web/src/chat/error-text.test.ts"
# depois deles:
Task: "T012 Reducer em web/src/chat/state.ts"
Task: "T013 Textos de erro em web/src/chat/error-text.ts"
Task: "T014 Composer e Waiting em web/src/components/"
```

## Implementation Strategy

1. **MVP**: fases 1 a 4 (US1 e US5). O plantonista conversa com a API real. Parar e validar.
2. **US2**: o cartão, contra a API falsa. Ele só aparece com a API real depois da feature de aprovação.
3. **US3** e **US4**: conferir o raciocínio e trocar a API.
4. **Polish**: conferência no navegador, documentação e comparação com a linha de base.

## Notes

- Até a feature de aprovação, o copiloto executa ações sem pedir aprovação, também pela tela.
- Commit só quando o usuário pedir; `git push` só com aprovação manual.
