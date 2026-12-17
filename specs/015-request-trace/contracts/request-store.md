# Contract: `RequestStore`

> **Mudado na 016**: `listSince(from)` lista os pedidos da janela para as estatísticas, e `requests` ganha um índice em `started_at`:
> [contrato](../../016-request-stats/contracts/http.md).

`src/store/request-store.ts` (contrato) e `src/store/sqlite-request-store.ts`. Campos em [data-model.md](../data-model.md).

```ts
interface RequestStore {
  /** Guarda o pedido e os eventos numa transação. @throws se o id já existir ou a base falhar; nada fica gravado */
  save(record: RequestRecord): Promise<void>;
  /** Eventos na ordem de `seq`. @throws RequestNotFoundError */
  load(id: string): Promise<RequestRecord>;
}
```

- `SqliteRequestStore(path)`: abre pelo `openSqlite`, com conexão própria e `close()`. Cria só as suas tabelas; uma base anterior à
  015 as ganha na abertura, sem tocar nas demais.
- Só prepared statements com valores. `RequestRecord` é validado com zod ao gravar e ao ler.
- Nunca altera nem apaga um registro. `npm run seed` não toca nas duas tabelas.

## Casos de teste

Gravar e ler de volta, com todos os campos e com os opcionais ausentes; ordem com mais de 10 eventos; texto com aspas, quebras de
linha e emoji; reabrir o arquivo; base da 014 aberta sem perder nada; id repetido recusado sem alterar o primeiro; falha num
evento do meio sem deixar o pedido gravado; id inexistente; desfecho incoerente recusado (`failed` sem código, `client_closed` com
status); só SQL constante.
