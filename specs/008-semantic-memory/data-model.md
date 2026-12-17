# Data Model: Memória semântica por usuário

Feature: [spec.md](./spec.md) · Decisões: [research.md](./research.md)

## Entidades

### Memory (`src/domain/schemas.ts`)

| Campo | Tipo | Regras |
|---|---|---|
| `id` | texto | `MEM-NNN` (`/^MEM-\d{3,}$/`), global, nunca reutilizado |
| `fact` | texto | `Fact`: aparado, 1 a 500 caracteres |
| `createdAt` | ISO 8601 UTC | data do texto em vigor: muda na substituição |

O `userId` e a representação não saem do store. `UserId`: texto aparado, 1 a 128 caracteres, comparação
exata.

`RecalledMemory` = `Memory` + `score` (similaridade com a mensagem).

```text
(nada) --remember, sem duplicata--> gravada --remember > 0,92--> mesmo id, texto e data novos
                                       └--forget--> apagada (o id não volta)
```

## Esquema SQLite

Na mesma base (`OPSPILOT_DB`), criado pelo `SqliteMemoryStore`:

```sql
CREATE TABLE IF NOT EXISTS memories (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL,
  fact       TEXT NOT NULL,
  embedding  BLOB NOT NULL CHECK (length(embedding) = 1536),
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS memories_by_user ON memories (user_id);
```

- `id` é inteiro na base e `MEM-NNN` fora dela; a conversão fica no store.
- `embedding`: 384 números de 32 bits, normalizados, na ordem de bytes da máquina.
- Colunas conferidas na abertura, como nas outras tabelas. Base anterior à feature ganha a tabela (FR-016).
- Trocar de modelo invalida os `embedding` gravados. A base não registra o modelo: as colunas são as pedidas.

## Constantes (`src/memory/memory-store.ts`)

| Nome | Valor | Comparação |
|---|---|---|
| `RECALL_LIMIT` | 3 | máximo |
| `RECALL_MIN_SCORE` | 0,3 | `>` |
| `DUPLICATE_SCORE` | 0,92 | `>` |

## Mudanças em tipos existentes

| Tipo | Arquivo | Mudança |
|---|---|---|
| `ChatRequest` | `src/http/schemas.ts` | `+ userId?`: `UserId` |
| `ChatInput` / `ChatContext` | `src/agents/conversation.ts` | `+ userId?` / `+ memories` |
| `ChatAppOptions` | `src/http/server.ts` | `+ memories: MemoryStore`, obrigatório |
| `OpenedStores` | `src/index.ts` | `+ memories` |
| `DomainError` | `src/domain/errors.ts` | `+ MemoryNotFoundError` (`MEMORY_NOT_FOUND`), `+ MemoryUnavailableError` (`MEMORY_UNAVAILABLE`) |

A resposta do `/chat` não muda.
