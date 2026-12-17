---

description: "Task list: Publicação da war room no Pages"
---

# Tasks: Publicação da war room no Pages

**Input**: Design documents from `specs/018-web-pages-deploy/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md),
[contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: exigidos pela constituição (princípio V) para a lógica nova, a conferência do pacote (`check-pages`). Os testes vêm antes
e devem falhar primeiro. O workflow é configuração do GitHub e só roda lá: é conferido contra [workflow.md](./contracts/workflow.md)
e pelo [quickstart](./quickstart.md) §2 e §3, sem dependência nova para ler YAML.

**Organization**: uma fase por história, na ordem da spec. A US1 publica; a US2 acrescenta as verificações antes do envio, no mesmo
job. As duas são P1, e só depois da US2 a publicação deve ir para a `main` de verdade.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivo diferente, sem dependência de tarefa incompleta)
- **[Story]**: história da spec (US1 a US4)
- `git push` e a criação do repositório no GitHub só com aprovação manual do usuário (CLAUDE.md)

---

## Phase 1: Setup

**Purpose**: linha de base e as versões das ações

- [X] T001 Rodar `npm run typecheck` e `npm test` na raiz e anotar o número de testes e de pulados, para comparar na T014
  (servidor 1079, tela 156, nenhum pulado, em 2026-12-17)
- [X] T002 [P] Conferir com `git ls-remote https://github.com/actions/<ação> refs/tags/<tag>` que os quatro SHAs de
  `specs/018-web-pages-deploy/research.md` R1 continuam apontando para as tags. Se houver release mais nova da mesma major, anotar no
  R1 e usar a nova, com o SHA conferido do mesmo jeito

---

## Phase 2: Foundational (Blocking Prerequisites)

Sem tarefas: nenhuma história depende de código comum novo. A tela, a geração sob `/opspilot/` e a lista de origens já existem (017).

---

## Phase 3: User Story 1 - A tela no ar a cada mudança na branch principal (Priority: P1) 🎯 MVP

**Goal**: um push na `main` gera e publica a tela, e a execução mostra o endereço.

**Independent Test**: [quickstart](./quickstart.md) §2, itens 1 a 5: push na `main`, `build` e `deploy` verdes, a tela abre e
recarrega sob `/opspilot/` sem recurso ausente, e o resumo mostra o endereço.

### Implementation for User Story 1

- [X] T003 [US1] Criar `.github/workflows/pages.yml` seguindo `specs/018-web-pages-deploy/contracts/workflow.md`, por enquanto sem os
  passos "tipos", "testes" e "conferir" (entram na T008):
  - `name`, gatilhos `push` em `main` e `workflow_dispatch` (sem `pull_request`); `permissions: {}`; `concurrency` com
    `group: pages` e `cancel-in-progress: false` (research R5 e R6)
  - job `build`: `ubuntu-latest`, `timeout-minutes: 10`, `permissions: { contents: read }`; checkout com
    `persist-credentials: false`; `setup-node` com `node-version: 22` e `cache: npm`; `npm ci --ignore-scripts` (research R3);
    `npm run build -w web`; `upload-pages-artifact` com `path: web/dist`
  - job `deploy`: `needs: build`, `if: github.ref == 'refs/heads/main'`, `timeout-minutes: 5`,
    `permissions: { pages: write, id-token: write }`, `environment` `github-pages` com `url: ${{ steps.deployment.outputs.page_url }}`,
    e um passo `deploy-pages` com `id: deployment`
  - toda ação por SHA, com a versão em comentário (`uses: actions/checkout@<sha> # v7.0.1`), da T002
  - nenhum `secrets.*`, `env` com valores do projeto ou `.env` (FR-014); comentários curtos em português dizendo o porquê das
    permissões e da concorrência
- [X] T004 [US1] Conferir `.github/workflows/pages.yml` linha a linha contra cada tabela de
  `specs/018-web-pages-deploy/contracts/workflow.md` (gatilhos, nível do workflow, os dois jobs). Se `actionlint` estiver instalado,
  rodá-lo; se não, não instalar nada só para isso e dizer que a sintaxe será conferida na primeira execução

**Checkpoint**: o workflow publica, mas ainda sem verificações. Não levar à `main` antes da US2.

---

## Phase 4: User Story 2 - Nada quebrado vai ao ar (Priority: P1)

**Goal**: tipos, testes, geração e a conferência do pacote passam antes do envio; qualquer falha deixa a versão anterior no ar.

**Independent Test**: [quickstart](./quickstart.md) §1 na máquina (a conferência com `/opspilot/` sai 0 e com `/ops-pilot/` sai 1,
citando os dois caminhos) e §3 no GitHub (um teste quebrado não publica).

### Tests for User Story 2 ⚠️

