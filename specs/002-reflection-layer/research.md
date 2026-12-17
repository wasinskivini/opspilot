# Research: Camada de Reflexão

**Feature**: `002-reflection-layer` | **Date**: 2026-11-27

Mesma stack e mesmas versões da feature 001 (`@langchain/core` 1.5.1, `@langchain/openai` 1.8.5,
`@langchain/langgraph` 1.7.5, `zod` 4.6.7, TypeScript 7, Node 22). Nenhuma dependência nova. As
verificações abaixo rodaram sem rede, com o `ChatOpenAI` real e um `fetch` falso que captura as
requisições.

## R1. Forma da camada: decorador de `ReasoningStrategy`

- **Decision**: `withReflection(strategy, { model, maxReflections = 2, now })` devolve um
  `ReasoningStrategy` com `name = "reflect:" + strategy.name`. O `run` chama `strategy.run(input,
  options)` uma vez e depois roda o ciclo de crítica. Arquivo `src/agents/reflection.ts`.
- **Rationale**: o decorador só depende do contrato público (`name` + `run`), então envolve
  qualquer estratégia sem mudá-la (FR-001, US2). O modelo é injetado (constituição VI); a arena
  passa a mesma instância criada pela fábrica única, então o crítico usa "o mesmo modelo" (FR-005).
  `options` vai direto para a base, então `--max-iterations` vale só para ela (FR-017).
- **Alternatives considered**: adicionar um nó "critic" dentro de cada grafo. Exigiria mudar as
  duas estratégias e cada estratégia futura.

## R2. Crítico com saída estruturada

- **Decision**: `model.withStructuredOutput(Verdict, { name: "verdict", method: "functionCalling" })`,
  com `Verdict = { approved: boolean, feedback: string }`, plano, sem uniões. A saída passa de
  novo por `Verdict.parse`. Sem tool call ou com formato errado, a chamada falha e vira erro,
  nunca aprovação (FR-007).
- **Rationale**: é o mesmo método já validado com o OpenRouter no planner e no replanner (001,
  R6). Verificado: a requisição força `tool_choice = verdict`, usa `temperature: 0` e o veredito
  chega como `{ approved, feedback }`.
- **Alternatives considered**: pedir JSON em texto livre e fazer parse. É frágil e escapa da
  validação na fronteira.

## R3. Regeneração só da resposta, sem ferramentas

- **Decision**: uma chamada `model.invoke([system, user])` **sem** `bindTools`, com a pergunta, as
  observações da base, a resposta reprovada e o feedback. O texto devolvido é a nova resposta.
- **Rationale**: decisão do usuário (spec, Clarifications 2026-11-27). Verificado: sem
  `bindTools`, a requisição vai sem `tools` e o modelo não consegue chamar ferramentas. Assim,
  nenhuma ação se repete (SC-007), e cada regeneração custa exatamente 1 chamada.
- **Alternatives considered**: reexecutar a estratégia base com o feedback. Foi rejeitada pelo
  usuário, porque repetiria ações como abrir incidente e custaria uma execução inteira.

## R4. O que o crítico vê

- **Decision**: a pergunta, a resposta avaliada e as observações do trace da base, uma por linha
  (`ferramenta → resultado JSON` ou `ferramenta → ERRO: msg`), cada uma limitada a 4000
  caracteres. Pensamentos, plano e críticas do replanner ficam de fora.
- **Rationale**: a spec manda avaliar "contra as observações" (FR-004). O JSON completo é preciso
  para conferir ids e contagens; o corte de 200 caracteres da arena é só para leitura humana. Sem
  observações, o prompt diz isso explicitamente, e o crítico avalia só contra a pergunta (edge
  case "olá").
- **Alternatives considered**: mandar o trace formatado inteiro. Mistura raciocínio com dado e
  aumenta o custo sem ajudar a checar fatos.

## R5. Critérios e tom do crítico (evitar reprovação à toa)

- **Decision**: o prompt lista os três motivos de reprovação do FR-006 (fato sem suporte, ação
  não confirmada, pedido não respondido) e manda **não** reprovar por estilo, formato, tamanho ou
  sugestões extras. Na reprovação, o feedback diz o que corrigir. Uma reprovação com feedback
  vazio usa "Revise a resposta contra as observações." (FR-007).
- **Rationale**: o SC-004 exige aprovação em pelo menos 9 de 10 execuções na pergunta de
  referência. Um crítico exigente demais gastaria regenerações sem melhorar a resposta. Os testes
  mostraram que o modelo gosta de acrescentar sugestões ("quer que eu abra incidentes?"); isso
  não é motivo de reprovação.

## R6. Ciclo, parada e contagem

