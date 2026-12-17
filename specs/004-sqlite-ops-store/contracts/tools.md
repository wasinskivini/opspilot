# Contract: Ferramentas do agente (v2)

Substitui [001/contracts/tools.md](../../001-reasoning-core/contracts/tools.md). Criadas por
`createTools(store: OpsStore)` em `src/agents/tools.ts`: **6 ferramentas**. Entradas validadas
pelo schema zod da ferramenta; saídas validadas antes de virar JSON.

## As 6 regras (checklist por ferramenta)

1. `name` estável em snake_case.
2. `description` diz o que a ferramenta faz.
3. Diz **quando usar** ("Use quando …").
4. Diz **quando não usar** e aponta a ferramenta certa ("Não use para … (use …)").
5. Todo campo de entrada tem `.describe(...)`.
6. Domínio fechado é `z.enum([...])`.

Verificadas por teste em `src/agents/tools.test.ts` (research R11).

## `list_alerts`

| Entrada | Tipo | Obrigatório | Descrição do campo |
|---|---|---|---|
| `status` | `"firing" \| "resolved" \| "all"` | não (padrão `"all"`) | filtro pelo status do alerta |

**Saída**: `{ "alerts": Alert[] }`, por `id`.
**Usar**: o que está disparando, estado dos serviços, "como está o plantão".
**Não usar**: para incidentes já abertos (→ `list_incidents`).

## `list_services`

| Entrada | — |
|---|---|

**Saída**: `{ "services": [{ "name": string, "tier": "critical" | "high" | "standard" }] }`, por
nome. **Mudança**: antes era `string[]`.
**Usar**: confirmar o nome exato de um serviço antes de abrir incidente ou consultar runbook;
saber a criticidade (tier).
**Não usar**: para ver alertas (→ `list_alerts`) ou incidentes (→ `list_incidents`).

## `open_incident`

| Entrada | Tipo | Obrigatório | Descrição do campo |
|---|---|---|---|
| `title` | string 1–200 | sim | título curto do incidente |
| `service` | string 1–64 | sim | nome exato do serviço (ver `list_services`) |
| `severity` | `"critical" \| "high" \| "medium" \| "low"` | sim | sev1 = critical, sev2 = high, sev3 = medium, sev4 = low |

**Saída**: `{ "incident": Incident }`, `status: "open"`, `summary: null`.
**Usar**: registrar a resposta a um problema em produção quando o pedido for abrir incidente.
**Não usar**: para consultar incidentes existentes (→ `list_incidents`); não abra um segundo
incidente para o mesmo problema sem o pedido explícito.

## `resolve_incident`

| Entrada | Tipo | Obrigatório | Descrição do campo |
|---|---|---|---|
| `id` | string `INC-NNN` | sim | id de um incidente aberto, ex.: INC-001 |
| `summary` | string 1–2000 | não | **novo**. resumo da resolução: causa e o que foi feito |

**Saída**: `{ "incident": Incident }`, `status: "resolved"`, `resolvedAt` preenchido, `summary`
informado ou `null`.
**Usar**: quando o problema foi mitigado e o pedido é encerrar o incidente.
**Não usar**: para alertas (alertas não são resolvidos pelo agente); sem um id vindo de
`list_incidents` ou de `open_incident`.

## `list_incidents` (nova)

| Entrada | Tipo | Obrigatório | Descrição do campo |
|---|---|---|---|
| `status` | `"open" \| "resolved" \| "all"` | não (padrão `"open"`) | filtro pelo status do incidente |

**Saída**: `{ "incidents": Incident[] }`, pelo número do id. Sem incidentes: `{ "incidents": [] }`.
**Usar**: o que está aberto, o que foi resolvido, achar o id de um incidente antes de resolver.
**Não usar**: para alertas de monitoramento (→ `list_alerts`); para abrir incidente
(→ `open_incident`).

## `consultar_runbook` (nova)

| Entrada | Tipo | Obrigatório | Descrição do campo |
|---|---|---|---|
| `service` | string 1–64 | sim | nome exato do serviço, ex.: payments (ver `list_services`) |

**Saída**: `{ "runbook": { "service": string, "content": string } }`.
**Usar**: o plantonista pergunta como tratar o problema de um serviço, ou antes de agir num
incidente de um serviço com runbook.
**Não usar**: para descobrir o que está quebrado (→ `list_alerts`); para nomes aproximados
(confirme com `list_services`).

## Erros (todas as ferramentas)

Erro de domínio volta como resultado da ferramenta, sem lançar:

```json
{ "error": { "code": "RUNBOOK_NOT_FOUND",
             "message": "Serviço 'search' não tem runbook. Serviços com runbook: auth, checkout-api, payments" } }
```

Códigos: `SERVICE_NOT_FOUND`, `INCIDENT_NOT_FOUND`, `INCIDENT_ALREADY_RESOLVED`,
`RUNBOOK_NOT_FOUND` (novo). Argumento inválido: tratado pelo `ToolNode`, que devolve a mensagem
do schema como observação.
