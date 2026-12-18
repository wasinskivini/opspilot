# Research: Modo equipe

Decisões tomadas a partir do código atual (rotas da 013, trace da 001/013/015, tela da 017) e das respostas de 2026-12-18
(A2A fora do escopo; "sem bypass" = só ações do plano).

## R1. A equipe é uma estratégia, registrada como rota

- **Decision**: `createTeamStrategy(deps)` em `src/team/team.ts` devolve um `ReasoningStrategy` (o mesmo contrato do `react` e do
  `plan-and-execute`). A rota é uma entrada nova em `ROUTES` (`src/graph/routes.ts`): `team: { create: createTeamStrategy, when }`.
  Por dentro, a equipe é um `StateGraph` próprio: `supervisor → <papel> → supervisor`, até `fim` ou o teto, e o quadro é o
  estado desse grafo.
- **Rationale**: o CLAUDE.md define que "rota nova é uma entrada em `ROUTES` […] sem mudar o grafo". Como estratégia, a equipe
  herda de graça o que o nó da rota já faz: roda fora do contexto do LangGraph de produção (`runWithConfig`), recebe o `signal`
  e o medidor, passa por `RunResult.parse`, pode ser envolvida pela reflexão (`reflect: true`), e o servidor aceita
  `strategy: "team"` pelo `requireRoute`, sem mudar o schema HTTP.
- **Alternatives considered**: (a) supervisor e papéis como nós do grafo de produção: obrigaria a mexer em
  `production-graph.ts`, em `attributeNodes` e na reflexão, e o quadro passaria a conviver com `request`, `built` e
  `outcome`; (b) usar o `createSupervisor` do `@langchain/langgraph-supervisor`: dependência nova, e ele passa a vez por
  ferramentas de handoff escolhidas pelo modelo, sem o `{ next, brief }` pedido nem o lugar para conferir o plano (R5).

## R2. Supervisor: `withStructuredOutput({ next, brief })`

- **Decision**: `model.withStructuredOutput(SupervisorDecision, { name: "handoff", method: "functionCalling" })`, com
  `next: z.enum(["analista", "planejador", "executor", "fim"])` e `brief: z.string()`. O prompt traz os papéis, o que cada um
  pode fazer, as regras de operação (`OPS_RULES`) e a ordem esperada (fatos antes de plano, plano antes de executar). A
  entrada é o pedido composto, inteiro, mais o quadro em texto (`renderBoard`). Com `next: "fim"`, o `brief` diz o que a
  resposta final deve cobrir.
- **Rationale**: `functionCalling` é o método já validado com o OpenRouter (001 R6, roteador da 013, reflexão). Esquema plano,
  sem uniões, como o do plan-and-execute. O pedido composto entra inteiro para o medidor (010) reconhecer memórias, histórico
  e mensagem; o quadro cai em `execution`.
- **Alternatives considered**: um campo `answer` na própria decisão, como o replanner do plan-and-execute: mudaria o formato
  pedido e misturaria instrução com resposta no mesmo campo.

## R3. A resposta final é uma chamada de fechamento

- **Decision**: com `next: "fim"`, uma chamada de texto livre (`closer`) escreve a resposta ao plantonista a partir do quadro e
  do `brief`, com as regras de formatação (019). Ela gera o `answer` do trace. Se o supervisor encerra sem nada no quadro, a
  resposta diz que nada foi consultado nem feito.
- **Rationale**: mantém o `brief` com um só sentido (instrução) e põe a formatação num prompt só. Custa uma chamada por pedido
  concluído.
- **Alternatives considered**: usar o `brief` do `fim` como a resposta (sem chamada a mais): o mesmo texto apareceria duas
  vezes no "ver raciocínio" (passagem e resposta), e o supervisor teria de formatar Markdown numa saída estruturada.

## R4. Papéis e ferramentas

- **Decision**: os papéis são fixos em `src/team/roles.ts`, cada um com as ferramentas escolhidas pelo nome a partir de
  `deps.tools`:

  | Papel | Ferramentas | Como trabalha | Escreve no quadro |
  |---|---|---|---|
  | analista | `list_alerts`, `list_services`, `list_incidents`, `consultar_runbook`, `check_provider_status` | agente ReAct (`createReactAgent`), até 4 iterações por passagem | `facts` |
  | planejador | nenhuma | uma chamada com saída estruturada `{ actions, rationale }` | `plan` |
  | executor | `open_incident`, `resolve_incident`, conferidas pelo plano (R5) | agente ReAct, até 4 iterações por passagem | `results` |

  Ferramentas fora dessas listas, como `forget_preference` (008), não vão para nenhum papel. Cada nó do grafo da equipe
  devolve só o campo do seu papel, mais `trace` e `handoffs`, o que o TypeScript confere pelo tipo de retorno de cada nó.