- **Decision**:

  ```text
  base = strategy.run(input, options)
  se base.stoppedBy ≠ "answer": devolve base + reflection { approved: null, regenerations: 0 }
  repete:
    veredito = crítico(resposta)                → trace: critique
    se aprovada: para (approved = true)
    se regenerations = maxReflections: para (approved = false)
    resposta = regenera(resposta, feedback)     → trace: answer; regenerations += 1
  ```

  Toda resposta é avaliada, inclusive a última regenerada. Chamadas extras: `2 × regenerations +
  1`, ou seja, no pior caso `2 × maxReflections + 1` (SC-001). `maxReflections` é validado com zod
  (inteiro ≥ 0) quando a camada é criada.
- **Rationale**: avaliar também a última resposta dá um veredito definitivo, que o resumo da
  arena mostra (FR-014, FR-016). Com `maxReflections = 0`, a camada só avalia.
- **Contagem**: um `LlmCallCounter` próprio (001, R3) nas chamadas do crítico e da regeneração,
  somado ao `metrics.llmCalls` da base (FR-013). As chamadas que falham também contam, porque o
  callback dispara no início. A latência é medida pelo relógio injetado da camada, do início do
  `run` da base ao fim do ciclo.

## R7. Falhas

- **Decision**: o `run` nunca lança (mantém a garantia 1 da 001). Se a base parou por limite ou
  erro, ela volta como veio (FR-010). Se o crítico ou a regeneração falhar, o resultado sai com
  `stoppedBy: "error"` e `error`, o trace até ali, as métricas somadas e `answer` igual à última
  resposta gerada (FR-011). Nesse caso, `approved` fica `null` se a falha foi na avaliação, e
  `false` se foi na regeneração (a última resposta já tinha sido reprovada).
- **Rationale**: não usa a resposta parcial determinística (`finishRun`), porque aqui existe uma
  resposta real, que é o que a spec pede para preservar.

## R8. Trace: críticas distinguíveis e respostas por tentativa

- **Decision**: o evento `critique` ganha o campo opcional `verdict: "aprovada" | "reprovada"`
  (o `text` é o feedback, e `remainingSteps` fica `[]`). As críticas do replanner continuam com
  `decision`. Cada regeneração acrescenta um evento `answer`. A sequência é
  `<trace da base, que termina em answer> → critique → (answer → critique)*`. Formatação:
  `[NN] critique    | reprovada: <feedback>`, sem o "(restam N passos)".
- **Rationale**: o usuário pediu o evento `critique` (FR-012) e a feature 001 limita o trace a
  seis tipos. O campo `verdict` separa as críticas da reflexão das do replanner. O resultado é
  uma exceção explícita à garantia 2 da 001: numa estratégia refletida, o trace tem um `answer`
  por tentativa e termina com a crítica da última resposta; `result.answer` é o último `answer`.
- **Alternatives considered**: um sétimo tipo de evento (`reflection`). Contraria o pedido e o
  FR-002 da 001.

## R9. Resultado e arena

- **Decision**: `RunResult.reflection?: { approved: boolean | null, regenerations: number }`, um
  campo opcional que só as estratégias refletidas preenchem. Na arena:
  - registro de `reflect:react` e `reflect:plan-and-execute`, que envolvem as fábricas
    existentes com o mesmo `model`;
  - a linha `metrics` ganha `approved=yes|no|- regenerations=N`;
  - o resumo ganha as colunas `approved` e `regenerations` **apenas quando** alguma estratégia
    refletida rodou. Sem estratégias refletidas, a tabela da 001 não muda.
- **Rationale**: o campo opcional não quebra o contrato da 001, e as colunas condicionais
  preservam a saída e os testes existentes. `--strategies` continua validado por zod contra o
  registro, então `reflect:foo` falha com a lista das válidas antes de chamar o modelo.

## R10. Testes sem rede

- **Decision**: `src/agents/reflection.test.ts` com duas camadas de teste:
  - **estratégia base falsa**, que devolve um `RunResult` fixo: isola a lógica do ciclo (aprovação
    imediata, reprovar e depois aprovar, esgotar o máximo, base com limite ou erro, falha do
    crítico, veredito inválido, `maxReflections` 0 e inválido);
  - **ReAct real com `ScriptedModel` compartilhado**: o roteiro intercala as chamadas da base e as
    do crítico (`structured("verdict", …)`) e da regeneração (`reply(…)`). Confere a soma das
    métricas e que nenhuma ferramenta roda de novo (o store não muda após a regeneração).
- **Rationale**: o `ScriptedModel` já suporta saída estruturada e texto (001, R11). A estratégia
  falsa prova o FR-001 (qualquer estratégia).
