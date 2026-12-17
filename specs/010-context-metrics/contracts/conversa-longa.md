# Contract: `conversa-longa.sh`

```text
npm run conversa-longa -- [turnos] [url]
src/scripts/conversa-longa.sh [turnos] [url]
```

| Argumento | Padrão | Regra |
|---|---|---|
| `turnos` | `8` | inteiro de 1 a 99 |
| `url` | `http://127.0.0.1:3000` | endereço do servidor, sem `/chat` |

Precisa de `curl` e `jq`, e do servidor no ar (`npm run dev`). Não lê `.env`.

**Custo**: cada turno faz uma ou mais chamadas ao modelo configurado no servidor. A conversa padrão gasta de 16 a 24
dos 50 pedidos diários da cota gratuita do OpenRouter.

**Mudado na 013**: o script não envia `strategy`, então cada turno tem uma chamada a mais, a do roteador, contada em
`llmCalls`. A conversa padrão passa a gastar de 24 a 32 pedidos.

## Comportamento

1. Envia as mensagens, fixas e só de consulta, sem `userId`. O primeiro turno começa uma conversa, e os seguintes a
   continuam. Com mais turnos que mensagens, a lista recomeça.
2. Imprime o cabeçalho e uma linha por turno, assim que a resposta chega:

```text
turno  promptTokens  estimativa  llmCalls  historyMessages
    1          3912        3771         2                0
    2             -        3980         2                2
```

`estimativa` é a soma de `contextBreakdown`. `-` quer dizer que o provedor não informou o uso.

## Saída

| Código | Quando |
|---|---|
| 0 | todos os turnos respondidos, inclusive com resposta parcial por limite de iterações |
| 1 | servidor fora do ar, resposta de erro, resposta que não é a do `/chat`, ou execução que terminou por falha do modelo |
| 2 | argumento inválido, ou falta `curl` ou `jq` |

Nos códigos 1 e 2, o motivo vai para o stderr. No 1, com o número do turno, e as linhas já impressas ficam.

## Casos de teste

Com um servidor HTTP falso local: 8 turnos por padrão, com o mesmo `conversationId` do segundo em diante; nenhum
`userId` nos corpos; número de turnos e url trocados; valor nulo vira `-`; erro no 3º turno para ali com código 1;
resposta parcial por falha para com código 1, e por limite, não; resposta que não é JSON; porta fechada; `turnos`
inválido (`0`, `abc`, `100`); `PATH` sem `jq`.