- **Rationale**: a garantia de "só leitura" e de "sem ferramentas" vem do conjunto de ferramentas, não do prompt. O limite de
  4 iterações por passagem deixa o pior caso em 8 decisões + 8 × 4 chamadas de papel = 40 chamadas; o caso típico (analista,
  planejador, executor, fim) fica em cerca de 10 a 12, mais o roteador. O "não propõe" do analista é de prompt: o texto dele
  vai sempre para `facts`, e só o planejador escreve `plan`, então uma proposta do analista nunca vira ação.
- **Alternatives considered**: o limite de iterações das outras estratégias (10) por passagem: pior caso de 88 chamadas, acima
  da cota gratuita de um dia; dar `list_incidents` ao executor: ele poderia achar ids que o plano não citou, o que contradiz o
  "sem bypass".

## R5. "Sem bypass": o plano é conferido fora do modelo

- **Decision**: o planejador devolve ações estruturadas: `{ action: "open_incident" | "resolve_incident", target, reason }`, em
  que `target` é o nome exato do serviço (abrir) ou o id `INC-NNN` (resolver). A cada passagem, o executor recebe as duas
  ferramentas embrulhadas por `guardTools(plan, ledger)`: antes de chamar a operação do store, `checkAction` (pura,
  `src/team/plan-guard.ts`) procura no plano uma ação com o mesmo `action` e o mesmo `target` que ainda não foi tentada. Se
  achar, a operação roda e a ação fica consumida (sucesso ou erro de domínio); se não, a ferramenta devolve
  `{ error: { code: "OUT_OF_PLAN", message } }` sem tocar o store. Sem plano no quadro, o executor nem é chamado: a passagem
  registra a recusa em `results` sem chamada ao modelo.
- **Rationale**: atende a FR-007 e FR-007a: a conferência é código, testável com um modelo falso que pede uma ação fora do
  plano (SC-001). A recusa volta como resultado de ferramenta, no formato dos erros de domínio de hoje, então o trace a mostra
  como `observation` com erro, e o supervisor a vê no quadro. Consumir a ação na primeira tentativa impede o executor de abrir
  dois incidentes para o mesmo item do plano.
- **Alternatives considered**: o executor executando o plano sozinho, sem modelo: mais seguro, mas o plano teria de trazer
  título e severidade de cada incidente, e o executor deixaria de ser um papel; conferir só pelo prompt: não atende FR-007a.

## R6. Teto de 8 passagens e falhas

- **Decision**: `MAX_HANDOFFS = 8`, ou `maxIterations`, se for menor (como o `MAX_STEPS` do plan-and-execute). Cada decisão do
  supervisor é uma passagem e gera um evento `handoff`, inclusive a de `fim`. Depois da 8ª passagem para um papel, o grafo da
  equipe para sem chamar o supervisor de novo, com `stoppedBy: "iteration-limit"` e uma resposta parcial determinística
  montada do quadro (`partialFromBoard`): fatos, plano e resultados. Uma falha do supervisor (erro do modelo, saída fora do
  formato) gera um `handoff` com `to: "fim"`, `brief: ""` e `failure` com o tipo (`failureType`, 009), e a equipe termina com
  `stoppedBy: "error"`, `error` igual ao tipo e a mesma resposta parcial. Uma falha dentro de um papel termina igual, sem
  `handoff` extra. Um papel que bate no próprio limite de iterações não é falha: o que ele fez vai para o quadro, com a nota do
  limite, e o supervisor decide.
- **Rationale**: o `finishRun` monta a parcial a partir do trace e ignora a resposta passada; a equipe monta o próprio
  `RunResult` para cumprir "parcial montada do quadro". Com o modelo esgotado, o supervisor falha com `stoppedBy: "error"`, e o
  nó `resposta` já transforma isso no 503 `MODEL_UNAVAILABLE` (014), com os nomes das ferramentas executadas.
  `error` recebe o tipo, nunca `error.message`: a mensagem do LangChain repete o texto do modelo.
- **Alternatives considered**: lançar na falha do supervisor: derrubaria o pedido (500), contra FR-010.

## R7. O evento `handoff` entra no `TraceEvent`

- **Decision**: `{ type: "handoff", turn, to, brief, failure? }` entra em `TraceEvent` (`src/agents/trace.ts`), com
  `HandoffTarget = z.enum(["analista", "planejador", "executor", "fim"])` definido ali, ao lado de `ReplanDecision` e
  `ReflectionVerdict`. `ChatTraceEvent` o recebe sozinho (`TraceEvent.options.map`). `node` é `team` para todos os eventos da
  equipe, e o último `answer` continua `resposta` (`attributeNodes`, sem mudança). O número da passagem se chama `turn`, porque
  `seq` já é a posição do evento no log e no registro (015).
