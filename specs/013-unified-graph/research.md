# Research: Grafo unificado com roteador de estratégia

Medições feitas em 2026-12-15, sem rede, com `@langchain/langgraph` 1.7.5 e `ScriptedModel`. Os protótipos ficaram fora do
projeto.

## R1. Forma do grafo

- **Decision**: um `StateGraph` com os nós `contexto`, `roteador`, um nó por rota (`react`, `plan-and-execute`, `reflection`) e
  `resposta`. Arestas fixas `START → contexto → roteador`, uma aresta condicional do `roteador` para o nó da rota e uma aresta de
  cada rota para `resposta → END`. Os nós das rotas são criados a partir do catálogo de rotas (R4), então uma rota nova vira um
  nó sem mudar o grafo. O grafo é montado e compilado a cada pedido, porque as ferramentas mudam com o `userId` (008).
  `runChat` continua sendo a entrada usada pelo servidor e passa a só invocar o grafo.
- **Rationale**: é o fluxo pedido, com uma etapa por responsabilidade. **(medido)** compilar e invocar o grafo com nós vazios
  leva 0,64 ms em média (200 execuções), bem abaixo da meta de 5 ms.
- **Alternatives considered**: compilar uma vez na subida e passar as dependências por `configurable` (rejeitado: as
  ferramentas de memória são do pedido, e o ganho é de menos de 1 ms); manter `runChat` como função linear e chamar o roteador
  antes da estratégia (rejeitado: o pedido é o grafo, e o `node` de cada evento perderia a correspondência com uma etapa real).

## R2. Estratégias dentro de um nó e callbacks

- **Decision**: o grafo é invocado sem configuração: o `signal` do pedido fica no contexto do grafo, e cada nó o checa e o
  repassa às suas chamadas. O medidor (`ContextMeter`) e o contador de chamadas vão
  explicitamente em cada chamada ao modelo, como hoje: nas opções de `strategy.run` e na chamada do roteador. Os campos do
  estado têm nomes diferentes dos nós (`built`, `decision`, `outcome`, e não `contexto`, `roteador`, `resposta`).
- **Rationale**: **(medido)** o `react`, que já é um grafo do LangGraph, rodou dentro de um nó: resposta certa, 1 chamada
  contada pela estratégia e 2 pelo medidor (roteador e `react`). Um callback passado na invocação do grafo foi herdado por uma
  chamada ao modelo feita sem configuração dentro de um nó: no fluxo real, seria a do resumo, que hoje fica fora das métricas
  (011). **(medido)** o LangGraph recusa um nó com o nome de um campo do estado: "input is already being used as a state
  attribute (a.k.a. a channel), cannot also be used as a node name".
- **Alternatives considered**: passar o medidor na invocação do grafo (rejeitado pela herança medida); juntar o resumo às
  métricas (rejeitado: muda a 011 sem pedido).

## R3. O roteador

- **Decision**: `model.withStructuredOutput(schema, { name: "route", method: "functionCalling" })`, com o schema
  `{ route: enum das rotas, reason: string }`. O prompt de sistema traz as instruções e a tabela de rotas montada do catálogo; a
  mensagem do usuário é o texto montado pelo `buildContext`, o mesmo que a estratégia recebe. Prazo próprio de 10 s
  (`ROUTER_TIMEOUT_MS`), dentro do prazo total do pedido, com `runWithDeadline`. O motivo é aparado e limitado a 200 caracteres;
  vazio conta como saída inválida.
  - Falha, prazo ou saída inválida (rota fora da lista, motivo vazio): rota `react`, `source: "fallback"` e `failure` com o tipo
    da falha (`failureType`, de `src/agents/failure.ts`). O stderr recebe só `[ops-pilot] roteador: falhou (<tipo>)`.
  - Abortado pelo pedido (prazo total ou cliente desconectado): a falha não vira rota padrão; o motivo do sinal é lançado, como
    no resumo.
