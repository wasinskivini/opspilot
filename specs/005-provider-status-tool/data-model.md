# Data Model: Status de provedores externos

Nada é persistido: sem tabela nova, sem mudança no `OpsStore` nem em `src/domain/`. As
estruturas abaixo vivem só durante uma chamada da ferramenta
(`src/agents/provider-status.ts`).

## Provider

| Campo | Tipo | Regras |
|---|---|---|
| nome | `"github" \| "cloudflare"` | `z.enum`; padrão `"github"` na entrada da ferramenta |
| url | texto | fixo por provedor (tabela abaixo); nunca vem da entrada |

| Provider | URL |
|---|---|
| `github` | `https://www.githubstatus.com/api/v2/status.json` |
| `cloudflare` | `https://www.cloudflarestatus.com/api/v2/status.json` |

Mapa `STATUS_URL` constante: ampliar o domínio = acrescentar uma entrada (spec, Assumptions).

## StatusResponse (resposta do provedor, validada)

```text
{ status: { indicator: string (trim, ≥ 1), description: string (trim, ≥ 1) } }
```

- Campos extras (`page`, …) são descartados.
- `indicator` não é enum: valores conhecidos `none | minor | major | critical`; outros
  (ex. `maintenance`) são aceitos como vieram (research R1).
- Falhar na validação → `ProviderFailure { kind: "invalid" }`.

## ProviderFailure

União discriminada (research R7):

| `kind` | Origem | Dados | Repete? |
|---|---|---|---|
| `timeout` | `TimeoutError`/`AbortError` em `fetch()` ou `json()` | — | sim |
| `network` | outro erro em `fetch()` ou na leitura do corpo | — | sim |
| `http` | status fora de 2xx | `code: number` | só se `code >= 500` |
| `invalid` | `SyntaxError` no corpo ou schema não confere | — | não |

## Attempt outcome

```text
{ ok: true, status: StatusResponse["status"] } | { ok: false, failure: ProviderFailure }
```

### Fluxo de uma chamada (máx. 2 tentativas)

```text
tentativa 1 ── ok ─────────────────────────────▶ linha de sucesso
     │
     ├─ falha não repetível (http 4xx, invalid) ─▶ linha de falha (sem "após 2 tentativas")
     │
     └─ falha repetível (timeout, network, http 5xx)
            │
            tentativa 2 ── ok ──────────────────▶ linha de sucesso
                 └─ qualquer falha ─────────────▶ linha de falha da tentativa 2
                                                  (repetível → "após 2 tentativas")
```

## ProviderStatusLine (resultado da ferramenta)

Texto de uma linha, validado por `z.string().min(1).max(300).regex(/^[^\r\n]+$/)` antes de sair.

- Sucesso: `<provider> está <indicator> - <description>`
- Falha: `não consegui consultar o status de <provider> (<motivo>). …` (4xx: `status page de <provider> respondeu HTTP <code>`)
- Normalização: `\s+` → um espaço e `trim`; `indicator` ≤ 32 caracteres; `description`
  ≤ 200 caracteres (cortada com `…`).

Formatos e motivos exatos: [contracts/tools.md](./contracts/tools.md).
