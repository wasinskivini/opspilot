---

description: "Task list: Status de provedores externos (check_provider_status)"
---

# Tasks: Status de provedores externos

**Input**: Design documents from `specs/005-provider-status-tool/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md),
[data-model.md](./data-model.md), [contracts/tools.md](./contracts/tools.md),
[quickstart.md](./quickstart.md)

**Tests**: pedidos explicitamente (spec US3, FR-014/FR-015; constituição, princípio V). Em cada
história, os testes vêm antes da implementação e devem falhar primeiro.

**Organization**: tarefas agrupadas por user story; cada história é testável sozinha.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivo diferente, sem dependência de tarefa incompleta)
- **[Story]**: história da spec (US1, US2, US3)
- Projeto único: tudo em `src/` na raiz do repositório

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: confirmar a linha de base antes de mexer

- [X] T001 Rodar `npm run typecheck` e `npm test` na raiz e confirmar que estão verdes antes de qualquer mudança (linha de base para os gates de plan.md); nenhum arquivo alterado

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: tipos, schemas e a fake de rede de que as três histórias dependem

**⚠️ CRITICAL**: nenhuma história começa antes desta fase

- [X] T002 Criar `src/agents/provider-status.ts` com as definições estáticas, sem lógica de rede ainda: o mapa constante `STATUS_URL` (`data-model.md` Provider.nome e Provider.url), o schema `ProviderName` como `z.enum` (`data-model.md` Provider.nome), o schema `StatusResponse` (`data-model.md` StatusResponse.status.indicator e StatusResponse.status.description; campos extras descartados), o tipo `FetchLike` (`(url: string, init: RequestInit) => Promise<Response>`, research R4), a união `ProviderFailure` (`data-model.md` ProviderFailure.kind e ProviderFailure.code), o tipo do resultado de tentativa (`data-model.md` Attempt outcome), o schema `ProviderStatusLine` (`data-model.md` ProviderStatusLine) e a constante exportada `DEFAULT_PROVIDER_TIMEOUT_MS = 5000`
- [X] T003 [P] Criar a fake de rede em `src/agents/testing/fake-fetch.ts` (ao lado de `scripted-model.ts`): `fakeFetch(steps)` que devolve, chamada a chamada, um `Response` nativo (status + corpo JSON ou texto), rejeita com um erro dado (`new TypeError("fetch failed")`) ou fica pendente até `init.signal` abortar e então rejeita com `init.signal.reason`; registra cada chamada (`calls: { url, init }[]`) e falha o teste se for chamada mais vezes que os passos configurados
- [X] T004 Mudar a assinatura para `createTools(store: OpsStore, deps: ToolDeps = {})` em `src/agents/tools.ts`, com `ToolDeps = { fetch?: FetchLike; providerTimeoutMs?: number }` exportado e resolvido para `deps.fetch ?? globalThis.fetch` e `deps.providerTimeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS` (contracts/tools.md, "Fábrica"); as 16 chamadas existentes de `createTools(store)` continuam compilando sem alteração (depende de T002)

**Checkpoint**: `npm run typecheck` e `npm test` verdes; nada de comportamento mudou

---

## Phase 3: User Story 1 - "É o nosso ou do provedor?" (Priority: P1) 🎯 MVP

**Goal**: o agente consulta a página de status do GitHub ou da Cloudflare e recebe uma linha
`<provider> está <indicator> - <description>`.

**Independent Test**: com a fake devolvendo um status válido para cada provedor, a ferramenta
responde a linha esperada e consulta a URL certa; sem `provider`, vai ao GitHub; `aws` é
recusado antes de qualquer consulta.

### Tests for User Story 1 ⚠️

> Escrever primeiro e confirmar que falham.

- [X] T005 [P] [US1] Em `src/agents/provider-status.test.ts` (novo, usando `fakeFetch` de T003): `fetchProviderStatus("github", …)` com corpo `{"page":{…},"status":{"indicator":"none","description":"All Systems Operational"}}` devolve exatamente `github está none - All Systems Operational` e chama `https://www.githubstatus.com/api/v2/status.json` uma vez com `accept: application/json` e um `signal`; idem `cloudflare` com `major`/`Partial System Outage` e a URL da Cloudflare (contracts/tools.md, tabela de saída; spec US1 cenários 1–2)
- [X] T006 [P] [US1] Em `src/agents/provider-status.test.ts`: testes das funções puras de formatação — `maintenance` aceito como veio; descrição com `\n`, tabs e espaços duplos vira uma linha só; descrição de 500 caracteres é cortada em 200 com `…`; indicador longo cortado em 32; toda linha passa em `ProviderStatusLine` (`data-model.md` ProviderStatusLine; spec Edge Cases)
- [X] T007 [P] [US1] Em `src/agents/tools.test.ts`: trocar a expectativa de 6 para 7 ferramentas no teste de `createTools` e no `NAMES` das 6 regras (incluir `check_provider_status`), acrescentar `"provider"` a `CLOSED_DOMAIN_FIELDS`, e adicionar um bloco `check_provider_status` que cria as ferramentas com `createTools(store, { fetch: fakeFetch(...) })` e verifica: sem argumentos consulta a URL do GitHub (padrão `github`); `{ provider: "cloudflare" }` consulta a da Cloudflare; `{ provider: "aws" }` é recusado pelo schema e a fake não é chamada (spec US1 cenários 3–4)