- **Rationale**: `functionCalling` é o método de saída estruturada já validado com o OpenRouter na reflexão (001, R6). O mesmo
  contexto da estratégia resolve continuações ("resolva ele"). 10 s cobrem a latência típica de uma chamada curta, e o pedido
  ainda tem 170 s para a estratégia.
- **Alternatives considered**: só a mensagem atual (rejeitado: continuações ficariam sem referência); regras sem modelo
  (fora do escopo da spec); `jsonMode` (não validado com o provedor); prazo de 15 s como o resumo (rejeitado: o roteador bloqueia
  toda resposta, o resumo só de vez em quando).

## R4. Catálogo de rotas

- **Decision**: `ROUTES`, em `src/graph/routes.ts`, mapeia cada rota para a fábrica da estratégia e o texto de "quando usar":
  - `react`: `createReactStrategy`;
  - `plan-and-execute`: `createPlanAndExecuteStrategy`;
  - `reflection`: `withReflection(createReactStrategy(deps), { model })`, marcada como `reflects`.

  `resolveRoute(routes, name, { reflect }, deps)` cria a estratégia: com `reflect: true`, envolve na reflexão, a menos que a rota
  já reflita (FR-003a). `STRATEGIES` e `resolveStrategy`, usados pela arena, não mudam. O servidor troca a opção `catalog` por
  `routes`, com padrão `ROUTES`.
- **Rationale**: nenhuma estratégia nova (clarificação de 2026-12-15). Mantendo `STRATEGIES` como está, a arena continua com as
  quatro opções e não ganha uma `reflection` igual à `reflect:react`.
- **Alternatives considered**: acrescentar `reflection` a `STRATEGIES` (rejeitado: aparece na arena, contra FR-017); tabela de
  "quando usar" separada do catálogo (rejeitado: uma rota nova poderia entrar sem descrição).
