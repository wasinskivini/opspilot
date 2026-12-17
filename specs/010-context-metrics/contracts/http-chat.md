# Contract: `POST /chat` com medição de contexto (delta da 009)

Altera [009/http-chat.md](../../009-learning-reflector/contracts/http-chat.md). O que não aparece aqui continua
valendo. O pedido e os corpos de erro não mudam.

Estendido por [011/http-chat.md](../../011-history-summary/contracts/http-chat.md): o resumo do histórico conta em `contextBreakdown.history`, e a chamada que
o faz fica fora destas métricas.

## Resposta 200

`metrics` ganha dois campos, sempre presentes:

```json
{
  "metrics": {
    "llmCalls": 2,
    "latencyMs": 2140.5,
    "historyMessages": 2,
    "promptTokens": 3912,
    "contextBreakdown": {
      "instructions": 366,
      "tools": 2881,
      "history": 310,
      "memories": 0,
      "message": 24,
      "execution": 190
    }
  }
}
```

| Campo | Significado |
|---|---|
| `promptTokens` | **real**: tokens de entrada informados pelo provedor, somados em todas as chamadas respondidas. `null` se alguma não informou ou se nenhuma foi respondida |
| `contextBreakdown` | **estimativa**: 1 token a cada 4 caracteres, por fonte, nas mesmas chamadas |

## Garantias

1. Os dois cobrem as mesmas chamadas, inclusive as da reflexão. Conteúdo reenviado conta de novo.
2. O aprendizado depois da resposta e o cálculo das memórias não entram.
3. `contextBreakdown` não é ajustado para bater com `promptTokens`. Em português, tende a ficar abaixo.
4. `promptTokens` nunca é preenchido com a estimativa.
5. Só números: nenhum texto da pessoa, das memórias ou das ferramentas.
6. Uma chamada que falhou conta em `llmCalls` e não conta aqui.

Para ver o tamanho médio de uma chamada, divida por `llmCalls`.
