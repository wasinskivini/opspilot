---

description: "Task list: Resposta formatada na war room"
---

# Tasks: Resposta formatada na war room

**Input**: Design documents from `specs/019-formatted-answer/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md),
[contracts/answer.md](./contracts/answer.md), [quickstart.md](./quickstart.md)

**Tests**: exigidos pela constituição (princípio V). Os testes de cada história vêm antes e devem falhar primeiro.

**Organization**: uma fase por história, na ordem da spec. US1 e US2 são P1 e mexem no mesmo componente: a US1 formata, a US2 fecha
links e imagens. Nada vai para a `main` com a US1 sem a US2.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivo diferente, sem dependência de tarefa incompleta)
- **[Story]**: história da spec (US1 a US3)
- `git push` só com aprovação manual do usuário (CLAUDE.md)

---

## Phase 1: Setup

**Purpose**: linha de base e as dependências da tela

- [X] T001 Registrar a linha de base (servidor 1081, tela 168, nenhum pulado; tipos OK): `npm run typecheck` e `npm test` verdes, com a contagem de testes do servidor e da tela,
  anotada nesta tarefa
- [X] T002 Instalar `react-markdown@^10` e `remark-gfm@^4` nas `dependencies` de `web/package.json` (`npm install -w web
  --ignore-scripts`), atualizando `package-lock.json`; conferir que nenhum pacote novo tem script de instalação, que `npm audit`
  não acusa nada e que `npm ci --ignore-scripts` aceita o lock ([research.md](./research.md) R1)

---

## Phase 2: Foundational (Blocking Prerequisites)

Nenhuma: o componente nasce na US1, e a regra do agente (US3) é independente.

---

## Phase 3: User Story 1 - Ler a resposta formatada (Priority: P1) 🎯 MVP

**Goal**: a resposta do copiloto aparece formatada, sem marcas de Markdown cruas; a mensagem do usuário e o trace não mudam.

**Independent Test**: pela API falsa, a mensagem `formatação` mostra título, listas, tabela, código, citação e link formatados, sem
`**`, `|---|` nem `` ` `` visíveis ([quickstart](./quickstart.md) §2).

### Tests for User Story 1 ⚠️

- [X] T003 [US1] Escrever `web/src/components/Answer.test.tsx` com os casos de formatação de
  [contracts/answer.md](./contracts/answer.md) (tabela "Markdown → elemento", exceto links e imagens, que são da US2): cada
  construção vira o elemento previsto; títulos de `#` a `######` viram `h2.answer-heading`; tabela dentro de
  `div.answer-scroll[role=group][tabindex=0]`, com o nome "Tabela: " e os cabeçalhos, e `th`; `pre[tabindex=0]`; resposta sem Markdown com o mesmo
  texto e as mesmas quebras (invariantes de [data-model.md](./data-model.md), Elemento formatado); Markdown incompleto sem texto
  perdido; HTML em linha e em bloco como texto literal (R2); `assertAccessible` com tabela e bloco de código, nos temas claro e
  escuro (`data-theme`). Rodar e ver falhar

### Implementation for User Story 1

- [X] T004 [US1] Criar `web/src/components/Answer.tsx`: `<Answer text>` com `react-markdown` e `remark-gfm`, sem `rehype-raw` e
  sem `skipHtml`; componentes para `h1`–`h6` (→ `h2.answer-heading`, R5), `table` (envolta na região rolável, R7) e `pre`
  (`tabindex=0`); contêiner `div.answer`. Único arquivo da tela que importa a biblioteca (R9). T003 passa
- [X] T005 [P] [US1] Estilos da resposta em `web/src/styles/app.css`, só com tokens existentes, conforme a seção Estilo de
  [contracts/answer.md](./contracts/answer.md): `.answer` com `gap`, texto corrido em `70ch`, `p` com `white-space: pre-line`
  (R6), `code`/`pre`, tabela com `tabular-nums`, `.answer-scroll` e `pre` com `overflow-x: auto`, `blockquote`, `.answer-heading`
  em `--text-body`/`--weight-strong`, link sublinhado com foco visível