- **Ajuste (2026-12-15, depois do primeiro uso real)**: com "contagens e afirmações sobre o estado da produção" no `when` da
  `reflection`, o modelo mandou "quantos alertas críticos?" para a reflexão, com uma chamada a mais ao crítico numa consulta
  simples. A pedido do usuário, a `reflection` ficou restrita aos pedidos de conferência ("só quando o plantonista pede para
  conferir ou confirmar antes de agir ou de reportar"), e o `react` passou a citar "listar ou contar alertas e incidentes". Essa
  mensagem entrou no `route-bench` como `react`, no lugar de "qual é o runbook do checkout-api?".

## R5. Override e validação

- **Decision**: `ChatRequest.strategy` fica opcional, sem padrão. Presente, o servidor confere o nome em `routes` antes de
  executar (422 de hoje) e o repassa como `override`; o nó `roteador` registra `source: "client"`, com o motivo fixo "pedida no
  campo strategy", sem chamar o modelo. Ausente, o roteador decide.
- **Rationale**: FR-010, FR-011 e FR-018. Uma estratégia inválida não custa nada, como hoje.
- **Alternatives considered**: chamar o roteador também no override, para comparar (rejeitado: gasta cota e muda a contagem de
  chamadas de quem já escolhe).

## R6. `node` e evento `route`

- **Decision**: o trace do `/chat` é `ChatTraceEvent[]`: os eventos de hoje mais `route`, cada um com `node`. A atribuição é pura
  (`attributeNodes`):
  - `summarize` → `contexto`;
  - `route` → `roteador`;
  - os eventos da estratégia → o nome da rota, inclusive as críticas da reflexão;
  - o último `answer` → `resposta`. Ele costuma ser o último evento, mas, quando a reflexão aprova, a crítica vem depois
    dele e fica com a rota (medido na implementação: o trace refletido termina com a crítica aprovada).

  `TraceEvent` e `RunResult` não mudam, e as estratégias não sabem de `node`.
- **Rationale**: FR-013 e FR-014. A resposta final é o que o nó `resposta` grava; os rascunhos anteriores, como o reprovado
  pela reflexão, continuam com o nó da rota.
- **Alternatives considered**: `node` em `TraceEvent` (rejeitado: muda a arena, o bench e as estratégias); nenhum evento com
  `resposta` (rejeitado: a etapa ficaria invisível no trace).

## R7. Métricas

- **Decision**: `metrics.llmCalls` soma a chamada do roteador (0 no override; 1 quando chamado, mesmo se falhar) às da
  estratégia. `metrics.latencyMs` soma o tempo do roteador ao da estratégia. `promptTokens` e `contextBreakdown` incluem o
  roteador pelo medidor: o prompt dele cai em `instructions`, o texto montado em `memories`/`history`/`message`, e o schema
  `route` em `tools`. Um teste com `fakeOpenAi` compara a soma das fontes com o corpo enviado (regra da 010).
- **Rationale**: FR-009. O resumo continua fora, como hoje.

## R8. Campo `strategy` na resposta

- **Decision**: `ChatResponse` ganha `strategy`, com a rota efetiva (`react`, `plan-and-execute` ou `reflection`).
- **Rationale**: FR-016 e US1 pressupõem um campo com a estratégia usada, que não existe hoje. Ler o evento `route` também
  serve, mas o campo poupa o cliente de percorrer o trace.

## R9. Custo

- **Decision**: o servidor de teste usa um roteador falso por padrão, que escolhe `react` sem chamar o modelo, para que as
  contagens dos testes atuais não mudem. Com o modelo real, sem `strategy`, cada pedido custa 1 chamada a mais; a rota
  `reflection` custa pelo menos 1 a mais que o `react`. `npm run conversa-longa` passa a gastar 1 chamada a mais por turno.
- **Rationale**: a cota gratuita é de 50 chamadas por dia.

## R10. Medição da precisão (SC-005)

- **Decision**: `npm run route-bench` (`src/route-bench.ts`): 10 mensagens de referência com a rota esperada (4 `react`, 3
  `plan-and-execute`, 3 `reflection`), só o roteador, sem estratégias e sem abrir `OPSPILOT_DB`. Meta: pelo menos 8 certas.
  Custa 10 chamadas e só roda com confirmação.
- **Rationale**: é o menor conjunto que a spec aceita, e mede o roteador isolado, sem gastar com as estratégias.

## R11. Esboço do usuário (2026-12-15)

- **Decision**: o esboço enviado no `/speckit-implement` vale, com três escolhas do usuário: os nós `contexto`, `roteador` e
  `resposta` ficam em português; as rotas, os nós das estratégias e o campo `strategy` continuam `react`, `plan-and-execute` e
  `reflection` (e não `planExecute` e `reflect`); o arquivo é `src/graph/production-graph.ts`; o roteador recebe o contexto
  montado, e não só a mensagem. Adaptações sem mudar o desenho: o modelo é injetado (no esboço, `createModel()` dentro do nó,
  que leria o `.env` e exigiria rede nos testes); o trace fica no estado do grafo (no esboço, um array de fora); os schemas do trace e a interface `Router` ficam em `src/graph/trace.ts`, para o grafo e o
  roteador não se importarem um ao outro; as arestas usam
  as constantes `START` e `END`, e a aresta `contexto → roteador`, que faltava, entra; a rota padrão cobre a falha do roteador.
- **Rationale**: o nome das rotas é API pública do `/chat` desde a 003; mudá-lo quebraria os clientes e separaria o `/chat` da
  arena.

## Riscos

| Risco | O que o contém |
|---|---|
| Roteador escolhe mal | `route-bench`; o cliente pode forçar `strategy`; a tabela é ajustável |
| Roteador lento ou fora do ar | prazo de 10 s e rota `react` (FR-008) |
| Callback do grafo vaza para o resumo | o grafo recebe só o `signal` (R2), com teste que confere o resumo fora das métricas |
| Mais cota por mensagem | 1 chamada a mais, informada no `CLAUDE.md`; override não gasta |
