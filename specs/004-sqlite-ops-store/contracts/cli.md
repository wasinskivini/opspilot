# Contract: CLI e servidor (delta)

Altera [001/contracts/cli.md](../../001-reasoning-core/contracts/cli.md) e a seção "Servidor" de
[003/contracts/http-chat.md](../../003-chat-http-endpoint/contracts/http-chat.md). O resto
(saída da arena, exit codes 0/1, `POST /chat`) não muda.

## `--store` (servidor e arena)

| Valor | Base | Padrão |
|---|---|---|
| `sqlite` | arquivo em `OPSPILOT_DB` (padrão `./data/opspilot.db`) | **sim** |
| `memory` | seed em memória, descartável | não |

`json` e `mysql` deixam de existir: `--store json` é erro de uso (exit `2`), com a mensagem
`--store: valor inválido "json". Válidos: sqlite, memory`.

## `npm run dev -- [--store sqlite|memory]`

- Antes de escutar, valida flags, `OPENROUTER_*`, `PORT`, `HOST`, `OPSPILOT_DB` e abre a base.
- Base nova ou vazia: recebe o seed na abertura; não é preciso rodar `npm run seed`.
- Base inacessível ou incompatível: mensagem no `stderr` com o caminho e o problema, exit `2`.
- No ar: `OpsPilot ouvindo em http://HOST:PORT (store: sqlite (data/opspilot.db))`.
- A base não volta ao seed entre pedidos nem entre reinícios. Encerrar (SIGINT/SIGTERM) fecha a
  base.

## `npm run arena -- [--store sqlite|memory] …`

Cada estratégia parte do mesmo estado inicial:
- `sqlite`: `snapshot()` no início; `restore(snapshot)` antes de cada estratégia. O que a última
  estratégia gravar fica na base. Cabeçalho: `store: sqlite (data/opspilot.db)`.
- `memory`: um store novo por estratégia, nada é gravado.

## `npm run seed`

Sem flags. Abre a base de `OPSPILOT_DB` e aplica o seed (`reset()`): apaga os incidentes e
restaura serviços, alertas e runbooks. Idempotente.

| Exit | Quando | Saída |
|---|---|---|
| `0` | seed aplicado | `seed ok: 5 services, 6 alerts (3 firing, 3 resolved), 3 runbooks` e `base: data/opspilot.db` |
| `2` | flag ou argumento (qualquer um) | `seed falhou: flag desconhecida "--store". O seed não aceita flags; use OPSPILOT_DB para escolher a base` |
| `2` | base inacessível ou incompatível | `seed falhou: <mensagem do StoreUnavailableError>` |

## `npm run bench`

Sem mudança: store em memória, seed novo por execução.

## Variáveis de ambiente

| Variável | Uso | Obrigatória |
|---|---|---|
| `OPENROUTER_API_KEY` | chave do OpenRouter | servidor e arena |
| `OPENROUTER_MODEL` | id `provedor/modelo` | não: vazio usa `openai/gpt-4o-mini` |
| `OPSPILOT_DB` | **nova**. caminho da base SQLite, ou `:memory:` | não: vazio usa `./data/opspilot.db` |
| `PORT`, `HOST` | servidor HTTP | não: `3000`, `127.0.0.1` |

`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` e `DB_NAME` saem.
