# Contract: Ferramentas do agente

Criadas por `createTools(store)` em `src/agents/tools.ts`. As entradas são validadas por schemas
zod: argumento inválido vira observação de erro, nunca uma quebra. As saídas são JSON e também
passam por schema.

## `list_alerts`

Lista alertas, opcionalmente filtrados por status.

| Entrada | Tipo | Obrigatório |
|---|---|---|
| `status` | `"firing" \| "resolved" \| "all"` | não (padrão: `"all"`, todos) |

**Saída**: `{ "alerts": Alert[] }`, ordenado por `id`.

## `list_services`

Lista os nomes exatos dos serviços (adicionada em 2026-12-01: sem ela, o agente chutava nomes como
`checkout` ou `payment-api` e gastava iterações; ver bench c2).

| Entrada | Tipo | Obrigatório |
|---|---|---|
| — | — | — |

**Saída**: `{ "services": string[] }`, ordenado por nome.

## `open_incident`

Abre um incidente para um serviço existente.

| Entrada | Tipo | Obrigatório |
|---|---|---|
| `title` | string, 1–200 chars | sim |
| `service` | string (nome de serviço) | sim |
| `severity` | `"critical" \| "high" \| "medium" \| "low"` (sev1 = critical, sev2 = high, sev3 = medium, sev4 = low) | sim |

**Saída**: `{ "incident": Incident }`, com `status: "open"`.

## `resolve_incident`

Resolve um incidente aberto.

| Entrada | Tipo | Obrigatório |
|---|---|---|
| `id` | string `INC-NNN` | sim |

**Saída**: `{ "incident": Incident }`, com `status: "resolved"` e `resolvedAt` preenchido.

## Erros (todas as ferramentas)

Erro de domínio, devolvido como resultado da ferramenta (sem lançar):

```json
{ "error": { "code": "SERVICE_NOT_FOUND",
             "message": "Serviço 'xyz' não existe. Serviços existentes: auth, checkout-api, notifications, payments, search" } }
```

Códigos: `SERVICE_NOT_FOUND`, `INCIDENT_NOT_FOUND`, `INCIDENT_ALREADY_RESOLVED`. Ver
[data-model.md](../data-model.md#erros-de-domínio-srcdomainerrorsts).

Erro de validação de argumento: tratado pelo `ToolNode`, que devolve a mensagem de erro do schema
como observação.
