# Research: Resiliência do modelo

Medições feitas sem rede em 2026-12-15, com o `ChatOpenAI` real (`@langchain/openai` 1.8.5) e um `fetch` falso, como o de
`src/agents/testing/fake-openai.ts`. Cada decisão marcada **(medido)** se apoia nelas.

## R1. Onde fazer a nova tentativa e a troca de modelo

- **Decision**: no `fetch` do `ChatOpenAI`. A fábrica (`src/agents/model.ts`) entrega ao cliente um `fetch` resiliente
  (`src/agents/model-resilience.ts`) que repete o pedido HTTP no principal e, se for o caso, reenvia o mesmo corpo trocando só
  o campo `model` pelo da reserva. O resto do projeto continua vendo um único `ChatOpenAI`.
- **Rationale**:
  - **(medido)** `model.withRetry()` devolve um `RunnableRetry`, e `model.withFallbacks([reserva])`, um
    `RunnableWithFallbacks`. Nenhum dos dois tem `bindTools` nem `withStructuredOutput`, que o react, o plan-and-execute, a
    reflexão, o roteador e o refletor chamam direto no modelo recebido. Usá-los exigiria mudar todas as estratégias.
  - `withFallbacks` decide a troca a cada chamada. A clarificação de 2026-12-15 pede o contrário: depois da primeira troca, o
    resto do pedido vai direto para a reserva (FR-004a).
  - **(medido)** num protótipo com o react real dentro do LangGraph e a reflexão por cima, com o principal sempre em 503: o
    principal recebeu 2 tentativas só na primeira chamada; as outras foram direto para a reserva; `llmCalls`, os callbacks
    (`handleChatModelStart`/`handleLLMEnd`) e os tokens contaram 3 chamadas lógicas, iguais às do caso sem falha; e o corpo
    enviado à reserva é idêntico ao do principal, exceto pelo `model`.
  - Principal e reserva usam o mesmo provedor e a mesma chave (spec, Assumptions): trocar o `model` do corpo basta.
- **Alternatives considered**:
  - `withRetry` + `withFallbacks`, como no esboço do pedido: rejeitado pelas duas razões acima.
  - Um modelo próprio que estende `BaseChatModel` e delega ao principal ou à reserva: `withStructuredOutput` passaria a ser o da
    classe base, e não o do `ChatOpenAI`, mudando o corpo enviado hoje (contra FR-015), e `bindTools` teria de ser refeito.
  - Um `ChatOpenAI` novo por pedido, com o estado numa closure: o roteador e o resumo são criados uma vez, na subida, com o
    modelo; passariam a ser montados por pedido, mudando o servidor, o índice e a maior parte dos testes de `/chat`.

- **Esboço da implementação (2026-12-15)**: `primary.withRetry({ stopAfterAttempt: 2 }).withFallbacks([backup.withRetry(…)])`,
  testado com o react real e o principal em 503. **(medido)** literal: falha antes de chamar qualquer modelo, com "must define
  bindTools method". **(medido)** montado dentro de `bindTools`: responde, mas tenta o principal de novo em cada chamada (4
  tentativas nele em 2 chamadas, 3,4 s) e conta 6 em `llmCalls`, em vez de 2. O usuário confirmou o `fetch`; do esboço, ficaram as
  2 tentativas também na reserva.

## R2. Repetições escondidas

- **Decision**: o `ChatOpenAI` sai da fábrica com `maxRetries: 0` e sem o `timeout` do SDK. As únicas tentativas são as do
  `fetch` resiliente, e o prazo de cada tentativa (60 s, o de hoje) é dele.
- **Rationale**: **(medido)** com a configuração atual, um 503 gera **7 chamadas HTTP em 100 s** (repetições do LangChain com
  espera crescente), e um 429 não é repetido. É o que consumiu os 10 s do roteador no teste T025 da 013. Com `maxRetries: 0`,
  cada erro gera 1 chamada. O `timeout` do SDK valeria para o `fetch` inteiro, somando as tentativas; o prazo precisa ser por
  tentativa para FR-005. O prazo cobre também a leitura do corpo, que o `fetch` resiliente lê inteiro antes de devolver: um
  provedor pode mandar os cabeçalhos cedo e travar depois. O cliente não usa streaming, então nada muda para quem chama.
