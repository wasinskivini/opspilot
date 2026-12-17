# Contract: `POST /chat` com resumo do histórico (delta da 010)

Altera [010/http-chat.md](../../010-context-metrics/contracts/http-chat.md) e o limite de 12 mensagens de
[007/http-chat.md](../../007-persistent-conversation/contracts/http-chat.md). O que não aparece aqui continua valendo. O
pedido e os corpos de erro não mudam.

Mudado por [012/http-chat.md](../../012-context-budget/contracts/http-chat.md): há um teto por seção, `metrics` ganha `contextCuts`, `historyMessages` conta o
que foi enviado depois dos cortes, e a garantia 1 deixa de valer para as mensagens cortadas por orçamento.

Mudado por [013/http-chat.md](../../013-unified-graph/contracts/http-chat.md): o evento `summarize` ganha `node: "contexto"` e
continua o primeiro do trace; logo depois dele vem o evento `route`.

## Resposta 200

Quando o resumo foi refeito neste pedido, o `trace` começa com:

```json
{
  "type": "summarize",
  "messages": 8,
  "summary": "Decisão: rollback do checkout-api antes de reabrir o tráfego. Pendente: Marina falar com pagamentos sobre o ALT-001.",
  "promptTokens": 812
}
```

| Campo | Significado |
|---|---|
| `messages` | quantas mensagens entraram neste resumo, de 1 a 40. Na prática, 8 ou mais |
| `summary` | o texto que acompanhou este pedido |
| `promptTokens` | entrada informada pelo provedor para a chamada do resumo, ou `null` |

`metrics.historyMessages` é o número de mensagens que foram por inteiro, de 0 a 16. As cobertas pelo resumo não contam.

## Garantias

1. Sem falhas, toda mensagem gravada da conversa está no resumo ou vai por inteiro. Com mais de 16 pendentes, vão as 16
   mais recentes, e as demais entram nos próximos resumos.
2. As 8 mensagens mais recentes nunca são resumidas.
3. No máximo uma chamada de resumo por pedido, e só com 8 ou mais mensagens pendentes: em geral, a cada 4 turnos, a partir
   do 9º.
4. Falha, demora acima de 15 s ou resultado vazio não muda o status: o evento não aparece, o resumo anterior continua
   valendo, e o próximo pedido tenta de novo.
5. O resumo conta em `contextBreakdown.history`. A chamada que o faz não entra em `llmCalls`, `latencyMs`, `promptTokens`
   nem `contextBreakdown`.
6. O resumo sobrevive ao reinício do servidor e não é compartilhado entre conversas.
7. Em dois pedidos simultâneos da mesma conversa, cada evento mostra o resumo que o seu pedido usou; guardado fica o que
   cobre mais mensagens.
8. As mensagens originais continuam na base.

Quem lê o `trace` deve aceitar o tipo novo.
