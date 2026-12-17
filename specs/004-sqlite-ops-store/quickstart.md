# Quickstart: validar a persistência em SQLite

Roteiro de ponta a ponta. Contratos em [contracts/ops-store.md](./contracts/ops-store.md),
[contracts/tools.md](./contracts/tools.md) e [contracts/cli.md](./contracts/cli.md); esquema e
tipos em [data-model.md](./data-model.md).

## Pré-requisitos

- `npm install` (já sem `sequelize` e `mysql2`).
- `.env` preenchido pelo usuário a partir do `.env.example`: `OPENROUTER_API_KEY` para os
  passos 4 e 5. `OPSPILOT_DB` é opcional.
- Node 22.23 ou mais novo na linha 22. O aviso `ExperimentalWarning: SQLite is an experimental
  feature` no `stderr` é esperado.

## 1. Gates (sem rede, sem tocar `data/`)

```bash
ls data/ 2>/dev/null; npm run typecheck && npm test; ls data/ 2>/dev/null
```

**Esperado**: tudo verde; a listagem de `data/` igual antes e depois (SC-007). Os testes cobrem:
- a suíte de contrato contra memória e SQLite `:memory:`, com os casos novos (tier, filtro de
  incidentes, `summary`, runbooks, reset idempotente);
- `sqlite-ops-store.test.ts`: seed automático, `CHECK` recusando valor inválido nos 5 campos,
  coerência aberto/resolvido, chaves estrangeiras, texto hostil, estrutura incompatível, erros de
  abertura, snapshot/restore e persistência entre reaberturas (arquivo temporário);
- `tools.test.ts` sobre SQLite `:memory:`: as 6 ferramentas e as 6 regras de cada uma;
- `--store sqlite|memory` no servidor e na arena; o seed sem flags.

Confira também a regra de SQL (FR-005, research R14). O `exec` só aparece com SQL constante (o
`SCHEMA` e `BEGIN IMMEDIATE`/`COMMIT`/`ROLLBACK`), e a segunda busca não deve achar nada:

```bash
grep -n '\.exec(' src/store/sqlite-ops-store.ts
grep -nE '(prepare|exec|sql)\(`[^`]*\$\{' src/store/sqlite-ops-store.ts
```

## 2. Seed e idempotência

```bash
OPSPILOT_DB=/tmp/opspilot-qs.db npm run seed
OPSPILOT_DB=/tmp/opspilot-qs.db npm run seed
npm run seed -- --store json
```

**Esperado**: as duas primeiras imprimem `seed ok: 5 services, 6 alerts (3 firing, 3 resolved),
3 runbooks` e `base: /tmp/opspilot-qs.db`, exit `0`. A terceira sai com exit `2` dizendo que o
seed não aceita flags.

## 3. Restrições na própria base

Com a base do passo 2, tente gravar fora da aplicação (pelo `sqlite3` do sistema, se houver, ou
por um script `node` de uma linha com `node:sqlite`):

```sql
INSERT INTO services (name, tier) VALUES ('x', 'gold');
UPDATE alerts SET status = 'open' WHERE id = 'ALT-001';
INSERT INTO incidents (id, title, service, severity, status, opened_at)
  VALUES ('INC-900', 'x', 'auth', 'sev1', 'open', '2026-12-02T00:00:00.000Z');
INSERT INTO incidents (id, title, service, severity, status, opened_at)
  VALUES ('INC-901', 'x', 'auth', 'low', 'resolved', '2026-12-02T00:00:00.000Z');
```

**Esperado**: as quatro falham com `CHECK constraint failed` (a última pela coerência:
`resolved` sem `resolved_at`) e nada muda. Apague a base no fim: `rm /tmp/opspilot-qs.db`.

## 4. Persistência pelo servidor (precisa da chave do OpenRouter)

```bash
rm -f data/opspilot.db
npm run dev
```

**Esperado**: sobe sem `npm run seed`, com `store: sqlite (data/opspilot.db)` na linha de
inicialização, e `data/opspilot.db` passa a existir.

Em outro terminal:

```bash
curl -s localhost:3000/chat -H 'content-type: application/json' \
  -d '{"message":"Abra um incidente sev2 para payments: taxa de erro 5xx alta"}'
```

Pare o servidor (Ctrl+C), suba de novo e pergunte:

```bash
curl -s localhost:3000/chat -H 'content-type: application/json' \
  -d '{"message":"Quais incidentes estão abertos?"}'
```

**Esperado**: o trace mostra `list_incidents` e a resposta cita o INC-001 de `payments` aberto
antes do reinício (SC-001).

## 5. Runbook e resolução com resumo (arena)

```bash
npm run arena -- --strategies react,plan-and-execute \
  "Como eu trato o problema do payments? Depois resolva o INC-001 com um resumo do que foi feito."
```

**Esperado**: nas duas estratégias o trace mostra `consultar_runbook {"service":"payments"}` e
`resolve_incident` com `summary` (SC-006, verificação manual). As duas partem do mesmo estado: a
segunda estratégia também encontra o INC-001 aberto. Em seguida:

```bash
npm run arena -- --strategies react "Qual o runbook do search?"
```

**Esperado**: observação com `RUNBOOK_NOT_FOUND` listando `auth, checkout-api, payments`, e a
execução termina com resposta (sem quebra).

## 6. Erros de abertura

```bash
echo "texto" > /tmp/nao-e-base.db
OPSPILOT_DB=/tmp/nao-e-base.db npm run seed; echo "exit=$?"
OPSPILOT_DB=/tmp npm run seed; echo "exit=$?"
npm run dev -- --store json; echo "exit=$?"
rm /tmp/nao-e-base.db
```

**Esperado**: exit `2` nos três casos, sem stack trace:
- "não é uma base SQLite";
- "não foi possível abrir a base em /tmp";
- `--store: valor inválido "json". Válidos: sqlite, memory`.

## 7. Bench reproduzível

```bash
npm run bench
```

**Esperado**: mesma tabela de acertos por cenário que antes da feature (SC-007) e `data/` sem
alteração.

## 8. Repositório

```bash
git check-ignore -v data/opspilot.db
ls docker-compose.yml src/store/json.ts src/store/mysql.ts data/seed.json 2>&1 | grep -c "No such file"
grep -nE 'mysql|sequelize|DB_HOST|db\.json' CLAUDE.md .env.example package.json
```

**Esperado**: `data/opspilot.db` ignorado pela regra `data/` do `.gitignore`; os 4 arquivos não
existem (contagem `4`); nenhuma menção restante a MySQL, Sequelize, `DB_*` ou `db.json`.