- **(medido)** sem o `timeout` do SDK, o `signal` da chamada (do pedido, do roteador) continua chegando ao `fetch`, e o abort
  externo interrompe em seguida (82 ms num prazo de 80 ms).
- **Alternatives considered**: manter as repetições do LangChain e acrescentar a reserva por cima (rejeitado: FR-006, e 100 s
  por chamada).

## R3. O que é repetido e o que vai para a reserva

- **Decision**: decidido pela função pura `classifyAttempt`, a partir da resposta HTTP ou do erro do `fetch`:

| Resultado da tentativa no principal | Próximo passo | `failure` |
|---|---|---|
| 2xx | devolve a resposta | — |
| 408, 429, 5xx | nova tentativa no principal (até 2 no total); depois, reserva | `HTTP <status>` |
| erro de rede (o `fetch` lança, sem abort) | igual ao anterior | o `failureType` do erro (ex.: `TypeError`) |
| prazo da tentativa (60 s) | reserva, sem nova tentativa | `TIMEOUT` |
| outros 4xx (400, 401, 403, 404, 422) | reserva, sem nova tentativa | `HTTP <status>` |
| `signal` da chamada abortado | relança o motivo, sem nenhuma tentativa nova | — |

  A reserva segue a mesma tabela, com até 2 tentativas; no lugar de "reserva", o pedido esgota. Entre duas tentativas no mesmo
  modelo, uma espera de 500 ms (injetada), interrompida pelo `signal`.
- **Rationale**: **(medido)** o erro que chega ao código depois do `ChatOpenAI` é uma classe do SDK (`InternalServerError`,
  `RateLimitError`, `AuthenticationError`, `NotFoundError`, `APIConnectionError`), com o `status` quando houver, e um erro
  lançado pelo `fetch` chega como `APIConnectionError` com o original em `cause`. Decidir no `fetch`, pelo status HTTP, é mais
  simples e não depende dessas classes. O tipo `HTTP <status>` não traz texto do provedor.
- **Alternatives considered**: repetir também 4xx (rejeitado: chave e modelo inválidos não melhoram com nova tentativa);
  ir direto para a reserva no 429 (rejeitado: limite de taxa por minuto costuma passar em segundos).

## R4. Estado do pedido: a sessão de modelo

- **Decision**: o estado de cada pedido (`ModelSession`: se já trocou para a reserva, se esgotou, a etapa atual, a troca, o
  último modelo que respondeu) vive num `AsyncLocalStorage` do módulo de resiliência. `runProductionGraph` abre a sessão em
  volta do grafo, por meio de `ModelSessions` injetado no `GraphContext`, e o `fetch` resiliente a lê. Fora de uma sessão
  (aprendizado depois da resposta, arena, benches), cada chamada tem uma sessão própria, descartada no fim.
- **Rationale**: **(medido)** o estado aberto antes de `strategy.run` foi visto pelo `fetch` em todas as chamadas do react
  (que roda num grafo do LangGraph próprio) e da reflexão. As estratégias, o roteador e o resumo não mudam, e cada pedido
  concorrente tem o seu estado. O grafo recebe a sessão como argumento (`ModelSessions.run(fn)`), não pela variável global:
  os testes do grafo e do servidor injetam uma sessão falsa, sem `ChatOpenAI`.
- **Alternatives considered**: passar a sessão pelas opções de cada chamada (rejeitado: exige mudar todas as estratégias, como
  em R1); estado global no módulo (rejeitado: pedidos concorrentes se misturariam).

## R5. Onde o evento de troca aparece no trace

- **Decision**: cada nó do grafo marca a sua etapa na sessão ao começar (`contexto`, `roteador`, a rota). A troca guarda a etapa
  em que aconteceu. `attributeNodes` põe o evento `fallback` como o primeiro evento da seção dessa etapa: no `contexto`, antes do
  `summarize`; no `roteador`, antes do `route`; numa rota, antes do primeiro evento da estratégia.
