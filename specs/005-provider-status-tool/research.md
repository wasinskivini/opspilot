# Research: Status de provedores externos

Feature: [spec.md](./spec.md) · Plano: [plan.md](./plan.md)

Nenhum item do Technical Context ficou como NEEDS CLARIFICATION. As decisões abaixo foram
verificadas no ambiente do projeto (Node v22.23.4) em 2026-12-08.

## R1. Formato das páginas de status

- **Decision**: validar só `{ status: { indicator, description } }`, ambos texto não vazio
  (depois de `trim`), ignorando os demais campos (`page`, etc.). `indicator` não é enum.
- **Rationale**: as duas páginas responderam no formato statuspage.io:
  - GitHub: `{"page":{…},"status":{"indicator":"none","description":"All Systems Operational"}}`
  - Cloudflare: `{"page":{…},"status":{"indicator":"minor","description":"Partially Degraded Service"}}`
  O enum documentado é `none | minor | major | critical`, mas a spec exige aceitar valores novos
  (edge case `maintenance`); fechar o enum transformaria uma mudança do provedor em "formato
  inesperado".
- **Alternatives considered**: `z.enum` no indicador (rejeitado pelo motivo acima); validar
  também `page.name` (desnecessário: o provedor já é conhecido pela chamada).

## R2. Como classificar as falhas no Node 22

Sonda local (servidor que não responde, corpo pela metade, HTML, porta recusada):

| Situação | Onde falha | Erro observado | Classificação | Nova tentativa? |
|---|---|---|---|---|
| Servidor não responde | `fetch()` | `DOMException` `name: "TimeoutError"` | `timeout` | sim |
| Corpo trava no meio | `response.json()` | `TimeoutError` | `timeout` | sim |
| Conexão recusada / DNS | `fetch()` | `TypeError: fetch failed` | `network` | sim |
| Resposta 5xx | `response.status` | — | `http` (com o código) | sim |
| Resposta 4xx (e demais não-2xx) | `response.status` | — | `http` (com o código) | não |
| Corpo não é JSON (página HTML) | `response.json()` | `SyntaxError` | `invalid` | não |
| JSON fora do schema | `safeParse` | — | `invalid` | não |

- **Decision**: classificar pelo `name` do erro e pela fase. Em `fetch()`: `TimeoutError` (ou
  `AbortError`) → `timeout`; qualquer outro erro → `network`. Em `response.json()`:
  `TimeoutError` → `timeout`; `SyntaxError` → `invalid`; outro → `network`. O sinal de timeout
  cobre a tentativa inteira (cabeçalhos + corpo), então um corpo lento também esgota em 5s.
- **Rationale**: confirma FR-010/FR-011 com o comportamento real do runtime, sem depender da
  mensagem textual do erro.
- **Alternatives considered**: `AbortController` + `setTimeout` manual (mais código, mesmo
  efeito; o pedido fixa `AbortSignal.timeout`).

## R3. Nova tentativa

- **Decision**: no máximo 2 tentativas, a segunda imediata, cada uma com seu próprio
  `AbortSignal.timeout(timeoutMs)`. Só `timeout`, `network` e `http` 5xx repetem. A falha
  reportada é a da última tentativa.
- **Rationale**: FR-011/FR-012; sem espera entre tentativas, o pior caso fica em
  ~2 × 5s (SC-002 ≤ 11s).
- **Alternatives considered**: backoff exponencial (alonga o pior caso sem ganho para uma
  única repetição); repetir 4xx (não muda o resultado).

## R4. Injeção da consulta de rede e do tempo limite

- **Decision**: `createTools(store, deps = {})`, com
  `deps: { fetch?: FetchLike; providerTimeoutMs?: number }`. Padrões: `globalThis.fetch` e
  `5000`. `FetchLike = (url: string, init: RequestInit) => Promise<Response>`.