- [X] T005 [P] [US2] Escrever `web/src/publish/check-pages.test.ts` (deve falhar), com `node:test`, um caso por linha das regras de
  `specs/018-web-pages-deploy/contracts/check-pages.md`, sobre listas de arquivos e HTML montados no próprio teste (sem disco):
  - pacote como o gerado hoje (`index.html`, `favicon.svg`, `assets/index-*.js`, `assets/index-*.css`, referências sob
    `/opspilot/`) com caminho `/opspilot/`: nenhum problema
  - o mesmo pacote com caminho `/ops-pilot/`: **um** problema, cuja mensagem contém `/opspilot/` e `/ops-pilot/`
  - sem `index.html`; com referência a um arquivo que não está na lista; com `assets/index-x.js.map`; com `index.html` sem
    nenhuma referência local: cada um, o seu problema
  - `href="https://…"` e `href="#…"` são ignorados
  - regras de data-model.md `Pacote publicado` (index na raiz, referências sob o caminho e existentes, nenhum `.map`)

### Implementation for User Story 2

- [X] T006 [US2] Criar `web/src/publish/check-pages.ts`: função pura que recebe a lista de caminhos relativos do pacote, o conteúdo
  do `index.html` (ou a ausência dele) e o caminho, e devolve a lista de problemas (strings), nas mensagens de
  `specs/018-web-pages-deploy/contracts/check-pages.md`. Sem importar `src/` nem módulos de disco. T005 verde
- [X] T007 [US2] Criar `web/src/publish/run-check-pages.ts` (borda): valida `process.argv` com zod (pasta; caminho começando e
  terminando em `/`), e, inválido, imprime o uso e sai com 2; lista a pasta recursivamente com `node:fs`, lê o `index.html` e chama
  a T006; sem problemas, imprime `pacote pronto para <caminho> (<n> arquivos)` e sai 0; com problemas, um por linha no stderr e sai 1.
  Acrescentar `"check-pages": "tsx src/publish/run-check-pages.ts"` em `web/package.json`. Conferir com a geração real:
  `npm run build -w web && npm run check-pages -w web -- dist /opspilot/` (sai 0) e `-- dist /ops-pilot/` (sai 1)
- [X] T008 [US2] Em `.github/workflows/pages.yml`, acrescentar no job `build`, na ordem de
  `specs/018-web-pages-deploy/contracts/workflow.md`: `npm run typecheck -w web` e `npm test -w web` entre a instalação e a geração,
  e, depois da geração, `npm run check-pages -w web -- dist "/${{ github.event.repository.name }}/"`, antes do envio. Cada passo com
  `name` próprio, para a falha apontar a verificação (US2, cenário 2)

**Checkpoint**: na máquina, `npm run typecheck`, `npm test` e o quickstart §1 verdes. O workflow está completo.

---

## Phase 5: User Story 3 - Usar a tela publicada com a API local (Priority: P2)

**Goal**: seguindo só o README, o plantonista conversa com o copiloto pela tela publicada.

**Independent Test**: [quickstart](./quickstart.md) §5.

### Implementation for User Story 3

- [X] T009 [US3] Criar `README.md` na raiz com as seções 1 a 4 de `specs/018-web-pages-deploy/contracts/readme.md`. Conferir cada
  comando citado contra o `package.json` e o `CLAUDE.md` atuais (nome do script, porta, variáveis). Na seção 4, a origem é
  `https://<dono>.github.io` sem `/opspilot/`, e o exemplo de `OPSPILOT_CORS_ORIGINS` soma `http://localhost:5173`, com a frase de que,
  preenchida, a variável não soma o padrão (017, `contracts/cors.md`). Sem e-mail, nome de quem mantém o repositório nem chave

**Checkpoint**: README com o uso local e o uso da tela publicada.

---

## Phase 6: User Story 4 - Ativar e operar a publicação (Priority: P3)

**Goal**: o mantenedor ativa a publicação uma vez, dispara à mão e sabe onde ver o resultado.

**Independent Test**: [quickstart](./quickstart.md) §2, item 1, e §3, item 3, seguindo só o README.

### Implementation for User Story 4

- [X] T010 [US4] Acrescentar ao `README.md` a seção 5 ("Publicação") de `specs/018-web-pages-deploy/contracts/readme.md`: ativação
  (Settings → Pages → Source: GitHub Actions), nome `opspilot` e a falha em "conferir" com outro nome, quando roda, execução manual,
  o que acontece numa falha, onde ver (Actions e o ambiente `github-pages`), permissões e ausência de segredos
- [X] T011 [P] [US4] Atualizar o `CLAUDE.md` (FR-018): na tabela de comandos, uma linha para
  `npm run check-pages -w web -- <pasta> <caminho>` e, na linha de `npm run build -w web`, que a publicação é pelo workflow; em
  Ambiente, a publicação (`.github/workflows/pages.yml`, a cada push na `main` e à mão, repositório `opspilot`, Pages com fonte
  "GitHub Actions"); em Convenções, a regra: `permissions: {}` no topo, `contents: read` só no `build`, `pages: write` e
  `id-token: write` só no `deploy`, ações por SHA, `npm ci --ignore-scripts`, e nenhum segredo no workflow

