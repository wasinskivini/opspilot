# Contract: Ferramentas do agente (v3)

Amplia [004/contracts/tools.md](../../004-sqlite-ops-store/contracts/tools.md): as 6 ferramentas
de lá ficam iguais (entrada, saída, descrição) e entra a 7ª, `check_provider_status`. As 6 regras
continuam valendo para todas e são verificadas em `src/agents/tools.test.ts`.

## Fábrica

```ts
type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

interface ToolDeps {
  fetch?: FetchLike;          // padrão: globalThis.fetch
  providerTimeoutMs?: number; // padrão: 5000, por tentativa
}

createTools(store: OpsStore, deps?: ToolDeps): StructuredToolInterface[]; // 7 ferramentas
```

As chamadas atuais `createTools(store)` seguem válidas.

## `check_provider_status`

| Entrada | Tipo | Obrigatório | Descrição do campo |
|---|---|---|---|
| `provider` | `"github" \| "cloudflare"` | não (padrão `"github"`) | provedor externo cuja página de status pública será consultada: `github` (repositórios, Actions, deploy) ou `cloudflare` (CDN, DNS, proxy) |

Entrada fora do domínio é recusada pelo schema, sem consulta externa (como nas demais).

**Descrição (rascunho que satisfaz as 6 regras)**:

> Consulta a página de status pública de um provedor externo (GitHub ou Cloudflare) e devolve,
> numa linha, o indicador de gravidade e a descrição do estado atual. Use quando houver suspeita
> de problema fora da casa, quando o plantonista perguntar se o problema é nosso ou do provedor,
> ou quando uma dependência externa (deploy, repositório, CDN, DNS) parecer fora do ar. Não use
> para saber o estado dos nossos serviços (use list_alerts) nem para listar os serviços internos
> (use list_services).

**Consulta**: `GET` na URL do provedor com `Accept: application/json`, sem chave; até 2 tentativas,
cada uma limitada a `providerTimeoutMs` (research R2, R3).

**Saída** (texto puro, uma linha, ≤ 300 caracteres, sem `\r`/`\n`):

| Caso | Linha |
|---|---|
| Sucesso | `github está none - All Systems Operational` |
| Indicador desconhecido | `cloudflare está maintenance - Scheduled Maintenance` |
| Timeout nas 2 tentativas | `não consegui consultar o status de github (tempo esgotado em 5s após 2 tentativas). Responda com base nos alertas internos e avise o plantonista da limitação` |
| Rede nas 2 tentativas | `não consegui consultar o status de github (falha de rede após 2 tentativas). Responda com base nos alertas internos e avise o plantonista da limitação` |
| 5xx na 2ª tentativa | `não consegui consultar o status de github (HTTP 503 após 2 tentativas). Responda com base nos alertas internos e avise o plantonista da limitação` |
| 4xx (sem repetir) | `status page de github respondeu HTTP 404` |
| Formato inesperado (sem repetir) | `não consegui consultar o status de github (resposta em formato inesperado). Responda com base nos alertas internos e avise o plantonista da limitação` |
| Erro imprevisto | `não consegui consultar o status de github (erro inesperado). Responda com base nos alertas internos e avise o plantonista da limitação` |

Formato adotado a partir da referência de implementação do usuário (2026-12-08): `está` no sucesso,
`respondeu HTTP` no 4xx e, nas demais falhas, o motivo entre parênteses seguido da orientação ao
agente para responder com os alertas internos e avisar o plantonista.

- O tempo no motivo vem de `providerTimeoutMs` (5000 → `5s`).
- Na falha, vale o motivo da **última** tentativa; o sufixo `após 2 tentativas` aparece sempre
  que houve 2 tentativas.
- Recuperação na 2ª tentativa devolve a linha de sucesso, sem citar a falha anterior.
- `indicator` e `description` passam por normalização de espaços; `indicator` ≤ 32 e
  `description` ≤ 200 caracteres (corte com `…`).
- A ferramenta nunca rejeita: toda falha vira uma das linhas acima.

**Usar**: suspeita de causa externa; "é o nosso ou do provedor?"; deploy/CDN/DNS fora do ar.
**Não usar**: estado dos serviços internos (→ `list_alerts`), catálogo de serviços (→ `list_services`).
