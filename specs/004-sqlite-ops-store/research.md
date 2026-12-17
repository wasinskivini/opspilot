# Research: Persistência real de operações (SQLite)

**Feature**: `004-sqlite-ops-store` | **Date**: 2026-12-02

Mesma stack das features 001 a 003: Node 22.23, TypeScript 7.0, `zod` 4.6.7, `@langchain/core`
1.5.1, `@langchain/langgraph` 1.7.5, `express` 5.3.0. **Nenhuma dependência nova**: o SQLite vem
embutido no Node (`node:sqlite`). **Saem** `sequelize` e `mysql2` (Clarifications Q1).

As verificações abaixo rodaram localmente, sem rede, num script no scratchpad contra o Node
instalado (22.23.4, SQLite 3.53.4).

## R1. `node:sqlite` no Node 22.23

- **Decision**: usar `DatabaseSync` de `node:sqlite`, sem flag de linha de comando.
- **Verificado**:
  - importa sem `--experimental-sqlite`; emite um único `ExperimentalWarning` na saída de erro;
  - tipos em `@types/node` 22.20 (`sqlite.d.ts`), inclusive `DatabaseSyncOptions.timeout`;
  - chaves estrangeiras vêm ligadas por padrão (`PRAGMA foreign_keys` = 1);
  - tabelas `STRICT` e restrições `CHECK` funcionam;
  - erros chegam como `code: "ERR_SQLITE_ERROR"` com `errcode` numérico do SQLite.
- **Rationale**: é o que a constituição 2.0.0 exige; uma API síncrona simplifica a concorrência
  (R6).
- **Alternatives considered**: `better-sqlite3` (dependência nativa externa, proibida pela
  constituição); manter o JSON (sem garantias na base, rejeitado na Clarification Q1).

## R2. Forma do store: classe `SqliteOpsStore` com DDL no construtor

> **Ajustado em R14** (referência do usuário no `/speckit-implement`): o construtor recebe o caminho.

- **Decision**: `src/store/sqlite-ops-store.ts` exporta a classe `SqliteOpsStore implements
  OpsStore`:
  - `constructor(db: DatabaseSync, { now })` cria as tabelas (`CREATE TABLE IF NOT EXISTS`),
    confere a estrutura (R5) e aplica o seed se a base estiver vazia (R8);
  - `static open(path, { now })` resolve o caminho, cria a pasta, abre o `DatabaseSync` e chama o
    construtor, traduzindo qualquer falha para `StoreUnavailableError` (R9);
  - `close()` fecha a conexão.
- **Rationale**: segue o pedido ("SqliteOpsStore … DDL independente no constructor"). Receber o
  `DatabaseSync` pronto é injeção de dependência (constituição VI): o teste abre um
  `:memory:`, passa ao construtor e usa a mesma conexão para gravações diretas que provam os
  `CHECK` (FR-026). Os outros stores do projeto são fábricas; a classe aqui é pedido explícito.
- **Alternatives considered**: construtor recebendo só `path` (o teste de `CHECK` não teria como
  falar com a mesma base `:memory:`); fábrica `createSqliteOpsStore` (diverge do nome pedido).

## R3. Consultas: só prepared statements, SQL sempre literal

> **Ajustado em R14**: DDL e controle de transação (constantes, sem valores) via `exec`.

- **Decision**: toda instrução — DDL, `PRAGMA`, `BEGIN`/`COMMIT`/`ROLLBACK`, leitura e escrita —
  passa por `db.prepare(<literal>)`. Valores só entram como parâmetros (`?`). Nenhum `db.exec`,
  nenhum template literal com `${…}` e nenhuma concatenação em texto de SQL.
- **Rationale**: FR-005 e a linha "Banco" da constituição. A regra fica verificável por busca no
  arquivo e por teste com texto hostil (SC-004). `pragma_table_info(?)` aceita o nome da tabela
  como parâmetro (verificado), então nem a verificação de estrutura concatena.
- **Consequência**: as listas dos `CHECK` são escritas à mão no DDL (`'critical','high',…`), em
  vez de geradas a partir dos enums zod. Um teste garante que as duas listas batem: cada valor do
  enum é aceito pela base e um valor de fora é recusado (R11).
- **Alternatives considered**: gerar o DDL a partir de `Severity.options` (concatenação, mesmo que
  de constantes; viola a regra literal do pedido).

## R4. Esquema das tabelas