### Implementation for User Story 1

- [X] T008 [US1] Em `src/agents/provider-status.ts`: implementar as funções puras `normalizeText`, `formatStatusLine(provider, status)` e `formatFailureLine(provider, failure, attempts, timeoutMs)` no formato de contracts/tools.md (normalização e cortes conforme `data-model.md` ProviderStatusLine, StatusResponse.status.indicator e StatusResponse.status.description; o tempo no motivo vem de `timeoutMs` em segundos; sufixo `após 2 tentativas` quando `attempts === 2`), validando a linha final com `ProviderStatusLine` (depende de T002)
- [X] T009 [US1] Em `src/agents/provider-status.ts`: implementar `attemptStatus(url, fetch, timeoutMs)` com o caminho de sucesso — `fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/json" } })`, `response.json()` sob o mesmo sinal, `StatusResponse.safeParse` — e `fetchProviderStatus(provider, { fetch, timeoutMs })` que resolve a URL por `STATUS_URL` e devolve `formatStatusLine` (research R2; retry e falhas ficam para US2) (depende de T008)
- [X] T010 [US1] Em `src/agents/tools.ts`: registrar a ferramenta `check_provider_status` com schema `z.object({ provider: ProviderName.optional().default("github").describe(...) })` (`data-model.md` Provider.nome; texto do `.describe` conforme a tabela de entrada de contracts/tools.md), a descrição do rascunho de contracts/tools.md (6 regras: "Use quando …", "Não use … (use list_alerts) … (use list_services)"), chamando `fetchProviderStatus` com o `fetch` e o tempo de `deps`; incluí-la no array devolvido por `createTools` e atualizar o comentário de cabeçalho para apontar para `specs/005-provider-status-tool/contracts/tools.md` (depende de T004, T009)

**Checkpoint**: T005–T007 verdes; `npm test` e `npm run typecheck` verdes; o agente já consulta o
status com sucesso

---

## Phase 4: User Story 2 - Falha na consulta vira informação, não pane (Priority: P1)

**Goal**: timeout, rede, 5xx, 4xx e formato inesperado viram uma linha
`não consegui consultar o status de <provider> (<motivo>). …` (4xx: `status page de <provider> respondeu HTTP <code>`); só timeout/rede/5xx repetem, uma vez; nada lança.

**Independent Test**: com a fake simulando cada falha, a ferramenta devolve a linha de erro
esperada, com o número de tentativas certo, e nunca rejeita.

### Tests for User Story 2 ⚠️