- **Rationale**: a sessão sabe a etapa, mas não a posição exata dentro da estratégia, que monta o próprio trace. O início da
  seção é estável e basta para dizer onde a troca aconteceu (FR-008), e a ordem `contexto → roteador → rota → resposta` continua.
- **Alternatives considered**: um evento por chamada, na posição exata (rejeitado: exigiria mudar as estratégias, e a
  clarificação já reduz a troca a uma por pedido).

## R6. 503 e a lista de ferramentas

- **Decision**: no nó `resposta`, se a sessão esgotou e a estratégia terminou com `stoppedBy: "error"`, o grafo lança
  `ModelUnavailableError`, com os modelos tentados e os nomes das ferramentas executadas (os eventos `observation` do trace da
  estratégia, na ordem). O servidor o traduz em 503 `MODEL_UNAVAILABLE`. Como hoje no 504, nada é gravado, e o refletor não é
  disparado (ele só roda no `finish` de uma resposta 200).
- **Rationale**: as estratégias já transformam a falha do modelo em `stoppedBy: "error"`; quem sabe que foi falta de modelo é a
  sessão. Um erro de ferramenta, com a sessão intacta, continua dando a resposta parcial de hoje. Depois de esgotada, a sessão
  recusa toda chamada sem ir à rede: o roteador cai na rota padrão (013), e a estratégia termina em seguida.
- **Alternatives considered**: reconhecer o erro pelo texto de `RunResult.error` (rejeitado: frágil, e o texto vem do provedor);
  devolver 503 já na primeira falha esgotada, de dentro do `fetch` (rejeitado: o resumo e o roteador têm tratamento próprio, e
  a lista de ferramentas só existe no fim da estratégia).

## R7. Modelo usado e configuração

- **Decision**: `metrics.modelUsed` é o último modelo que respondeu na sessão; sem nenhuma resposta (estratégia falsa nos
  testes), o principal. A reserva vem de `OPENROUTER_MODEL_FALLBACK`, validada com o mesmo formato de `OPENROUTER_MODEL` e
  diferente dele; vazia, sem reserva. Só o servidor (`src/index.ts`) passa a reserva à fábrica; a arena e os benches chamam
  `createModel(config)` como hoje, sem reserva (FR-017).
- **Rationale**: com a troca valendo até o fim do pedido, o último modelo que respondeu é o da resposta final. A validação na
  carga do ambiente segue a 012 (código 2 na subida).

## R8. Log

- **Decision**: duas linhas no stderr, pelo `log` injetado no `fetch` resiliente, só com ids de modelo, etapa e tipo:
  `[ops-pilot] modelo: <principal> falhou (<tipo>) em <etapa>; usando a reserva <reserva>` e
  `[ops-pilot] modelo: nenhum modelo respondeu (<tipo>) em <etapa>`. O 503 não gera outra linha.
- **Rationale**: o motivo e a etapa bastam para notar quedas frequentes (US4); o texto do provedor pode repetir o pedido (009,
  R3).

## R9. Compatibilidade e custo

- **Decision**: com o principal saudável, o corpo enviado não muda (as mudanças de R2 não aparecem no corpo); a referência da
  013 (6 pedidos com `strategy`) é repetida antes e depois, como em T001/T016 da 013, comparando texto, chamadas e trace. Os
  testes com custo (modelo real) ficam para tarefas com confirmação: um pedido com uma reserva real e um principal inexistente
  (404, que vai direto para a reserva) mostra a troca com 2 chamadas.

## Riscos

- O OpenRouter pode devolver 200 com um corpo de erro quando o provedor do modelo falha depois de aceitar o pedido. Esse caso
  não troca de modelo e segue o tratamento de hoje (resposta parcial). Fica registrado para uma medição com o modelo real.
- Limite de cota diário da conta (429 por cota, e não por minuto) vale para os dois modelos: as tentativas gastam pedidos e
  terminam em 503.
- O `AsyncLocalStorage` acompanha promessas e timers. Uma biblioteca que perca o contexto faria a chamada cair numa sessão
  própria: o pedido continuaria funcionando, mas sem a troca valer até o fim. Os testes do servidor verificam a sessão no
  caminho completo, com o `ChatOpenAI` real e um `fetch` falso.