- **Decision**: 4 tabelas `STRICT`, colunas `snake_case`, datas em `TEXT` ISO 8601 (o mesmo
  formato do domínio). Detalhes em [data-model.md](./data-model.md#esquema-sqlite).
  - `CHECK` em todo domínio fechado: `services.tier`, `alerts.severity`, `alerts.status`,
    `incidents.severity`, `incidents.status`;
  - `CHECK` de coerência do incidente: aberto ⇒ `resolved_at` e `summary` nulos; resolvido ⇒
    `resolved_at` preenchido;
  - chaves estrangeiras de `alerts`, `incidents` e `runbooks` para `services(name)`.
- **Rationale**: espelha os tipos do domínio (FR-004, Key Entities). `STRICT` recusa tipo errado
  (ex.: número num campo de texto). A coerência aberto/resolvido é a regra de
  `resolveIncidentRecord`, agora também garantida pela base.
- **Alternatives considered**: datas como inteiro (epoch); exigiria conversão e o domínio já usa
  ISO. Sem chaves estrangeiras: o domínio já confere o serviço, mas a base aceitaria gravação
  direta inconsistente.

## R5. Base com estrutura incompatível

- **Decision**: depois do `CREATE TABLE IF NOT EXISTS`, o construtor lê as colunas de cada
  tabela com `SELECT name FROM pragma_table_info(?)` e compara com as esperadas. Diferença →
  `StoreUnavailableError` com a mensagem "base SQLite em <caminho> tem estrutura incompatível
  (tabela <t>); apague o arquivo para recriá-la".
- **Rationale**: `CREATE TABLE IF NOT EXISTS` não detecta tabela antiga com outras colunas; sem a
  conferência, o erro só apareceria na primeira consulta, no meio de uma execução do agente.
  Migração está fora do escopo (spec, Edge Cases).
- **Alternatives considered**: `PRAGMA user_version` como versão do esquema (não protege contra
  uma base criada à mão com as mesmas tabelas e colunas diferentes).

## R6. Concorrência e atomicidade

- **Decision**:
  - os métodos do store são `async` (contrato), mas o corpo é síncrono: com `DatabaseSync`, cada
    operação roda inteira antes de outra começar no mesmo processo. Chamadas paralelas do
    `ToolNode` são serializadas pelo próprio event loop, sem a fila que o JSON precisava;
  - operações com mais de uma instrução (`openIncident`, `restore`, `reset`) rodam entre
    `BEGIN IMMEDIATE` e `COMMIT`, com `ROLLBACK` em erro;
  - `DatabaseSync` aberto com `timeout: 5000`: outro processo com a base travada espera até 5 s em
    vez de falhar na hora.
- **Rationale**: FR-008 (atômico) e o teste de contrato "aberturas concorrentes". `IMMEDIATE`
  pega o lock de escrita antes de ler o próximo número `INC-`, então dois processos não geram o
  mesmo id.
- **Alternatives considered**: modo WAL (melhora leitura concorrente entre processos, mas cria os
  arquivos `-wal` e `-shm` e não é necessário no uso de um processo por vez).

## R7. Contrato `Store` → `OpsStore`

- **Decision**: `src/store/store.ts` renomeia a interface para `OpsStore` e a amplia:
  - `listServices()` devolve `Service` com `tier`;
  - `listIncidents(status?)`: filtro opcional, como `listAlerts`;
  - `resolveIncident(id, summary?)`;
  - `getRunbook(service)`: `ServiceNotFoundError` | `RunbookNotFoundError`;
  - `reset()`: aplica o seed (Clarification Q2).

  Detalhes em [contracts/ops-store.md](./contracts/ops-store.md). `close()` fica só no
  `SqliteOpsStore`: quem compõe conhece o tipo concreto.
- **Rationale**: "a interface OpsStore existente" do pedido é o `Store` de hoje (spec,
  Assumptions). Manter `reset()` (e não criar `seed()`) evita renomear chamadas na arena, no bench
  e nos testes; o significado é o mesmo.
- **Alternatives considered**: `listIncidents` com `"all"` no contrato (o `"all"` é da ferramenta;
  no contrato, ausente = todos, como em `listAlerts`).

## R8. Seed: fonte, carga automática e reset

- **Decision**:
  - a fonte sai de `data/seed.json` e vira um literal em `src/store/seed-data.ts`, validado com
    zod na carga (`Seed.parse`, com os tamanhos fixos 5/6/0/3). `data/seed.json` é apagado;
  - os runbooks são texto em pt-BR escrito em template literals (multilinha legível);
  - `SqliteOpsStore` aplica o seed no construtor quando `services` está vazia (FR-010a); base com
    dados nunca é tocada na abertura;
  - `reset()` = `restore(seedDataset())`: apaga incidentes, alertas, runbooks e serviços, nessa
    ordem (chaves estrangeiras), e insere o seed, numa transação. Sem incidentes, a sequência
    `INC-` recomeça em 001, porque o próximo número vem de `MAX` sobre a tabela.
- **Rationale**: `data/` inteira vai para o `.gitignore` (FR-024); se o seed ficasse lá, um clone
  novo quebraria na carga. Em TypeScript o seed é tipado e os runbooks ficam legíveis.
- **Alternatives considered**: `src/store/seed.json` (runbooks com `\n` ficam ilegíveis);
  `data/*` com `!data/seed.json` (contraria o pedido literal "data/ no .gitignore").

## R9. Erros de abertura → `StoreUnavailableError`

- **Decision**: o construtor do `SqliteOpsStore` (R14) captura erros do `mkdir`, do `DatabaseSync` e do
  construtor e os traduz pelo `errcode` (verificado no probe):

  | Situação | `errcode` | Mensagem |
  |---|---|---|
  | arquivo não é base SQLite | 26 (`SQLITE_NOTADB`) | `<caminho> não é uma base SQLite (apague o arquivo para recriá-la)` |
  | pasta, pasta inexistente ou sem permissão | 14 (`SQLITE_CANTOPEN`) | `não foi possível abrir a base em <caminho> (confira o caminho e as permissões)` |
  | base travada por outro processo | 5 (`SQLITE_BUSY`) | `base em <caminho> ocupada por outro processo` |
  | estrutura incompatível | — (R5) | ver R5 |
  | `mkdir` falhou | — | `não foi possível criar a pasta de <caminho>` |

  O caminho aparece relativo à pasta atual (`displayPath`, que sai de `json.ts` para
  `src/store/paths.ts`). As bordas (servidor, arena, seed) já traduzem `StoreUnavailableError`
  para exit 2 antes de escutar ou chamar o modelo.
- **Rationale**: FR-006. Um arquivo que não é base só falha no primeiro comando, não ao abrir
  (verificado); por isso o construtor fica dentro do mesmo `try`.
- **Alternatives considered**: deixar o erro do SQLite subir (stack trace na cara do usuário).

## R10. `OPSPILOT_DB`

- **Decision**: `loadStoreEnv(env)` em `src/config/env.ts`, com zod: string aparada; ausente ou
  vazia → `./data/opspilot.db`; `:memory:` passa direto. Caminho relativo é resolvido pelo SQLite
  a partir da pasta atual (os scripts `npm` rodam na raiz). A pasta pai é criada com
  `mkdir -p` (exceto em `:memory:`). `.env.example` ganha a linha comentada.
- **Rationale**: FR-002 e constituição III (ambiente validado na borda).
- **Alternatives considered**: caminho relativo à raiz do projeto via `import.meta.url` (como o
  `data/db.json` fazia); o pedido fixou `./data/opspilot.db`, que é relativo à pasta atual.

## R11. Ferramentas e as 6 regras

- **Decision**: `src/agents/tools.ts` passa a ter 6 ferramentas, todas com a mesma estrutura de
  descrição: "<o que faz>. Use quando <…>. Não use para <…> (use <outra>)". Detalhes em
  [contracts/tools.md](./contracts/tools.md).
  - `list_incidents`: `status` enum `open|resolved|all`, padrão `open`;
  - `consultar_runbook`: `service` string descrita (não é enum: os serviços são dados da base, não
    um domínio fixo no código);
  - `resolve_incident`: ganha `summary` opcional;
  - `list_services`: devolve `{ name, tier }`.

  Um teste percorre o catálogo e confere as 6 regras de cada ferramenta: nome em snake_case;
  descrição com "Use quando" e "Não use"; todo campo com descrição; e `status`, `severity` e
  `tier` como `ZodEnum`.
- **Rationale**: FR-017 a FR-020a e SC-005. Checagem automática impede que uma ferramenta nova
  volte a nascer sem "quando não usar".
- **Alternatives considered**: checklist só manual (regride sem ninguém perceber).

## R12. Composição, remoções e ajustes

- **Decision**:
  - `STORE_KINDS = ["sqlite", "memory"]` em `arena.ts` (já importado por `index.ts`); padrão
    `sqlite`;
  - no servidor: `new SqliteOpsStore(loadStoreEnv(env).dbPath)`, fechado no shutdown;
  - na arena: `snapshot()` no início e `restore(snapshot)` antes de cada estratégia (FR-022), a
    mesma garantia que o JSON dava;
  - `npm run seed` não aceita flags; abre a base de `OPSPILOT_DB`, chama `reset()` e imprime
    contagens e caminho;
  - o bench não muda (memória);
  - saem: `json.ts`, `json.test.ts`, `mysql.ts`, `mysql.test.ts`, `models.ts`, `data/seed.json`,
    `docker-compose.yml`, `loadDbEnv`/`DbConfig` e seus testes, `DB_*` do `.env.example`, e as
    dependências `sequelize` e `mysql2` (`npm uninstall`);
  - `.gitignore`: `data/` substitui `data/db.json` e `data/*.tmp`;
  - `CLAUDE.md`: comandos, ambiente e stack atualizados (FR-025).
- **Rationale**: Clarification Q1 e constituição 2.0.0. Snapshot/restore reaproveita o formato
  `Dataset` (agora com runbooks), então `reset()` é só `restore(seed)`.
- **Alternatives considered**: na arena, uma transação por estratégia com `ROLLBACK` no fim (as
  escritas das ferramentas teriam de ficar na mesma transação aberta durante chamadas ao modelo,
  e o resultado da última estratégia não ficaria gravado, ao contrário de hoje).

## R13. Testes

- **Decision**:
  - `src/store/sqlite-ops-store.test.ts`:
    - a suíte de contrato com `new SqliteOpsStore(":memory:", { now })`;
    - testes próprios: seed automático e idempotência; `CHECK` (gravação direta recusada, 5
      campos); coerência aberto/resolvido; chaves estrangeiras; texto hostil; estrutura
      incompatível; erros de abertura; snapshot/restore;
    - persistência entre reaberturas num arquivo em `os.tmpdir()`, apagado no fim;
  - a suíte de contrato (`store-contract.ts`) ganha os casos novos: filtro de incidentes,
    runbooks, `summary` e `tier`. Roda contra memória e SQLite;
  - `tools.test.ts` passa para SQLite `:memory:` (`beforeEach` cria a base nova) e ganha os
    testes das ferramentas novas e das 6 regras;
  - os testes das estratégias (react, plan-and-execute, reflection, index, arena) e do bench
    continuam no store em memória, porque testam orquestração e não a base.
- **Rationale**: FR-026 a FR-029 e constituição V (testes sem tocar a base de desenvolvimento).
- **Alternatives considered**: migrar todos os testes para SQLite (mais lento e sem ganho: o
  contrato já garante paridade).

## R14. Ajustes do `/speckit-implement` (referência do usuário, 2026-12-02)

O usuário trouxe uma referência de implementação (imagem + trecho de `listIncidents`). Adotado:

- **Construtor com caminho**: `constructor(path = <OPSPILOT_DB validada>, { now })`. O padrão vem
  de `loadStoreEnv(process.env)` (zod, constituição III); as raízes de composição passam o caminho
  explícito. O construtor cria a pasta, abre o `DatabaseSync` (`timeout: 5000`), roda o DDL,
  confere a estrutura, aplica o seed se a base estiver vazia e traduz falhas para
  `StoreUnavailableError` (tabela de R9). Substitui o `static open` de R2.
- **`_db` público (somente leitura)**: os testes fazem gravações diretas na mesma base `:memory:`
  por `store._db`, o que substitui a injeção do `DatabaseSync` de R2.
- **`exec` para SQL constante sem valores**: o DDL (uma constante) e `BEGIN IMMEDIATE`/`COMMIT`/
  `ROLLBACK`. Toda instrução com valor é `prepare` com parâmetros. Nenhum texto SQL tem `${…}` nem
  concatenação (o teste-guarda confere).
- **`IncidentFilter = "open" | "resolved" | "all"`** no contrato: `listIncidents(filter = "all")`.
  Um SQL literal por caso (com e sem `WHERE status = ?`), escolhido pelo filtro.
- **Contrato em `src/store/ops-store.ts`** (antes `store.ts`), com `OpsStore`, `IncidentFilter` e
  `StoreUnavailableError`.

Não adotado, com motivo:

- Valores de domínio da referência (`severity IN ('sev1','sev2','sev3')`, `status` com
  `mitigated`, `service_id`, `created_at DATETIME DEFAULT CURRENT_TIMESTAMP`): a spec manda espelhar
  o domínio atual (`critical|high|medium|low`, `open|resolved`, `service`, `opened_at` do relógio
  injetado, constituição VI); `DATETIME` não existe em tabela `STRICT`.
- `${where}` no texto do SQL e `as Incident[]` sobre linhas cruas: violam "Sem SQL concatenado"
  (pedido e constituição 2.0.0) e devolveriam colunas `snake_case` sem validação. O padrão
  "prepared statement + retorno tipado" foi mantido com mapeamento linha → entidade validado por
  zod.
- Assinaturas síncronas: o contrato `OpsStore` é assíncrono (as ferramentas e o bench já usam
  `await`); os métodos do SQLite são `async` sobre chamadas síncronas.