- [X] T011 [P] [US2] Em `src/agents/provider-status.test.ts`, com `timeoutMs: 20`: (a) fake pendente nas 2 chamadas → `não consegui consultar o status de github (tempo esgotado em 0.02s após 2 tentativas). …` (segundos = `timeoutMs / 1000`) e `calls.length === 2`; (b) `TypeError("fetch failed")` ×2 → `falha de rede após 2 tentativas`; (c) 503 e depois status válido → linha de sucesso sem menção à falha; (d) 503 ×2 → `HTTP 503 após 2 tentativas`; (e) timeout e depois 502 → `HTTP 502 após 2 tentativas` (motivo da última); (f) 404 → `status page de github respondeu HTTP 404` com `calls.length === 1` (contracts/tools.md; spec US2 cenários 1–4; `data-model.md` ProviderFailure.kind e ProviderFailure.code)
- [X] T012 [P] [US2] Em `src/agents/provider-status.test.ts`: respostas 200 com corpo HTML, JSON sem `status`, `indicator` vazio e `description` só com espaços → `resposta em formato inesperado` com `calls.length === 1`; fake cujo `Response.json` lança um erro arbitrário fora da classificação, ou que lança algo que não é `Error`, → a promessa resolve (nunca rejeita) com uma linha `não consegui consultar o status de github (…)` (spec US2 cenários 5–6, Edge Cases; FR-009)
- [X] T013 [P] [US2] Em `src/agents/tools.test.ts`: `check_provider_status` com fake que falha nas 2 tentativas devolve, via `invoke`, uma string de uma linha começando por `não consegui consultar o status de github`, sem lançar (spec US2 cenário 6)

### Implementation for User Story 2

- [X] T014 [US2] Em `src/agents/provider-status.ts`: completar `attemptStatus` com a classificação de research R2 — `fetch()` rejeitado: `TimeoutError`/`AbortError` → `timeout`, outro → `network`; `!response.ok` → `http` com `code` (`data-model.md` ProviderFailure.code); `response.json()` rejeitado: `TimeoutError` → `timeout`, `SyntaxError` → `invalid`, outro → `network`; schema não confere → `invalid` (`data-model.md` ProviderFailure.kind) (depende de T009)
- [X] T015 [US2] Em `src/agents/provider-status.ts`: em `fetchProviderStatus`, no máximo 2 tentativas com nova tentativa imediata só para `timeout`, `network` ou `http` com `code >= 500` (research R3; `data-model.md` fluxo "Attempt outcome"); falha final → `formatFailureLine` com o motivo da última tentativa; `try/catch` externo que transforma qualquer erro imprevisto em `não consegui consultar o status de <provider> (erro inesperado). …` (research R7) (depende de T014)

**Checkpoint**: T011–T013 verdes; nenhuma falha simulada lança; `npm test` verde

---

## Phase 5: User Story 3 - Testes sem rede (Priority: P2)

**Goal**: garantir que a ferramenta só usa a rede injetada e que a suíte roda sem internet e
rápido.

**Independent Test**: com `globalThis.fetch` trocado por uma função que lança, toda a suíte
continua verde, e os testes de `provider-status.test.ts` terminam em menos de 1s.

### Tests for User Story 3 ⚠️

- [X] T016 [P] [US3] Em `src/agents/provider-status.test.ts`: num `before`/`after`, trocar `globalThis.fetch` por uma função que falha o teste se chamada e restaurá-la depois, provando que só a fake injetada é usada; asserção de que `DEFAULT_PROVIDER_TIMEOUT_MS === 5000`; asserção de que o caso de timeout de T011 leva menos de 500 ms (FR-013, FR-015; SC-005)
- [X] T017 [P] [US3] Em `src/agents/tools.test.ts`: com `globalThis.fetch` trocado por uma função que falha o teste, `createTools(store, { fetch: fake })` + `invoke` de `check_provider_status` usa só a fake (`fake.calls.length === 1`) (FR-013)

### Implementation for User Story 3

