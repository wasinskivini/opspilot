# Contract: fábrica do modelo e `fetch` resiliente

> **Mudado na 015**: `log` recebe um acontecimento (`model.fallback` e `model.unavailable`), e não mais uma linha. As linhas de texto
> descritas aqui são as do padrão, `textLog`, usado pela arena e pelos benches; o servidor escreve JSON: [015/logging.md](../../015-request-trace/contracts/logging.md).

`src/agents/model.ts` e `src/agents/model-resilience.ts`. Decisões em [research.md](../research.md), R1 a R4 e R8. Tipos em
[data-model.md](../data-model.md).

```ts
// model.ts: continua o único lugar que instancia um modelo
createModel(config: OpenRouterConfig, options?: ModelOptions): ChatOpenAI
createModels(config: OpenRouterConfig, options?: ModelOptions): { model: ChatOpenAI; sessions: ModelSessions }   // o servidor usa esta
interface ModelOptions { reserve?: string; fetch?; sleep?; log?; timeoutMs? }

// model-resilience.ts
classifyAttempt({ status } | { timedOut: true } | { error }): { outcome: "ok" } | { outcome: "retry" | "switch"; failure: string } // pura
createModelSessions({ primary, reserve? }): ModelSessionStore
resilientFetch({ sessions, fetch?, sleep?, log?, timeoutMs? }): typeof fetch
interface ModelSessions { run<T>(run: (session: ModelSession) => Promise<T>): Promise<T> }
interface ModelSessionStore extends ModelSessions { current(): ModelSession }   // a do pedido, ou uma nova para esta chamada
```

- `createModel(config)` sem `reserve` é o que a arena e os benches usam: novas tentativas no principal, sem reserva.
- O `ChatOpenAI` sai com `maxRetries: 0` e sem `timeout` do SDK; `temperature: 0` e `baseURL` como hoje.
- `fetch`, `sleep`, `log` e o relógio do prazo são injetados; os padrões são o `fetch` global, `setTimeout`, o stderr e
  `ATTEMPT_TIMEOUT_MS`.

## Uma chamada (`resilientFetch`)

1. Lê a sessão do pedido; sem sessão, cria uma só para esta chamada.
2. `active === "none"`: falha na hora, sem rede.
3. `active === "primary"`: até `MODEL_ATTEMPTS` tentativas, com `RETRY_WAIT_MS` entre elas, seguindo `classifyAttempt`
   (research R3). Uma resposta 2xx grava `lastModel` e é devolvida como veio.
4. Sem resposta do principal: com reserva, grava `switched` (etapa, modelos, `failure`, tentativas), escreve a linha de troca e
   passa a `reserve`; sem reserva, passa a `none`, escreve a linha de esgotamento e falha.
5. `active === "reserve"`: a mesma regra do passo 3, com o mesmo corpo, trocando só `model`. 2xx: grava `lastModel` e devolve.
   Senão, passa a `none`, escreve a linha de esgotamento e falha.
6. Antes de cada tentativa e durante a espera: `signal` abortado relança o motivo, sem nova tentativa e sem linha no log.

Ao falhar, a última resposta HTTP é devolvida ao SDK, que a transforma no erro de hoje; sem resposta (rede, prazo), o erro é
lançado. Cada etapa continua com o seu tratamento.

## Log

```text
[ops-pilot] modelo: openai/gpt-4o-mini falhou (HTTP 503) em roteador; usando a reserva anthropic/claude-haiku
[ops-pilot] modelo: nenhum modelo respondeu (HTTP 503) em react
```

Só ids de modelo, etapa e tipo. Nunca o corpo do pedido ou da resposta. Fora de um pedido, a etapa é `chamada avulsa`.

## No grafo (`src/graph/production-graph.ts`)

- `runProductionGraph` roda o grafo dentro de `sessions.run`; cada nó marca `session.stage` ao começar.
- `resposta`: `session.active === "none"` e `stoppedBy === "error"` → `ModelUnavailableError(session.tried, ferramentas)`;
  senão, `metrics.modelUsed = session.lastModel ?? session.primary` e o evento `fallback`, se houver, entra pelo
  `attributeNodes`.

## Casos de teste

- `classifyAttempt`: 200, 201, 408, 429, 500, 502, 503, 400, 401, 403, 404, 422, erro de rede e prazo.
- `resilientFetch` com `fetch` falso, `sleep` registrado e log capturado: principal ok na 1ª; falha passageira e ok na 2ª (uma
  espera de 500 ms, sem reserva); 503 duas vezes e reserva ok; 404 e reserva ok sem 2ª tentativa; prazo e reserva ok sem 2ª
  tentativa, inclusive com os cabeçalhos recebidos e o corpo travado; reserva falhando uma vez e ok na 2ª; sem reserva e 503 duas vezes (esgota); reserva falhando (esgota); depois da troca, a chamada seguinte vai direto à
  reserva; depois de esgotar, falha sem rede; abort antes, durante a tentativa e durante a espera (relança, sem log); o corpo da
  reserva igual ao do principal salvo `model`; sessões concorrentes não se misturam; sem sessão, cada chamada recomeça.
- Com o `ChatOpenAI` real e o `fetch` falso: um 503 gera exatamente `MODEL_ATTEMPTS` pedidos HTTP no principal (e não 7).
- Grafo e servidor: com a sessão falsa e com o `ChatOpenAI` real sobre `fetch` falso.
