# Data Model: Modo equipe

Nada aqui é gravado em tabela nova. O quadro existe só durante a execução da equipe (FR-004); o que sobra dele está no trace,
guardado pelo registro dos pedidos (015) como os eventos das outras rotas.

## TeamRole e HandoffTarget

`HandoffTarget = z.enum(["analista", "planejador", "executor", "fim"])`, em `src/agents/trace.ts` (research R7).
`TeamRole` é `HandoffTarget` sem `fim`.

## SupervisorDecision (saída estruturada do supervisor)

| Campo | Tipo | Regra |
|---|---|---|
| `next` | `HandoffTarget` | fora do enum: falha do supervisor (R6) |
| `brief` | `string` | aparado; vazio é falha do supervisor; acima de `BRIEF_MAX` (500) é cortado com `…` |

## PlannedAction (saída estruturada do planejador)

| Campo | Tipo | Regra |
|---|---|---|
| `action` | `"open_incident" \| "resolve_incident"` | só as ações do executor |
| `target` | `string` | `open_incident`: nome exato do serviço (`ServiceName`); `resolve_incident`: `IncidentId` (`INC-NNN`) |
| `reason` | `string` | uma frase, a partir dos fatos |

A saída do planejador é `{ actions: PlannedAction[], rationale: string }`. Lista vazia é um plano válido ("nada a fazer").
Uma ação com `target` fora do formato invalida a saída inteira: falha do papel (R6).

## Board (o quadro, estado do grafo da equipe)

| Campo | Tipo | Quem escreve | Reducer |
|---|---|---|---|
| `input` | `string` | a equipe, no início (o pedido composto, inteiro) | substitui |
| `facts` | `string[]` | analista | concatena |
| `plan` | `{ actions: PlannedAction[], rationale: string } \| null` | planejador | substitui (um plano novo troca o anterior) |
| `results` | `ActionRecord[]` | executor | concatena |
| `handoffs` | `Handoff[]` | supervisor | concatena; o papel lê a instrução da última |
| `answer` | `string \| undefined` | fechamento | substitui |
| `failure` | `string \| undefined` | supervisor ou papel que falhou | substitui |
| `trace` | `TraceEvent[]` | todos | concatena |

Regra (FR-003): cada nó devolve só o seu campo, mais `trace` e, no supervisor, `handoffs`. Nenhum campo tem o nome
de um nó (o LangGraph recusa, 013 R2): os nós se chamam `supervisor`, `analista`, `planejador`, `executor` e `fechamento`.

`renderBoard(board): string` (pura) escreve o quadro em seções fixas ("Fatos", "Plano", "Resultados das ações",
"Passagens"), com "(nenhum)" nas vazias. Cada resultado de ferramenta é cortado em 4000 caracteres, como no plan-and-execute.

## ActionRecord

| Campo | Tipo | Regra |
|---|---|---|
| `action` | `"open_incident" \| "resolve_incident" \| null` | o que o executor pediu; `null` só na recusa do executor chamado sem plano com ações |
| `target` | `string \| null` | serviço ou id pedido; `null` junto com `action` |
| `outcome` | `"done" \| "failed" \| "refused"` | `refused`: fora do plano ou sem plano (não chegou ao store); `failed`: erro de domínio |
| `detail` | `string` | o resultado da ferramenta em texto (o incidente, o erro ou o motivo da recusa) |

## Ledger (conferência do plano, por passagem do executor)

`checkAction(plan, attempted, call)` (pura, `src/team/plan-guard.ts`):

- `call` = `{ action, target }`, em que `target` é `args.service` (abrir) ou `args.id` (resolver), comparado exatamente;
- `attempted` é o conjunto dos pares `(action, target)` já tentados no pedido, montado de `results` no começo de cada passagem
  e atualizado a cada chamada permitida;
- devolve `{ allowed: true }` se o plano atual tem uma ação com o mesmo par e o par não está em `attempted`; senão
  `{ allowed: false, reason }`, com `reason` entre `no-plan`, `not-in-plan` e `already-attempted`;
- a identidade é o par, não a posição no plano: uma ação nunca roda duas vezes no mesmo pedido, nem quando um plano novo a
  repete.

Argumentos que não passam no schema da ferramenta (`OpenIncidentInput`, `ResolveIncidentInput`) falham antes da conferência e
não consomem a ação.

## Handoff (passagem)

| Campo | Tipo | Regra |
|---|---|---|
| `turn` | `int` 1..8 | conta as decisões do supervisor no pedido |
| `to` | `HandoffTarget` | `fim` também na falha do supervisor |
| `brief` | `string` | a instrução; `""` só com `failure` |
| `failure` | `string?` | tipo da falha (`failureType`), só quando o supervisor falhou, e sempre com `to: "fim"` |

## HandoffEvent (trace)

`{ type: "handoff", turn, to, brief, failure? }`, com `.superRefine`: `failure` só com `to: "fim"`, e `brief` vazio só com
`failure`. No `/chat`, ganha `node: "team"` como os demais eventos da rota (`attributeNodes`, sem mudança).

Ordem no trace de uma execução: `handoff` (turno n) → eventos do papel n (`action`/`observation`/`thought` do analista e do
executor; `plan` do planejador, com cada ação escrita como `open_incident checkout-api: motivo`) → `handoff` (turno n+1) …
→ `handoff` com `to: "fim"` → `answer`. No teto: … → eventos do papel 8 → `answer` (parcial). Na falha do supervisor:
… → `handoff` com `failure` → `answer` (parcial).

Os `answer` intermediários dos agentes ReAct (analista e executor) viram `thought`, como no executor do plan-and-execute: o
único `answer` é o último.

## Transições do grafo da equipe

```text
START → supervisor
supervisor --next=analista|planejador|executor--> <papel> → (turn < teto ? supervisor : END com parcial)
supervisor --next=fim--> fechamento → END
supervisor --falha--> END com parcial (stoppedBy: error)
<papel> --falha--> END com parcial (stoppedBy: error)
executor sem plano, ou com plano sem ações: não chama o modelo; registra a recusa em results (com um thought no trace) e volta ao supervisor
```

## RunResult da equipe

| Campo | Valor |
|---|---|
| `answer` | do `fechamento`, ou `partialFromBoard(header, board)` no teto e nas falhas |
| `stoppedBy` | `answer`, `iteration-limit` (teto) ou `error` (falha do supervisor ou de um papel) |
| `error` | só com `error`: o tipo da falha, ou `INTERRUPTED` com o sinal abortado |
| `metrics.llmCalls` | todas as chamadas: supervisor, papéis e fechamento (as que falham também contam) |
| `trace` | termina sempre num `answer` |

`partialFromBoard` (pura): "Resposta parcial: <limite de N passagens atingido | a equipe falhou (tipo)>." seguido das ações
feitas (com ids) e recusadas, e, se não houver ações, dos fatos levantados ou de "Nenhuma ferramenta foi executada."