- **Rationale**: o evento nasce na estratégia e precisa passar por `RunResult.parse`. Definir o enum em `src/agents/` evita que
  `src/agents/` importe `src/team/`.
- **Consequências obrigatórias** (o CLAUDE.md e os testes cobram):
  - `formatTrace` ganha o caso `handoff` (o `switch` não tem `default`);
  - `traceMetadata` (`src/obs/events.ts`) ganha o caso, com `to`, `turn`, `failure` e o tamanho do `brief`, nunca o texto;
    `TraceLine` ganha `turn`;
  - a tela: `handoff` entra em `KNOWN` (`web/src/api/schemas.ts`) e em `present` (`TraceEvent.tsx`), e o "raciocínio
    completo" da API falsa passa a ter um `handoff` (o teste de contrato exige todos os tipos);
  - os testes da tela que usam `handoff` como exemplo de evento desconhecido (`Reasoning.test.tsx`, `schemas.test.ts` e o
    cenário "evento novo" da API falsa) passam a usar outro nome inventado (`votação`).
  - O registro dos pedidos não muda: `trace_events.type` não tem `CHECK` (015, R3).

## R8. Roteador e conjunto de referência

- **Decision**: o `when` da rota `team`: "investigar antes de agir: descobrir o que está acontecendo com um serviço, decidir o
  que fazer e abrir ou resolver incidentes com base no que foi encontrado". O `route-bench` ganha 3 mensagens com `team`
  esperado (13 no total), e a meta passa de 8 em 10 para 11 em 13 (≥ 80%, SC-005).
- **Rationale**: o `plan-and-execute` cobre pedidos com etapas já ditas pelo plantonista ("abra um incidente para cada alerta
  crítico"); o `team` cobre pedidos em que a ação depende do que for descoberto ("veja o que há com o checkout e abra o que for
  preciso"). As mensagens antigas continuam, para medir se a rota nova roubou alguma.
- **Alternatives considered**: deixar a equipe só por `strategy: "team"`: não atende FR-015.

## R9. Fora do escopo

- **A2A** (resposta da sessão de 2026-12-18): nenhuma dependência nem rota nova; fica para uma feature própria.
- **Arena e benches de estratégia**: `STRATEGIES` (`src/agents/index.ts`) não ganha a equipe.
- **Aprovação**: a equipe executa sem pedir aprovação, como as outras rotas. Quando a feature de aprovação chegar, o cartão
  entra no `guardTools`, depois da conferência com o plano.

## R10. Medições com o modelo real (2026-12-18)

Modelo principal `openrouter/free`, reserva `openrouter/deepseek-r1:free`. Cerca de 25 chamadas no total.

- **Route-bench (T025)**: 6 de 13, abaixo da meta de 11. 5 chamadas passaram do prazo de 10 s do roteador (`TIMEOUT`) e
  caíram na rota padrão; nenhuma delas conta como acerto. Das 8 que responderam, 6 acertaram: `team` 2 de 3 (a de "veja se os
  incidentes abertos ainda têm alerta disparando e resolva os que não têm mais" foi para `react`) e uma de `reflection` ("vou
  encerrar o plantão: confira se…") foi para `react`. Com 5 falhas de prazo, a medição não separa a qualidade da tabela da
  lentidão do provedor; o `when` de `team` não foi mexido. Repetir com um modelo principal mais rápido antes de ajustar.
- **Pedidos reais (T032)**, numa base temporária (`OPSPILOT_DB` no scratchpad), sem tocar `data/opspilot.db`:
  - com `strategy: "team"`: o principal passou de 60 s na primeira decisão do supervisor e a reserva assumiu (`fallback`
    em `team`). A reserva fez a decisão 1 (analista) e as 4 consultas do analista (`list_services`, `list_alerts`,
    `list_incidents`, `consultar_runbook`), e devolveu HTTP 400 na decisão 2. Resultado: `handoff` 2 com `failure: "Error 400"`,
    e o 503 `MODEL_UNAVAILABLE` com as 4 ferramentas, nada gravado. 6 chamadas, 88 s;
  - sem `strategy`: o roteador passou de 10 s (rota padrão `react`), o principal passou de 60 s, e a reserva executou 5
    ferramentas (abriu o INC-001) antes do HTTP 400. A equipe não rodou. 6 chamadas, 85 s.
- **Conclusão**: a equipe seguiu o contrato nas falhas (troca de modelo, `handoff` com o tipo da falha, 503 com as ferramentas
  executadas), mas o caminho feliz com o modelo real não foi observado. O HTTP 400 da reserva aconteceu também na rota
  `react`, então não é da equipe. Repetir T025 e T032 com um modelo principal que responda dentro dos prazos.
