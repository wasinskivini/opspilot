# Contract: estratégia `team` (`src/team/`)

Implementa `ReasoningStrategy` ([001/reasoning-strategy.md](../../001-reasoning-core/contracts/reasoning-strategy.md)): `run`
nunca lança por falha do modelo, de ferramenta ou por limite. Decisões em [research.md](../research.md); tipos em
[data-model.md](../data-model.md).

## Módulos

| Arquivo | Exporta | Puro |
|---|---|---|
| `src/team/team.ts` | `createTeamStrategy(deps: StrategyDeps): ReasoningStrategy`, `MAX_HANDOFFS = 8` | não (modelo) |
| `src/team/supervisor.ts` | `SupervisorDecision`, `supervisorPrompt(roles)`, `BRIEF_MAX` | sim |
| `src/team/roles.ts` | `ROLES` (ferramentas por nome, prompt, `ROLE_MAX_ITERATIONS = 4`), `toolsFor(role, tools)` | sim |
| `src/team/board.ts` | `Board` (Annotation), `renderBoard`, `partialFromBoard` | sim (exceto a Annotation) |
| `src/team/plan-guard.ts` | `PlannedAction`, `checkAction`, `guardTools(tools, plan, ledger)` | `checkAction` sim |

`src/team/` é camada do agente: importa `src/agents/` (strategy, trace, prompts, failure) e nada de `src/graph/`, `src/http/`
ou `src/store/`. `src/graph/routes.ts` importa `createTeamStrategy`.

## Execução

1. `run(input, options)`: `ceiling = min(MAX_HANDOFFS, maxIterations)`. O grafo da equipe roda com `streamMode: "values"`,
   `callbacks: [counter, ...options.callbacks]` e o `signal` no config; cada nó repassa o `config` a toda chamada ao modelo e a
   todo agente ReAct dos papéis.
2. `supervisor`: uma chamada estruturada (`SupervisorDecision`) com `[system: supervisorPrompt, user: input + renderBoard]`.
   Gera `handoff` com `turn = handoffs.length + 1`.
3. Papel:
   - `analista`: `createReactAgent` com `toolsFor("analista")`, `recursionLimit = 2 × ROLE_MAX_ITERATIONS`. Entrada:
     `input + renderBoard + brief`. O texto final vai para `facts`; os eventos, para o trace (com `answer` → `thought`). No
     limite de iterações, o que ele já levantou vai para `facts` com a nota "(parou no limite de iterações)".
   - `planejador`: uma chamada estruturada `{ actions, rationale }`, sem ferramentas. Gera `plan` no quadro e o evento `plan`.
   - `executor`: sem plano, ou com plano sem ações, nenhuma chamada: `results` recebe uma recusa ("não há plano no quadro" ou
     "o plano não tem ações") e o trace, um `thought`. Com ações, `createReactAgent` com
     `guardTools(toolsFor("executor"), plan, ledger)`; cada chamada vira um `ActionRecord`. A ferramenta original é chamada sem o
     `toolCall` do config, para devolver texto (com ele, devolveria uma `ToolMessage`).
4. Depois de um papel: `handoffs.length < ceiling` volta ao `supervisor`; senão termina com `iteration-limit`.
5. `next: "fim"`: o `fechamento` faz uma chamada de texto livre com `input + renderBoard + brief` e as regras de formatação;
   o texto é o `answer`.

## Conferência do plano (FR-007, FR-007a)

`guardTools` devolve ferramentas com o mesmo nome, descrição e schema das originais. A função de cada uma chama
`checkAction` antes da original; recusada, devolve `{"error":{"code":"OUT_OF_PLAN","message":"<motivo>"}}` sem chamar a
original. O trace a mostra como `observation` com `error: "OUT_OF_PLAN: <motivo>"`.

| Motivo (`reason`) | Mensagem |
|---|---|
| `no-plan` | não há plano no quadro |
| `not-in-plan` | a ação `<action> <target>` não está no plano |
| `already-attempted` | a ação `<action> <target>` já foi tentada neste pedido |

## Falhas e limites

| Situação | Trace | `stoppedBy` | `error` |
|---|---|---|---|
| supervisor encerra | `handoff` `fim` → `answer` | `answer` | — |
| teto de passagens | … → eventos do último papel → `answer` parcial | `iteration-limit` | — |
| supervisor falha (modelo, formato, `brief` vazio) | `handoff` `fim` com `failure` → `answer` parcial | `error` | tipo da falha |
| papel falha (modelo, saída do planejador inválida) | eventos até a falha → `answer` parcial | `error` | tipo da falha |
| fechamento falha | `handoff` `fim` → `answer` parcial | `error` | tipo da falha |
| papel no próprio limite de iterações | segue: nota no quadro | — | — |
| `signal` abortado | eventos até ali → `answer` parcial | `error` | `INTERRUPTED` |

O tipo vem de `failureType` (`src/agents/failure.ts`); nenhum texto do modelo vai para `error`, para o trace ou para o log.

## Prompts

- Todos os prompts (supervisor, analista, planejador, executor e fechamento) incluem `OPS_RULES` (`src/agents/prompts.ts`).
- Supervisor: os papéis e o que cada um pode fazer; ordem esperada (fatos → plano → execução → fim); não chamar o executor sem
  plano; encerrar quando o pedido foi atendido ou não há o que fazer; `brief` curto e específico.
- Analista: levantar fatos com as ferramentas; não propor ações nem dizer o que deve ser feito.
- Planejador: só ações `open_incident` e `resolve_incident`, com `target` exato tirado dos fatos; plano vazio se nada deve ser
  feito.
- Executor: executar só as ações do plano, preenchendo título e severidade a partir dos fatos.
- Fechamento: responder ao pedido a partir do quadro, citando os ids, dizendo o que foi recusado ou falhou.

## Casos de teste (sem LLM real: `ScriptedModel` e `fakeOpenAi`)

1. Fluxo completo: analista → planejador → executor → fim; o incidente existe no store; 4 `handoff`; `answer` do fechamento.
2. Analista e planejador não mudam o store, mesmo com o modelo pedindo `open_incident` (a ferramenta não existe para eles).
3. Executor pede ação fora do plano: `OUT_OF_PLAN`, store igual; ação do plano na mesma passagem roda.
4. Executor repete uma ação já feita: `already-attempted`; um só incidente aberto.
5. Executor sem plano: nenhuma chamada ao modelo; recusa `no-plan` no quadro.
6. Supervisor que nunca encerra: 8 `handoff`, `iteration-limit`, parcial do quadro, nenhuma 9ª chamada ao supervisor.
7. Supervisor com `next` fora do enum e com erro do modelo: `handoff` com `failure`, `stoppedBy: "error"`, sem lançar.
8. `maxIterations: 3`: teto de 3 passagens.
9. `signal` abortado entre passagens: nenhuma passagem nova, `INTERRUPTED`.
10. `callbacks` chegam a todas as chamadas: `llmCalls` igual ao número de chamadas do roteiro, e o medidor (010) soma as fontes
    igual ao corpo enviado (`fakeOpenAi`).
11. `forget_preference` em `deps.tools` não aparece em nenhum papel.
12. `withReflection(createTeamStrategy(...))` funciona como nas outras estratégias.
