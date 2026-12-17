# Contract: grafo de produção do `/chat`

> **Mudado na 015**: `GraphContext` ganha `onProgress`, opcional, que recebe de cada nó o que ele concluiu, e `log`, para a falha do
> recall. A estratégia roda fora do contexto do LangGraph deste grafo: dentro dele, o `signal` dela era trocado, e a chamada ao
> modelo em curso num 504 continuava até o fim ([research R12](../../015-request-trace/research.md)).

`src/graph/production-graph.ts`. Entrada única: `runChat(input, context)`, em `src/agents/conversation.ts`, que monta o grafo,
invoca e devolve o `ChatResult`. Modelo de dados em [data-model.md](../data-model.md).

```text
START → contexto → roteador ─┬─ react ────────────┐
                              ├─ plan-and-execute ─┼─→ resposta → END
                              └─ reflection ───────┘
```

> **Mudado na 014**: cada pedido roda dentro de uma sessão de modelo (`GraphContext.sessions`), e cada nó marca nela a sua
> etapa. A `resposta` lança `ModelUnavailableError` se a estratégia ficou sem modelo, antes de gravar:
> [model-resilience.md](../../014-model-fallback/contracts/model-resilience.md).

## Nós

| Nó | Faz | Não faz |
|---|---|---|
| `contexto` | carrega a conversa (404 antes de qualquer chamada), refaz o resumo e busca os fatos em paralelo, chama `buildContext` uma vez | nada novo: é o começo do `runChat` de hoje |
| `roteador` | com `override`, registra `source: "client"`; sem, chama o roteador ([router.md](./router.md)) com o texto montado | executar ferramentas; lançar por falha do modelo |
| um por rota | cria a estratégia com `resolveRoute` e chama `run(texto, { callbacks: [medidor], signal })` | ver `node`, rota ou trace do `/chat` |
| `resposta` | confere o sinal, grava a troca, monta métricas e trace com `node` | gravar se o sinal abortou |

## Regras

1. O grafo é invocado só com o `signal` do pedido. Medidor e contador vão explicitamente em cada chamada ao modelo.
2. O texto que a estratégia recebe é o mesmo de hoje, byte a byte, com ou sem roteador.
3. A troca só é gravada depois de uma execução concluída dentro do prazo. Prazo ou desconexão em qualquer nó: o motivo do sinal
   é lançado, e nada é gravado.
4. `metrics.llmCalls` = chamadas do roteador (0 ou 1) + as da estratégia. `metrics.latencyMs` = tempo do roteador + o da
   estratégia. O resumo fica fora, como na 011.
5. `attributeNodes` (pura) dá o `node` de cada evento, como no [data-model.md](../data-model.md).

## Casos de teste

- Ordem dos nós e do trace com e sem resumo; exatamente um `route`; todo evento com `node`; o último `answer` em `resposta`.
- Cada rota leva ao seu nó; `reflection` com `reflect: true` passa pelo crítico uma vez.
- Override: nenhuma chamada ao roteador; texto e chamadas iguais aos de antes da feature (estratégias reais e `ScriptedModel`).
- Falha do roteador: rota `react`, resposta normal.
- Prazo durante o roteador e durante a estratégia: nada gravado, erro de prazo.
- Estratégia que termina por limite ou erro: resposta parcial, com `route` no trace.
- Medidor: soma das fontes igual ao corpo enviado nas chamadas do roteador e da estratégia; resumo fora das métricas.
