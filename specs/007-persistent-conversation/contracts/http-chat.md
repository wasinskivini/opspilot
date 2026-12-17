# Contract: `POST /chat` com conversa (delta da 003)

Altera [003/http-chat.md](../../003-chat-http-endpoint/contracts/http-chat.md). O que não aparece aqui
continua valendo. Tipos em [data-model.md](../data-model.md).

Estendido por [008/http-chat.md](../../008-semantic-memory/contracts/http-chat.md): `userId` e memória.

Mudado por [011/http-chat.md](../../011-history-summary/contracts/http-chat.md): o limite de 12 mensagens deu lugar ao resumo do começo da conversa, e
`historyMessages` vai de 0 a 16.

## Pedido

```json
{ "message": "Agora resolva ele", "conversationId": "5b0c8f0e-6f0e-4a53-9d0c-0f1f4d6f7a21" }
```

| Campo | Obrigatório | Regras |
|---|---|---|
| `conversationId` | não | texto; aparado; não vazio. Ausente = conversa nova |

O id é opaco: use o valor devolvido pelo servidor, sem interpretar o formato.

## 200: execução terminou

```json
{
  "conversationId": "5b0c8f0e-6f0e-4a53-9d0c-0f1f4d6f7a21",
  "answer": "INC-001 resolvido.",
  "trace": ["…"],
  "metrics": { "llmCalls": 2, "latencyMs": 1834.2, "historyMessages": 2 },
  "stoppedBy": "answer"
}
```

- `conversationId`: sempre presente; o novo, ou o mesmo do pedido (aparado).
- `metrics.historyMessages`: sempre presente; mensagens anteriores que a execução recebeu, 0 a 12.
- `trace`: só os eventos desta execução.

## 400: casos novos

| Causa | `issues` |
|---|---|
| `conversationId` `null` ou não texto | `{ path: "conversationId", message: "deve ser texto (id devolvido por uma resposta anterior)" }` |
| `conversationId` vazio ou só espaços | `{ path: "conversationId", message: "não pode ser vazio" }` |

## 404: conversa inexistente

```json
{
  "error": {
    "code": "CONVERSATION_NOT_FOUND",
    "message": "Conversa 'abc' não existe. Envie sem conversationId para começar outra.",
    "conversationId": "abc"
  }
}
```

A rota inexistente continua com o código `NOT_FOUND`.

## Ordem das checagens

400/413 (corpo) → 422 (estratégia) → 404 (conversa) → execução.

## Garantias

Substitui a garantia 7 da 003 ("Pedidos independentes"). As demais continuam.

1. **Rejeição não deixa rastro**: 400, 404, 413 e 422 não executam estratégia, não chamam o modelo e
   não gravam nada.
2. **A troca é gravada antes da resposta**: um 200 garante que a pergunta e a resposta estão na
   conversa, e que o próximo pedido com esse id as recebe.
3. **Falha não altera a conversa**: 504, 500 ou desconexão durante a execução não gravam mensagem nem
   criam conversa. Ações já feitas pelas ferramentas permanecem.
4. **Isolamento**: a execução recebe só mensagens da própria conversa.
5. **Pedidos simultâneos na mesma conversa**: cada um usa o histórico do momento em que começou. As
   trocas são gravadas inteiras, na ordem em que terminam.
6. **Persistência**: com `--store sqlite` (padrão), as conversas sobrevivem ao reinício; com
   `--store memory`, são descartadas. `npm run seed` não as apaga.
7. **Compatibilidade**: quem não envia `conversationId` continua funcionando. A resposta só ganha
   `conversationId` e `metrics.historyMessages`.
