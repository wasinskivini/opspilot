# Implementation Plan: Status de provedores externos

**Branch**: `005-provider-status-tool` | **Date**: 2026-12-08 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/005-provider-status-tool/spec.md`

## Summary

Nova ferramenta do agente, `check_provider_status`, que consulta a página de status pública do
GitHub ou da Cloudflare (formato statuspage.io, sem chave) e devolve uma linha
`<provider> está <indicator> - <description>`. Cada tentativa é limitada a 5s por
`AbortSignal.timeout`; timeout, falha de rede e 5xx ganham uma única nova tentativa imediata; a
resposta é validada com zod; toda falha final vira uma linha `não consegui consultar o status de <provider> (<motivo>). …` (4xx: `status page de <provider> respondeu HTTP <code>`),
nunca exceção. O `fetch` e o tempo limite são injetados em `createTools(store, deps?)`, e os
testes usam uma fake que devolve `Response` nativo, sem rede.

## Technical Context

**Language/Version**: TypeScript ESM (`strict: true`) sobre Node.js 22 LTS (v22.23.4 local)

**Primary Dependencies**: `@langchain/core` (`tool()`), `zod` 4; `fetch` e `AbortSignal.timeout`
nativos do Node. Nenhuma dependência nova.

**Storage**: N/A (nada persistido; store e domínio intocados)

**Testing**: `node:test` via `tsx`, `src/agents/provider-status.test.ts` e
`src/agents/tools.test.ts`, com `fetch` falso e `providerTimeoutMs` curto

**Target Platform**: servidor HTTP local (`npm run dev`) e CLIs (`arena`, `bench`) em Node 22

**Project Type**: serviço web + CLI de um agente LangGraph (projeto único em `src/`)

**Performance Goals**: status em < 5s com o provedor respondendo (as páginas responderam em
0,08–0,16s); pior caso ≤ 11s (2 × 5s)

**Constraints**: resultado em uma linha de até 300 caracteres; no máximo 2 consultas por
chamada; nenhuma exceção para fora da ferramenta; `npm test` sem rede e < 1s para os testes
novos

**Scale/Scope**: 2 provedores, 1 ferramenta; 1 módulo novo + 1 teste novo; ajustes em
`tools.ts`, `tools.test.ts` e `CLAUDE.md`

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Princípio | Status | Como o plano atende |
|---|---|---|
| I. Agent-First | ✅ | A capacidade nova é uma ferramenta do grafo, disponível em todas as estratégias. |
| II. Camadas Explícitas | ✅ | Ferramenta em `src/agents/tools.ts`; lógica em `src/agents/provider-status.ts`, que não importa HTTP/CLI nem store. Controller, store e domínio não mudam. |
| III. Validação na Fronteira | ✅ | Entrada: `provider` é `z.enum` com padrão. Resposta externa: schema zod `{ status: { indicator, description } }`. Saída: linha validada por zod (≤ 300, sem quebra). |
| IV. Erros como Classes | ✅ (com nota) | Falhas tipadas como união discriminada `ProviderFailure` (`timeout \| network \| http \| invalid`) e traduzidas em texto só na saída da ferramenta, que é a borda para o agente. Não são erros de domínio, então não viram `DomainError` (research R7). |
| V. Test-First | ✅ | Testes sem LLM e sem rede: `fetch` falso, timeout curto injetado; cobrem sucesso, timeout, inválida, 5xx → sucesso e 4xx. |
| VI. Funções Puras | ✅ | `fetch` e tempo limite injetados; normalização e formatação são funções puras exportadas. O único efeito (rede) fica em `fetchProviderStatus`. |
| VII. Sem Secrets | ✅ | Páginas públicas, sem chave; nenhuma variável de ambiente nova. |
| Stack | ✅ | Só zod, `node:test`, `fetch` nativo; nenhuma dependência nova. |

**Re-check pós-design (Phase 1)**: sem mudanças; nenhuma violação a justificar.

## Project Structure

### Documentation (this feature)

```text
specs/005-provider-status-tool/
├── plan.md              # este arquivo
├── research.md          # Phase 0 (R1–R8)
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/
│   └── tools.md         # Phase 1: ferramentas v3 (7ª ferramenta)
├── checklists/
│   └── requirements.md  # /speckit-specify
└── tasks.md             # /speckit-tasks (ainda não criado)
```

### Source Code (repository root)

```text
src/agents/
├── provider-status.ts       # NOVO: STATUS_URL, ProviderName (z.enum), statusSchema (zod),
│                            #   FetchLike, attempt + retry, classificação de falhas,
│                            #   formatStatusLine/formatFailureLine (puras), fetchProviderStatus
├── provider-status.test.ts  # NOVO: fake fetch; sucesso ×2 provedores, timeout, inválida,
│                            #   HTML, 5xx→ok, 5xx×2, 4xx, rede, normalização/corte, nunca rejeita
├── tools.ts                 # + ToolDeps em createTools(store, deps = {}); + check_provider_status;
│                            #   comentário de cabeçalho aponta para o contrato v3
└── tools.test.ts            # 6 → 7 ferramentas; NAMES inclui check_provider_status;
                             #   "provider" em CLOSED_DOMAIN_FIELDS; invocação com fake fetch

CLAUDE.md                    # menção: servidor/arena consultam githubstatus/cloudflarestatus
```

Sem mudança em `src/index.ts`, `src/arena.ts`, `src/bench.ts`, `src/http/`, `src/store/`,
`src/domain/` nem `src/agents/prompts.ts` (research R8).

**Structure Decision**: projeto único em `src/`, seguindo as camadas atuais. A ferramenta é
declarada no catálogo `src/agents/tools.ts`, como pedido; a lógica de rede vai para
`src/agents/provider-status.ts` para isolar o único efeito de rede e testá-lo por partes
(research R5).

## Implementation Notes

- **Assinatura**: `createTools(store: OpsStore, deps: ToolDeps = {})`; `deps.fetch ??
  globalThis.fetch`, `deps.providerTimeoutMs ?? 5000`. As 16 chamadas existentes não mudam.
- **Tentativa**: `fetch(url, { signal: AbortSignal.timeout(ms), headers: { accept:
  "application/json" } })`, depois `response.ok`/`status`, depois `await response.json()`
  (ainda sob o mesmo sinal), depois `StatusResponse.safeParse`. Classificação na tabela de
  research R2.
- **Retry**: repetir só se `failure.kind` for `timeout` ou `network`, ou `http` com
  `code >= 500`; no máximo 2 tentativas; sem espera.
- **Sempre string**: `fetchProviderStatus` envolve tudo num `try/catch` final que devolve
  `não consegui consultar o status de <provider> (erro inesperado). …`; a ferramenta só chama `fetchProviderStatus`.
- **Fake de timeout nos testes**: `fetch` que só rejeita com `init.signal.reason` no evento
  `abort`, com `providerTimeoutMs: 20`; contar chamadas para provar 2 tentativas.
- **Formato**: exatamente o de [contracts/tools.md](./contracts/tools.md); o tempo no motivo é
  `providerTimeoutMs` em segundos.

## Complexity Tracking

Nenhuma violação da constituição; seção não se aplica.
