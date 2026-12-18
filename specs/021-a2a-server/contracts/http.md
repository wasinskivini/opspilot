# Contrato: delta do HTTP (015 e 016) e do registro dos pedidos

Mudanças só aditivas. O `/chat` e os seus erros não mudam (FR-020).

## `GET /requests/:id` (015)

O corpo ganha um campo:

| Campo | Tipo | Valor |
|---|---|---|
| `client` | string \| null | O nome do cliente A2A que fez a tarefa; `null` num pedido do `/chat` |

O `messageId` não sai aqui, porque é do cliente e não ajuda a ler o pedido. Continua sem autenticação, como hoje. A tela
(`web/`) lê só o que usa e não muda.

## `GET /stats` (016)

O corpo ganha dois grupos, com o mesmo `Summary` dos outros:

```json
{
  "byChannel": [
    { "channel": "chat", "total": 12, "errors": 0, "…": "…" },
    { "channel": "a2a", "total": 5, "errors": 1, "…": "…" }
  ],
  "byClient": [
    { "client": "deploy", "total": 4, "…": "…" },
    { "client": "orquestrador", "total": 1, "…": "…" }
  ]
}
```

- `byChannel` traz sempre os dois canais, nesta ordem, mesmo com `total: 0`.
- `byClient` traz só os clientes com pedidos na janela, do maior `total` para o menor e, no empate, pelo nome.

## Registro (`RequestStore`, contrato da 015)

- `RequestRecord` ganha `client` e `messageId` (data-model).
- A tabela `request_origins` é nova. A `requests` não muda, e uma base existente abre sem ser apagada.
- Os métodos novos são `loadFor`, `findByMessage` e `ownsContext`. `listSince` passa a trazer `client`.

Casos de teste do store, com SQLite `:memory:`:

1. Grava e lê um pedido do `/chat`: `client` e `messageId` vêm `null`, e `request_origins` fica vazia.
2. Grava e lê um pedido do A2A, numa transação só. Se `request_origins` falhar, nada fica gravado.
3. A mesma `(client, message_id)` duas vezes: o segundo `save` lança e não grava nada.
4. `loadFor` com outro cliente, ou com um pedido do `/chat`, lança `RequestNotFoundError`.
5. `ownsContext` é `true` só para o cliente que tem pedido naquela conversa.
6. Uma base criada antes desta feature (sem `request_origins`) abre e ganha a tabela, sem perder os pedidos.