- [X] T006 [US1] Em `web/src/components/Conversation.tsx`, a entrada `assistant` usa `<Answer text={item.text} />` no lugar do
  `<p className="prose">`, com o aviso de parcial acima (data-model.md, Resposta do copiloto: `text` e `partial`); a entrada
  `user` continua `<p className="prose">`; o `Reasoning` não muda (FR-002)
- [X] T007 [US1] Em `web/src/testing/fake-api.ts`, a resposta de referência para mensagens com `formatação`, com todos os
  elementos de FR-001 (tabela "Respostas de referência" de [contracts/answer.md](./contracts/answer.md)); em
  `web/src/App.test.tsx`, um teste pela tela inteira: enviar `formatação` mostra `table`, `ul` e `code` na resposta, nenhum `**`
  nem `|---|` no texto, e a mensagem do usuário continua literal. `web/src/api/contract.test.ts` continua verde

**Checkpoint**: a resposta aparece formatada pela tela inteira, com a API falsa.

---

## Phase 4: User Story 2 - Nada que o modelo escreve vira conteúdo ativo (Priority: P1)

**Goal**: HTML como texto, links só `http`/`https` em outra aba, nenhuma imagem, nenhuma requisição.

**Independent Test**: pela API falsa, a mensagem `conteúdo hostil` não cria `script`, `img`, `iframe`, `style` nem `link`, nenhum
atributo `on*`, e todo `a` tem `href` `http(s)`, `target` e `rel` ([quickstart](./quickstart.md) §2).

### Tests for User Story 2 ⚠️

- [X] T008 [US2] Acrescentar a `web/src/components/Answer.test.tsx` os casos da seção Segurança de
  [contracts/answer.md](./contracts/answer.md): `safeHref` com `http`, `https`, maiúsculas, `javascript:`, `data:`, `vbscript:`,
  `file:`, `mailto:`, relativo e âncora; link permitido com `target="_blank"` e `rel="noopener noreferrer"` e a indicação para
  leitor de tela; link recusado vira `span` com o texto; imagem vira o `alt` como texto, sem `img` nem `link[rel=preload]` no
  documento (R4); as 10 amostras hostis de SC-002 sem nenhum elemento ou atributo proibido (invariantes de data-model.md, Elemento
  formatado). Rodar e ver falhar

### Implementation for User Story 2

- [X] T009 [US2] Em `web/src/components/Answer.tsx`: exportar `safeHref` (pura, R3) e usá-la como `urlTransform`; componente `a`
  (destino → `<a target="_blank" rel="noopener noreferrer">` com o aviso de outra aba; sem destino → `<span>`); componente `img`
  (→ `<span>` com o `alt`). T008 passa
- [X] T010 [US2] Em `web/src/testing/fake-api.ts`, a resposta para mensagens com `conteúdo hostil`, com as amostras de SC-002; em
  `web/src/App.test.tsx`, um teste pela tela inteira: enviar `conteúdo hostil` não cria nenhum elemento proibido no documento e
  mostra o HTML como texto

**Checkpoint**: US1 e US2 juntas: a formatação está pronta para ir ao ar.

---

## Phase 5: User Story 3 - O copiloto escreve num formato previsível (Priority: P2)

**Goal**: as instruções de todas as rotas do `/chat` pedem Markdown simples.

**Independent Test**: o teste do texto de `OPS_RULES` cita a regra de formato e a ordem por urgência continua intacta.

### Tests for User Story 3 ⚠️

- [X] T011 [P] [US3] Em `src/agents/prompts.test.ts`, um teste da regra de formato (data-model.md, Regra de formato): cita Markdown
  simples, lista ou tabela, severidade por extenso e rotulada, tier, título de um nível, sem HTML e sem imagens; e vem depois da
  regra de ordem por urgência, que continua passando. Rodar e ver falhar

### Implementation for User Story 3

- [X] T012 [US3] Em `src/agents/prompts.ts`, a linha da regra de formato em `OPS_RULES`, depois da ordem por urgência, com o texto
  de [research.md](./research.md) R8 e um comentário com a origem (feature 019). T011 passa, e os testes que contam ou comparam o
  contexto enviado (`splitContext`) continuam verdes

