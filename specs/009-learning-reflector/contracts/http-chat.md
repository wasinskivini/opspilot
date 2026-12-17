# Contract: `POST /chat` com aprendizado (delta da 008)

Altera [008/http-chat.md](../../008-semantic-memory/contracts/http-chat.md). O que não aparece aqui continua
valendo. Pedido, resposta e erros têm o mesmo formato.

## O que muda

1. **Aprendizado automático**: depois de uma resposta 200 a um pedido com `userId`, a mensagem é analisada e, se
   tiver um fato durável, ele é guardado para essa pessoa. A resposta não espera nem informa o resultado.
2. **Ferramentas**: `remember` e `forget` saem. Com `userId`, o agente tem só `forget_preference`, que aparece no
   `trace`.

## Garantias

1. Sem `userId`, nada é analisado, e nenhuma chamada extra é feita.
2. 4xx, 500, 504 e desconexão antes da resposta não geram aprendizado. Resposta parcial com 200 gera.
3. O fato vale a partir do primeiro pedido depois do fim do aprendizado, normalmente em poucos segundos.
4. Falha no aprendizado não muda a resposta, os próximos pedidos nem o servidor. Não há nova tentativa.
5. **Custo**: uma chamada curta a mais ao modelo por resposta 200 com `userId`. Ela não entra em `metrics`.
6. No encerramento do servidor, aprendizados em curso têm até 5 s para terminar.