- [X] T018 [US3] Em `src/agents/tools.ts` e `src/agents/provider-status.ts`: garantir que `globalThis.fetch` só é lido como padrão dentro de `createTools` (nunca capturado no carregamento do módulo nem chamado direto por `fetchProviderStatus`), para que T016–T017 passem; ajustar se T016/T017 falharem (depende de T010, T015)

**Checkpoint**: T016–T017 verdes; `npm test` verde com a rede desligada

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T019 [P] Atualizar `CLAUDE.md`: na seção Ambiente, uma linha dizendo que servidor, arena e bench, ao usar `check_provider_status`, consultam `githubstatus.com` e `cloudflarestatus.com` (públicas, sem chave; 5s por tentativa, até 2 tentativas) e que `npm test` não acessa a rede
- [X] T020 Rodar `npm run typecheck` e `npm test` e corrigir o que falhar (gates da constituição; SC-006)
- [X] T021 Executar os passos 1–4 de [quickstart.md](./quickstart.md) (passo 3 e 4 exigem `.env` com `OPENROUTER_API_KEY` e internet; registrar o resultado ou que não foi possível rodar), incluindo a pergunta "O deploy travou. O problema é nosso ou do GitHub?" no `POST /chat`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: sem dependências
- **Foundational (Phase 2)**: depende de T001; bloqueia todas as histórias
- **US1 (Phase 3)**: depende da Phase 2
- **US2 (Phase 4)**: depende de T009 (caminho de sucesso de `attemptStatus`/`fetchProviderStatus`) e, para T013, de T010
- **US3 (Phase 5)**: depende de T010 e T015
- **Polish (Phase 6)**: depende das histórias desejadas

### User Story Dependencies

- **US1 (P1)**: independente depois da Phase 2 — é o MVP
- **US2 (P1)**: estende os mesmos arquivos de US1 (`provider-status.ts`); testável sozinha pelas falhas simuladas, mas implementada depois de US1
- **US3 (P2)**: garantias sobre a injeção; reaproveita a fake (T003) e roda sobre US1+US2

### Within Each User Story

- Testes primeiro, falhando
- Funções puras (formatação) antes da tentativa de rede; tentativa antes da ferramenta
- `provider-status.ts` é editado em sequência (T002 → T008 → T009 → T014 → T015 → T018): essas tarefas não são paralelas entre si

### Parallel Opportunities

- T003 em paralelo com T002 (arquivos diferentes)
- Em cada história, as tarefas de teste [P] tocam `provider-status.test.ts` e `tools.test.ts`; as duas frentes podem andar juntas, mas tarefas no mesmo arquivo seguem em ordem
- T019 em paralelo com T020

---

## Parallel Example: User Story 1

```bash
# Testes de US1 em paralelo (arquivos diferentes):
Task: "T005 sucesso github/cloudflare em src/agents/provider-status.test.ts"
Task: "T007 7 ferramentas + 6 regras + padrão github em src/agents/tools.test.ts"
```

## Parallel Example: User Story 2

```bash
Task: "T011 timeout/rede/5xx/4xx em src/agents/provider-status.test.ts"
Task: "T013 falha via invoke em src/agents/tools.test.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1 (T001) e Phase 2 (T002–T004)
2. Phase 3 (T005–T010)
3. **PARAR e VALIDAR**: `npm test`; ferramenta responde com sucesso para GitHub e Cloudflare
4. Sem US2, uma falha de rede ainda pode lançar: não usar o MVP fora de testes antes da Phase 4

### Incremental Delivery

1. Setup + Foundational → base pronta
2. US1 → consulta com sucesso (MVP)
3. US2 → resiliência e erro como observação (pronto para o servidor/arena)
4. US3 → garantias de teste sem rede
5. Polish → documentação e quickstart

---

## Notes

- [P] = arquivo diferente, sem dependência pendente
- Commit só quando o usuário pedir; `git push` só com aprovação manual
- `npm run typecheck` e `npm test` verdes a cada checkpoint
