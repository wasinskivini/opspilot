# Contract: roteador

> **Mudado na 015**: `log` recebe um acontecimento (`router.failed`), e não mais uma linha. As linhas de texto
> descritas aqui são as do padrão, `textLog`, usado pela arena e pelos benches; o servidor escreve JSON: [015/logging.md](../../015-request-trace/contracts/logging.md).

`src/graph/router.ts`. Decisões em [research.md](../research.md), R3.

```ts
interface Router {
  /** Nunca lança por falha do modelo: devolve a rota padrão. Lança só o motivo de `signal`, se ele abortar. */
  route(text: string, options: { callbacks?: BaseCallbackHandler[]; signal?: AbortSignal }): Promise<RoutingResult>;
}
// RoutingResult = RouteDecision (data-model.md) + { llmCalls: 0 | 1; latencyMs: number }
createRouter({ model, routes, timeoutMs = ROUTER_TIMEOUT_MS, log = stderr, now = performance.now }): Router
// lança UnknownStrategyError na criação se `routes` não tiver a rota padrão
routerPrompt(routes): string   // pura
routerOutput(routes)           // schema zod { route: enum dos nomes de `routes`, reason: string }
```

## Chamada ao modelo

`model.withStructuredOutput(routerOutput(routes), { name: "route", method: "functionCalling" })`, com:

- **sistema**: `routerPrompt(routes)`;
- **usuário**: o texto montado pelo `buildContext`, sem mudança.

`routerPrompt(ROUTES)`:

```text
Você é o roteador do OpsPilot, copiloto de plantão que gerencia alertas e incidentes de produção. Escolha a estratégia que vai
atender a mensagem atual do plantonista. Use o resumo, a conversa anterior e os fatos só para entender a que ela se refere.
Não responda à mensagem nem execute nada.

| rota | quando usar |
|---|---|
| react | consultas e ações simples, com uma ou poucas ferramentas: listar ou contar alertas e incidentes, ver o status de um provedor, abrir ou resolver um incidente, perguntas de acompanhamento |
| plan-and-execute | pedidos com várias etapas ou vários itens que dependem uns dos outros: abrir incidentes para vários alertas, comparar serviços, seguir um runbook passo a passo |
| reflection | só quando o plantonista pede para conferir ou confirmar antes de agir ou de reportar: checar se o que foi aberto ou resolvido está certo, números que vão para um relatório |

Responda com a rota, exatamente um dos nomes da tabela, e o motivo em uma frase curta, em português. Na dúvida, use react.
```

As linhas da tabela vêm de `when`, na ordem do catálogo, e "Na dúvida, use" traz `DEFAULT_ROUTE`.

## Resultado

| Situação | `route` | `source` | `failure` | `llmCalls` | stderr |
|---|---|---|---|---|---|
| saída válida | a escolhida | `router` | — | 1 | nada |
| erro do modelo | `react` | `fallback` | `failureType(erro)` | 1 | `[ops-pilot] roteador: falhou (<tipo>)` |
| mais de 10 s | `react` | `fallback` | `TIMEOUT` | 1 | idem |
| rota fora da lista, motivo vazio, formato inválido | `react` | `fallback` | o tipo do erro de validação | 1 | idem |
| `signal` abortado | — | — | — | — | nada: lança o motivo |

O motivo é aparado e cortado em 200 caracteres. Nenhum texto do modelo ou da conversa vai para o stderr.

## Casos de teste

`routerPrompt`: tabela na ordem do catálogo, uma linha por rota, rota padrão no fim. `route`: cada rota válida; motivo longo
cortado; cada linha da tabela de resultado; `callbacks` repassados (o medidor vê a chamada); sinal abortado antes e durante.
Medição com `fakeOpenAi`: a soma das fontes é igual ao corpo enviado.