- **Rationale**: as 16 chamadas atuais de `createTools(store)` (servidor, arena, bench e testes)
  continuam compilando sem mudança. O tipo é compatível com o `fetch` global, e a fake devolve
  `new Response(...)` nativo, então o caminho de leitura (`status`, `json()`) é o real. O tempo
  limite injetável deixa o teste de timeout em dezenas de ms (FR-015, SC-005).
- **Alternatives considered**: `mock.timers` do `node:test` (não controla `AbortSignal.timeout`,
  que usa timers internos); tipo estreito `{ status, json }` (fake mais simples, mas diverge do
  `Response` real); tornar `fetch` obrigatório (obrigaria mexer em todas as chamadas).

## R5. Onde fica a lógica

- **Decision**: a ferramenta é declarada em `src/agents/tools.ts` (como pedido); a consulta,
  a classificação de falhas e a formatação ficam em `src/agents/provider-status.ts`, com funções
  puras de formatação exportadas e uma função `fetchProviderStatus` que nunca rejeita.
- **Rationale**: mantém `tools.ts` como catálogo de ferramentas e isola o único efeito de rede
  do projeto num módulo pequeno, testável por partes.
- **Alternatives considered**: tudo em `tools.ts` (arquivo passa a misturar store e rede);
  pasta `src/services/` nova (não existe hoje; criar uma camada para um módulo é exagero).

## R6. Formato do resultado

- **Decision**:
  - sucesso: `<provider> está <indicator> - <description>`, ex.
    `github está none - All Systems Operational`;
  - falha: `não consegui consultar o status de <provider> (<motivo>). …` (4xx: `status page de <provider> respondeu HTTP <code>`), com motivos
    `tempo esgotado (5s) após 2 tentativas`, `falha de rede após 2 tentativas`,
    `HTTP 503 após 2 tentativas`, `HTTP 404`, `resposta em formato inesperado`.
  - Normalização: espaços (inclusive quebras de linha) colapsados em um; `indicator` cortado em
    32 caracteres e `description` em 200 (com `…`); a linha final validada por
    `z.string().min(1).max(300).regex(/^[^\r\n]+$/)`.
- **Rationale**: FR-005/006/008; " está " só aparece no sucesso, então o agente
  e os testes distinguem os dois casos. O prefixo fixo e o corte limitam o texto externo que
  entra no contexto.
- **Alternatives considered**: JSON `{ provider, indicator, description }` (mais tokens e foge
  do "uma linha" pedido); o objeto `{ error: { code, message } }` das ferramentas da base
  (falha externa não é erro de domínio; spec, Assumptions).

## R7. Erros tipados sem exceção para fora

- **Decision**: a tentativa devolve uma união discriminada
  `{ ok: true; status } | { ok: false; failure: ProviderFailure }`, com
  `ProviderFailure = { kind: "timeout" | "network" | "invalid" } | { kind: "http"; code }`.
  O texto só é montado na saída da ferramenta. Um `try/catch` final em `fetchProviderStatus`
  transforma qualquer erro imprevisto em `não consegui consultar o status de <provider> (erro inesperado). …`.
- **Rationale**: princípio IV pede erro tipado e tradução na borda; aqui a borda é o resultado da
  ferramenta (observação do agente). FR-009 proíbe exceção para fora.
- **Alternatives considered**: classes de erro lançadas e capturadas no mesmo módulo (mesmo
  efeito, mais cerimônia; nada fora do módulo as veria).

## R8. Bench, arena e servidor

- **Decision**: nenhuma mudança de composição. Servidor e arena passam a ter a 7ª ferramenta com
  o `fetch` real; o bench também, mas os cenários c1–c3 não falam de provedores.
- **Rationale**: o bench já usa LLM real (rede); injetar uma fake só no bench esconderia a
  ferramenta do modelo e mudaria o conjunto comparado entre execuções. A garantia "testes sem
  rede" vale para `npm test`: os modelos roteirizados nunca chamam `check_provider_status`, e os
  testes da ferramenta sempre injetam a fake.
- **Alternatives considered**: bench com fake que responde "none" (diverge do servidor real sem
  necessidade).
