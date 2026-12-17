# Contract: `POST /chat` com orçamento de contexto (delta da 011)

Altera [011/http-chat.md](../../011-history-summary/contracts/http-chat.md). O que não aparece aqui continua valendo. O pedido e
os corpos de erro não mudam.

## Resposta 200

`metrics` ganha um campo, sempre presente:

```json
{ "contextCuts": { "messages": 4, "memories": 1, "summary": false } }
```

| Campo | Significado |
|---|---|
| `messages` | mensagens da conversa cortadas por orçamento, no todo ou em parte |
| `memories` | fatos lembrados que ficaram de fora |
| `summary` | o resumo ficou de fora, por teto zero |

## Garantias

1. As mensagens recentes e os fatos ficam, cada um, dentro do seu teto ([configuration.md](./configuration.md)). O resumo, guardado
   dentro do teto do resumo, e a mensagem atual vão inteiros.
2. Os cortes valem só para o pedido. Nada guardado é apagado, e a mensagem cortada entra no próximo resumo.
3. **Muda a garantia 1 da 011**: uma mensagem ainda não resumida pode ficar fora do pedido. `contextCuts.messages` diz quantas.
4. `historyMessages` conta o que foi enviado, e `contextBreakdown` mede o texto já cortado, com rótulos e regras. Por isso, a
   fonte `history` pode passar da soma dos tetos, e cada fonte é somada em todas as chamadas do pedido.
5. O evento `summarize` traz o resumo como foi guardado, mesmo que o teto zero o deixe fora do pedido.
6. `contextCuts` só tem números e um booleano.

A garantia 1 da [010](../../010-context-metrics/contracts/http-chat.md) não muda.