**Checkpoint**: as três histórias prontas.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T013 [P] Em `specs/017-war-room-web/spec.md`, a suposição "Texto das respostas" passa a dizer que a resposta do copiloto é
  formatada pela 019, e a mensagem do usuário continua literal (FR-020)
- [X] T014 [P] Em `CLAUDE.md`: na Stack, a tela com `react-markdown` e `remark-gfm`; nas Convenções da Tela, que a resposta do
  copiloto só é interpretada em `web/src/components/Answer.tsx`, sem `dangerouslySetInnerHTML` nem plugin que interprete HTML,
  links só por `safeHref`, imagens como texto e títulos como `h2`; na linha do `fake-api`, as mensagens `formatação` e
  `conteúdo hostil`; nas Regras de operação do agente, a regra de formato junto da ordem por urgência (FR-020)
- [X] T015 Rodar `npm run typecheck`, `npm test`, `npm run build -w web` e `npm run check-pages -w web -- dist /opspilot/`; anotar
  nesta tarefa a contagem de testes e o tamanho comprimido do JS gerado (antes 101 kB, R1)
  - Feito em 2026-12-17: tipos OK; servidor 1082, tela 187, nenhum pulado; `check-pages` pronto (4 arquivos). JS de 101 para
    150 kB comprimidos (500 kB sem compressão, no limite do aviso do Vite), como previsto em R1.
- [ ] T016 Conferir no navegador o [quickstart](./quickstart.md) §2 (temas, 320px, zoom de 200%, teclado, aba Rede) e anotar aqui o
  que foi e o que não foi verificado; §3 só com autorização do usuário (gasta cota)
  - Pendente (2026-12-17): nada foi aberto num navegador. Os testes cobrem, no jsdom, a estrutura, a segurança (nenhum
    elemento, atributo ou destino proibido) e o axe sem contraste. Faltam: temas claro e escuro à vista, 320px, zoom de 200%,
    teclado num navegador real, aba Rede com `conteúdo hostil`, e o §3 com o modelo real.
- [X] T017 Commit local da feature, sem push (o push só com aprovação manual do usuário)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (T001–T002)**: primeiro; T002 antes de qualquer tarefa da tela.
- **US1 (T003–T007)**: depois do Setup.
- **US2 (T008–T010)**: depois da US1 (mesmos arquivos: `Answer.tsx`, `Answer.test.tsx`, `fake-api.ts`, `App.test.tsx`).
- **US3 (T011–T012)**: depois do T001; independente da tela.
- **Polish (T013–T017)**: T013 e T014 a qualquer momento depois do plano; T015–T017 depois de todas as histórias.

### User Story Dependencies

- **US1**: nenhuma.
- **US2**: depende da US1 (o componente existe nela).
- **US3**: nenhuma.

### Parallel Opportunities

- T005 (CSS) em paralelo com T003/T004.
- US3 inteira (T011–T012) em paralelo com US1 e US2: só toca `src/agents/`.
- T013 e T014 em paralelo com tudo.

---

## Parallel Example: User Story 1 + User Story 3

```text
T003 Answer.test.tsx (US1)      | T011 prompts.test.ts (US3)
T004 Answer.tsx      (US1)      | T012 prompts.ts      (US3)
T005 app.css         (US1, [P]) |
```

---

## Implementation Strategy

### MVP First (US1 + US2)

1. Setup (T001–T002).
2. US1 (T003–T007): a resposta formatada.
3. US2 (T008–T010): links e imagens fechados.
4. **Parar e validar**: quickstart §2 com a API falsa.

### Incremental Delivery

1. US1 + US2 → tela formatada e segura (pode ir à `main` com aprovação do push).
2. US3 → o modelo passa a escrever no formato previsto.
3. Polish → registro na 017 e no `CLAUDE.md`, verificação final.

---

## Notes

- A US1 sozinha não vai para a `main`: sem a US2, um link `javascript:` viraria `<a href="">` e uma imagem faria requisição.
- O contraste não é calculado no jsdom; vale o `tokens.test.ts`, já que nenhum token é criado, e a conferência no navegador (T016).