**Checkpoint**: todas as histórias cobertas na máquina; falta só a conferência no GitHub.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [X] T012 Trocar as menções à aprovação como "018" por "a feature de aprovação" (FR-019, research R8), sem mudar comportamento:
  `CLAUDE.md` (linha de `fake-api` e a convenção do cartão: "até a 018", "Na 018"); `web/src/api/schemas.ts` (comentários das
  linhas da resposta 202 e de `PLANNED_CODES`); o nome do teste em `web/src/api/contract.test.ts` ("os previstos para a 018…");
  `specs/017-war-room-web/` (`spec.md`, `plan.md`, `tasks.md`, `research.md`, `contracts/approval.md`). Não tocar `FR-018` nem
  `T018`. Conferir com o `grep` do [quickstart](./quickstart.md) §4
- [X] T013 Reler `README.md` e `CLAUDE.md` contra `specs/018-web-pages-deploy/contracts/readme.md` e a T011: nada duplicado entre os
  dois além do necessário, e o README remete ao `CLAUDE.md` para a lista de comandos
- [X] T014 Rodar `npm run typecheck` e `npm test` na raiz: verdes, com os testes da T001 mais os da T005, e os mesmos pulados.
  Rodar o [quickstart](./quickstart.md) §1 e §4
- [X] T015 Pedir ao usuário, com o que será feito por extenso, para criar o repositório `opspilot` no GitHub, ativar o Pages com a
  fonte "GitHub Actions" e fazer o primeiro push na `main`. Só com a aprovação: rodar o [quickstart](./quickstart.md) §2 e §3, e
  deixar o §5 para o usuário (gasta cota do OpenRouter e precisa do navegador dele). Anotar o resultado da primeira instalação em
  Linux em `specs/018-web-pages-deploy/research.md` R3
  (2026-12-17: push aprovado; execução `50028307514` verde; `https://wasinskivini.github.io/opspilot/` e os três recursos
  com 200, `.map`, `.env`, `package.json` e `src/` com 404. Pendentes, com o usuário: o §2 itens 3 (temas, no navegador) e 5 (logs
  de permissões), o §3 (exige levar uma falha à `main`) e o §5)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: sem dependências. A T003 precisa dos SHAs da T002
- **Foundational (Phase 2)**: vazia
- **US1 (Phase 3)**: depois da T002
- **US2 (Phase 4)**: T005 → T006 → T007 independentes da US1; a T008 depende da T003 (mesmo arquivo) e da T007 (o script)
- **US3 (Phase 5)**: independente das demais; a T010 escreve no mesmo `README.md`, então vem depois da T009
- **US4 (Phase 6)**: T010 depois da T009; a T011 pode correr em paralelo com qualquer tarefa que não mexa no `CLAUDE.md`
- **Polish (Phase 7)**: T012 depois da T011 (as duas mexem no `CLAUDE.md`); T013 depois da T010 e da T011; T014 depois de todas as
  de código; T015 por último

### User Story Dependencies

- **US1**: nenhuma
- **US2**: o código da conferência é independente; o passo no workflow depende da US1
- **US3** e **US4**: só documentação; a seção 5 do README pressupõe o arquivo criado na US3

### Parallel Opportunities

- T002 com T001
- T005 (teste) com T003 (workflow) e com T009 (README)
- T011 (`CLAUDE.md`) com T005 a T007 (`web/src/publish/`)

---

## Parallel Example: User Story 2

```bash
# Enquanto a US1 escreve o workflow:
Task: "Escrever web/src/publish/check-pages.test.ts (deve falhar)"
Task: "Criar README.md com as seções 1 a 4"   # US3, outro arquivo
```

---

## Implementation Strategy

### MVP First (US1 + US2)

1. T001 e T002
2. US1 (T003, T004): o workflow publica
3. US2 (T005 a T008): as verificações e a conferência entram antes do envio
4. **Parar e validar**: quickstart §1 na máquina. Só então pedir o push (T015)

A US1 sozinha publicaria sem verificar; por isso o MVP é US1 + US2, as duas P1.

### Incremental Delivery

1. US1 + US2 → workflow completo, validado na máquina
2. US3 → README com o uso da tela publicada
3. US4 → README com a operação e o `CLAUDE.md`
4. Polish → numeração, typecheck e testes, e a conferência no GitHub com aprovação

---

## Notes

- Nenhuma dependência npm nova. A conferência usa `tsx` e `zod`, já presentes
- `web/dist` é ignorado pelo git (`dist` no `.gitignore`); a geração local para conferir não suja o repositório
- Nunca ler o `.env`, nem citar a chave do OpenRouter no README ou no workflow
