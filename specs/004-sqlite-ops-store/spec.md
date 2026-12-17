# Feature Specification: Persistência real de operações (SQLite)

**Feature Branch**: `004-sqlite-ops-store`

**Created**: 2026-12-02

**Status**: Draft

**Input**: User description: "Persistencia real de operações: -SqliteOpsStore (src/store/sqlite-ops-store) implementa a interface OpsStore existente via node:sqlite (DatabaseSync); caminho em OPSPILOT_DB (default ./data/opspilot.db); \":memory:\" nos testes -4 tabelas - services, alerts, incidents, runbooks - espelhando os tipos atuais do dominio (incidentes ganha resolved_at e summary, anulaveis); DDL independente no constructor: CHECK em todo campo de dominio fechado (tier, severity, status) -seed idempotente = cenário Mercadinho do mock (5 serviços, 6 alertas: 3 firing, 3 resolved; runbooks de checkout/payments/auth) -prepared statements em toda query; Sem SQL concatenado -tools novas: list_incidents(status open | resolved | all, default open) e consultar_runbook (service) - descriçôes pelas 6 regras -composiçao injeta o SqliteOpsStore; mock in memory fica para testes e para o bench (cenarios possam ser reproduzidos) -data/ no .gitignore -revisar descriçoes de src/agents/tools.ts pelas 6 regras (dividida do open_incident: quando usar; .describe() em todo campo; enums) -testes \":memory:\" seed, abrir/listar/resolver, filtros e CHECKS; testes das tools existentes passam a rodar sobre \":memory:\""

## Clarifications

### Session 2026-12-02

- Q: Com o SQLite como base padrão, o que acontece com as bases JSON e MySQL, e quais valores
  `--store` aceita? → A: As duas saem do projeto. Servidor e arena aceitam
  `--store sqlite|memory` (padrão `sqlite`); o seed só trabalha com a base SQLite. Saem também as
  dependências e a configuração que só serviam a elas.
- Q: O que o seed idempotente faz com os incidentes, e uma base nova é semeada sozinha? → A: Uma
  base vazia recebe o seed na abertura, então o servidor sobe direto numa base nova. Aplicar o
  seed (`npm run seed`) volta a base ao estado inicial: apaga os incidentes e reinicia a
  sequência `INC-`. Idempotente = o resultado é sempre o mesmo.
- Q: Quem preenche o `summary` do incidente, e quando? → A: É o resumo da resolução:
  `resolve_incident` ganha `summary` opcional. Fica nulo enquanto o incidente está aberto e
  também quando a resolução não traz resumo.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Incidentes que sobrevivem ao reinício (Priority: P1)

O engenheiro de plantão abre e resolve incidentes pelo copiloto (servidor HTTP ou arena) e os
encontra do mesmo jeito depois de reiniciar o processo. A base passa a ser um arquivo SQLite cujo
caminho vem de `OPSPILOT_DB` (padrão `./data/opspilot.db`). A própria base recusa valores fora
dos domínios fechados (tier, severidade, status), e nenhum texto vindo do agente ou do usuário é
interpretado como comando da base.

**Why this priority**: é o motivo da feature. Hoje a base padrão é um arquivo JSON reescrito
inteiro a cada mudança, sem nenhuma garantia de domínio no armazenamento. Sem persistência
confiável, o histórico do plantão se perde.

**Independent Test**: abrir a base num arquivo temporário, abrir e resolver incidentes, fechar,
reabrir no mesmo arquivo e conferir que os incidentes voltam iguais. Os demais comportamentos
(seed, filtros, restrições) são conferidos numa base `:memory:`.

**Acceptance Scenarios**:

1. **Given** `OPSPILOT_DB` aponta para um arquivo que ainda não existe, **When** a base é aberta,
   **Then** o arquivo é criado (e a pasta, se faltar) com as quatro tabelas — serviços, alertas,
   incidentes e runbooks — e recebe o cenário Mercadinho, sem precisar de `npm run seed`.
2. **Given** o incidente INC-001 aberto pelo copiloto, **When** o servidor é reiniciado e o
   plantonista pergunta o que está aberto, **Then** INC-001 aparece com o mesmo título, serviço,
   severidade, status e data de abertura.
3. **Given** INC-001 resolvido com o resumo "Rollback do deploy 42" antes do reinício, **When** a
   base é reaberta, **Then** INC-001 continua `resolved`, com a data de resolução e o resumo
   preservados.
4. **Given** uma base existente com incidentes, **When** o servidor sobe de novo, **Then** nada é
   semeado por cima: incidentes, alertas e a sequência `INC-` ficam como estavam.
5. **Given** `OPSPILOT_DB` ausente ou vazia, **When** a base é aberta, **Then** ela fica em
   `./data/opspilot.db`.
6. **Given** `OPSPILOT_DB=":memory:"`, **When** a base é aberta, **Then** os dados ficam só em
   memória e nenhum arquivo é criado.
7. **Given** uma gravação direta na base (fora da aplicação) com tier, severidade ou status fora
   do domínio, **When** a gravação é tentada, **Then** a base a recusa e nada muda.
8. **Given** um título de incidente como `Checkout'; DROP TABLE incidents; --`, **When** o
   incidente é aberto e depois listado, **Then** o título volta exatamente como foi enviado e
   todas as tabelas continuam intactas.

---

### User Story 2 - Copiloto consulta incidentes e runbooks (Priority: P1)

O plantonista pergunta "o que está aberto?", "o que já foi resolvido?" ou "como eu trato o
problema do payments?". O copiloto responde com os incidentes do status pedido e com o runbook do
serviço, usando duas ferramentas novas: `list_incidents` e `consultar_runbook`.

**Why this priority**: sem elas o agente só cria e resolve incidentes, mas não enxerga o que já
existe nem o procedimento de cada serviço. São as primeiras capacidades que dependem da
persistência real.

**Independent Test**: com a base no seed e dois incidentes (um aberto, um resolvido), chamar as
ferramentas diretamente, sem modelo, e conferir o retorno de cada filtro e de cada caso de erro.

**Acceptance Scenarios**:

1. **Given** INC-001 aberto e INC-002 resolvido, **When** o agente chama `list_incidents` sem
   status, **Then** recebe só INC-001 (o padrão é `open`).
2. **Given** o mesmo estado, **When** o agente chama `list_incidents` com `resolved` e depois com
   `all`, **Then** recebe só INC-002 e depois INC-001 e INC-002, nessa ordem (pelo número).
3. **Given** nenhum incidente, **When** o agente chama `list_incidents`, **Then** recebe uma lista
   vazia, não um erro.
4. **Given** o seed, **When** o agente chama `consultar_runbook` para `checkout-api`, `payments`
   ou `auth`, **Then** recebe o runbook daquele serviço.
5. **Given** o seed, **When** o agente consulta o runbook de `search` (serviço que existe, sem
   runbook), **Then** recebe um erro de domínio `RUNBOOK_NOT_FOUND` que lista os serviços com
   runbook, e a execução do agente continua.
6. **Given** o seed, **When** o agente consulta o runbook de `checkout` (nome que não existe),
   **Then** recebe `SERVICE_NOT_FOUND` com os nomes existentes, para se corrigir no passo seguinte.
7. **Given** qualquer estado, **When** `list_incidents` recebe um status fora de
   `open | resolved | all`, **Then** a chamada é rejeitada pela validação da entrada.

---

### User Story 3 - Ferramentas descritas pelas 6 regras (Priority: P2)

Todas as ferramentas do agente — as quatro existentes e as duas novas — passam a seguir as
6 regras de descrição: (1) nome estável em snake_case; (2) a descrição diz o que a ferramenta faz;
(3) diz quando usar; (4) diz quando não usar; (5) todo campo de entrada tem descrição; (6) todo
campo de domínio fechado é uma enumeração.

**Why this priority**: o modelo escolhe a ferramenta pela descrição. Hoje nenhuma diz quando
*não* usar, e com seis ferramentas a chance de confundir `list_alerts` com `list_incidents`, ou
`open_incident` com `list_incidents`, cresce.

**Independent Test**: inspecionar o catálogo de ferramentas, sem modelo, e conferir as 6 regras
para cada uma.

**Acceptance Scenarios**:

1. **Given** o catálogo, **When** cada ferramenta é inspecionada, **Then** o nome é snake_case e
   igual ao de hoje para as quatro existentes (`list_alerts`, `list_services`, `open_incident`,
   `resolve_incident`).
2. **Given** o catálogo, **When** cada descrição é lida, **Then** ela diz o que a ferramenta faz,
   quando usar e quando não usar, apontando a ferramenta certa para o caso excluído (ex.:
   `list_alerts` não é para incidentes; use `list_incidents`).
3. **Given** o catálogo, **When** cada campo de entrada é inspecionado, **Then** todos têm
   descrição, e severidade e status são enumerações fechadas.

---

### User Story 4 - Testes e bench reproduzíveis sem tocar a base real (Priority: P3)

O desenvolvedor roda a suíte e o bench sem criar, ler ou alterar a base de desenvolvimento. Os
testes de store e de ferramentas rodam sobre SQLite `:memory:`; o bench continua no store em
memória, com o seed novo a cada execução, para que os cenários sejam reproduzidos.

**Why this priority**: protege as outras histórias de regressão e mantém o bench comparável com
as execuções anteriores, mas não entrega capacidade nova ao plantonista.

**Independent Test**: rodar `npm test` e `npm run bench` e conferir que nada em `data/` foi
criado ou modificado.

**Acceptance Scenarios**:

1. **Given** a suíte de contrato do store, **When** ela roda, **Then** o store em memória e o
   store SQLite (`:memory:`) passam exatamente nos mesmos testes.
2. **Given** os testes das ferramentas, **When** rodam, **Then** usam uma base SQLite `:memory:`
   recriada no seed a cada teste.
3. **Given** o bench, **When** roda, **Then** usa o store em memória e cada execução parte do seed.

---

### Edge Cases

- **Base inacessível**: `OPSPILOT_DB` aponta para um arquivo que não é uma base SQLite, para uma
  pasta, ou para um local sem permissão. O servidor, a arena e o seed não sobem: mostram uma
  mensagem que nomeia o caminho e o problema, sem stack trace, e saem com código 2 antes de
  escutar ou de chamar o modelo.
- **Base de estrutura incompatível** (ex.: tabela sem uma coluna esperada): a abertura falha com
  mensagem clara que orienta apagar o arquivo e semear de novo. Não há migração automática.
- **Aberturas em paralelo**: o agente pede várias ferramentas na mesma mensagem; incidentes
  abertos ao mesmo tempo recebem ids distintos e nenhuma gravação se perde.
- **Resolver duas vezes**: resolver um incidente já resolvido devolve
  `INCIDENT_ALREADY_RESOLVED` e não altera a data de resolução nem o resumo gravados.
- **Nome aproximado**: `consultar_runbook` e `open_incident` exigem o nome exato do serviço; não
  há busca aproximada. O erro lista os nomes válidos.
- **Texto hostil**: aspas, ponto e vírgula, `--` e comandos da base em qualquer campo de texto
  são gravados literalmente.
- **Interrupção no meio**: se o processo morrer durante uma gravação, a base reaberta tem a
  operação inteira ou nada dela, nunca metade.
- **Arena e servidor na mesma base**: a arena restaura o estado inicial da base antes de cada
  estratégia; rodá-la contra a mesma base do servidor em execução afeta os dados dele (mesmo
  comportamento da base JSON hoje). `--store memory` evita isso.
- **Seed com o servidor no ar**: `npm run seed` apaga os incidentes que o servidor em execução
  criou; o servidor passa a ver a base no estado inicial na próxima operação.

## Requirements *(mandatory)*

### Functional Requirements

**Base e configuração**

- **FR-001**: O sistema DEVE ter um store SQLite que implementa o contrato de store do domínio e
  tem o mesmo comportamento observável do store em memória (mesma ordenação, mesmos erros de
  domínio, mesmas mensagens).
- **FR-002**: O local da base DEVE vir de `OPSPILOT_DB`, validada na borda. Ausente ou vazia usa
  `./data/opspilot.db`; `:memory:` mantém tudo em memória sem criar arquivo. A pasta do arquivo é
  criada se não existir.
- **FR-003**: Abrir a base DEVE criar as quatro tabelas (serviços, alertas, incidentes, runbooks)
  quando não existirem, com definição própria do store SQLite, sem ferramenta externa de migração
  e sem depender de outro store.
- **FR-004**: Todo campo de domínio fechado DEVE ter uma restrição na própria base que recusa
  valores fora do domínio: tier do serviço; severidade e status do alerta; severidade e status
  do incidente.
- **FR-005**: Toda operação na base DEVE usar consulta parametrizada. Nenhum valor vindo de fora
  é concatenado ao texto da consulta.
- **FR-006**: Falhas ao abrir a base (arquivo inválido, sem permissão, estrutura incompatível)
  DEVEM virar o erro de base indisponível já existente, com o caminho na mensagem, e ser
  traduzidas na borda (código de saída 2, antes de escutar ou de chamar o modelo).
- **FR-007**: Incidentes abertos e resolvidos DEVEM persistir entre execuções do processo, com
  todos os campos.
- **FR-008**: Cada operação que grava DEVE ser atômica: ou grava tudo, ou nada.

**Seed (cenário Mercadinho)**

- **FR-009**: O seed DEVE ser o cenário Mercadinho: os 5 serviços e os 6 alertas do seed atual
  (mesmos ids, títulos, severidades, status e datas; 3 `firing`, 3 `resolved`), o tier de cada
  serviço e runbooks para `checkout-api`, `payments` e `auth`.
- **FR-010**: Aplicar o seed DEVE levar a base ao estado inicial do cenário: apaga os incidentes,
  restaura serviços, alertas e runbooks e reinicia a sequência `INC-`. É idempotente: aplicá-lo
  várias vezes dá sempre o mesmo conteúdo, sem duplicatas.
- **FR-010a**: Ao abrir uma base vazia (sem nenhum serviço), o store SQLite DEVE aplicar o seed.
  Uma base com dados nunca recebe o seed na abertura.
- **FR-011**: A fonte versionada do seed DEVE sair de `data/`, que passa a ser inteiramente
  ignorada pelo git. O store em memória e o store SQLite carregam o mesmo seed, validado na carga.
- **FR-012**: `npm run seed` DEVE aplicar o seed na base de `OPSPILOT_DB` e informar onde fica a
  base e quantos serviços, alertas (firing/resolved) e runbooks ela tem. O comando deixa de
  aceitar `--store`.

**Domínio**

- **FR-013**: Serviço DEVE ganhar `tier`, de domínio fechado (`critical | high | standard`).
- **FR-014**: Incidente DEVE ganhar `summary`, anulável: o resumo da resolução, informado
  opcionalmente ao resolver. Ao abrir, `summary` e a data de resolução (já existente) são nulos;
  resolver sem resumo deixa `summary` nulo.
- **FR-015**: O contrato de store DEVE permitir listar incidentes por status (`open`, `resolved`
  ou todos), ordenados pelo número do id.
- **FR-016**: O contrato de store DEVE permitir consultar o runbook de um serviço pelo nome exato.
  Serviço inexistente gera `ServiceNotFoundError`; serviço sem runbook gera um erro de domínio
  novo, `RunbookNotFoundError` (código `RUNBOOK_NOT_FOUND`), que lista os serviços com runbook.

**Ferramentas do agente**

- **FR-017**: O agente DEVE ter a ferramenta `list_incidents`, com `status` em
  `open | resolved | all` (padrão `open`), que devolve os incidentes daquele status.
- **FR-018**: O agente DEVE ter a ferramenta `consultar_runbook`, com `service`, que devolve o
  runbook do serviço. Erros de domínio voltam como resultado `{ error: { code, message } }`, sem
  interromper a execução, como nas ferramentas atuais.
- **FR-019**: As seis ferramentas DEVEM seguir as 6 regras (User Story 3). As quatro existentes
  mantêm o nome e revisam a descrição e a descrição dos campos; mudanças de entrada e saída são
  só as de FR-020 e FR-020a.
- **FR-020**: `list_services` DEVE devolver, além do nome exato, o tier de cada serviço, para o
  agente priorizar serviços críticos.
- **FR-020a**: `resolve_incident` DEVE aceitar `summary` opcional (texto de 1 a 2000 caracteres)
  e gravá-lo no incidente resolvido.

**Composição e repositório**

- **FR-021**: O servidor (`npm run dev`) e a arena DEVEM aceitar `--store sqlite|memory`, com
  `sqlite` como padrão. Qualquer outro valor (inclusive `json` e `mysql`) é erro de uso.
- **FR-021a**: As bases JSON e MySQL DEVEM sair do projeto, junto com o que só servia a elas:
  dependências de ORM e driver MySQL, o `docker-compose.yml` (só tem o serviço MySQL), as variáveis
  `DB_*` (do `.env.example` e da validação de ambiente) e a suíte opcional de testes MySQL.
- **FR-022**: Na arena com o store SQLite, cada estratégia DEVE partir do estado que a base tinha
  no início da execução da arena (mesma garantia de hoje).
- **FR-023**: O bench DEVE continuar no store em memória, com seed novo por execução.
- **FR-024**: `data/` DEVE estar no `.gitignore`.
- **FR-025**: `CLAUDE.md` e `.env.example` DEVEM refletir a nova base (`OPSPILOT_DB`, comandos,
  `--store sqlite|memory`) e deixar de citar JSON, MySQL, Sequelize, `DB_*` e Docker.

**Testes**

- **FR-026**: Testes do store SQLite DEVEM rodar sobre `:memory:` e cobrir: seed (conteúdo e
  idempotência), abrir/listar/resolver, filtros de alertas e de incidentes, runbooks e a recusa de
  cada restrição de domínio fechado. O teste de persistência entre reaberturas usa um arquivo
  temporário fora de `data/`, apagado ao final.
- **FR-027**: Os testes das ferramentas existentes e das novas DEVEM rodar sobre SQLite
  `:memory:`.
- **FR-028**: A suíte de contrato compartilhada DEVE rodar contra o store em memória e o store
  SQLite.
- **FR-029**: `npm run typecheck` e `npm test` DEVEM ficar verdes, sem rede.

### Key Entities

- **Service**: componente monitorado do Mercadinho. Nome (identificador, minúsculas, números e
  hífen) e tier (`critical | high | standard`).
- **Alert**: problema detectado num serviço. Id `ALT-NNN`, serviço, título, severidade
  (`critical | high | medium | low`), status (`firing | resolved`), data de disparo.
- **Incident**: resposta formal a um problema, aberta pelo agente. Id `INC-NNN`, título, serviço,
  severidade, status (`open | resolved`), data de abertura, data de resolução (anulável) e resumo
  (anulável).
- **Runbook**: procedimento operacional de um serviço, em texto. No máximo um por serviço; o seed
  traz os de `checkout-api`, `payments` e `auth`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% dos incidentes abertos ou resolvidos antes de um reinício aparecem depois dele
  com os mesmos dados.
- **SC-002**: Aplicar o seed 5 vezes seguidas, com incidentes abertos entre as aplicações, deixa a
  base com exatamente 5 serviços, 6 alertas (3 firing, 3 resolved), 3 runbooks e nenhum incidente.
- **SC-002a**: Numa pasta sem base, `npm run dev` sobe direto (sem `npm run seed`) e a primeira
  pergunta já enxerga os 6 alertas do cenário.
- **SC-003**: Cada um dos 5 campos de domínio fechado recusa um valor inválido gravado
  diretamente na base: 0 valores fora do domínio aceitos.
- **SC-004**: Textos com aspas, ponto e vírgula e comandos da base são devolvidos byte a byte
  iguais ao enviado, e as 4 tabelas continuam com o mesmo número de linhas de antes.
- **SC-005**: As 6 ferramentas cumprem as 6 regras: 36 de 36 verificações.
- **SC-006**: Na arena, perguntas como "quais incidentes estão abertos?" e "como trato o problema
  do payments?" levam o agente a `list_incidents` e `consultar_runbook`, respectivamente, nas
  estratégias `react` e `plan-and-execute` (verificação manual).
- **SC-007**: O bench dá o mesmo resultado por cenário que antes da feature, e nem o bench nem a
  suíte de testes criam ou alteram arquivos em `data/`.

## Assumptions

- A "interface OpsStore existente" é o contrato `Store` de hoje (`src/store/store.ts`): ele passa
  a se chamar `OpsStore` e ganha as operações novas (filtro de incidentes, runbook, resumo).
- O "cenário Mercadinho do mock" é o seed atual (`data/seed.json`): `checkout-api`, `payments`,
  `auth`, `search` e `notifications`, com ALT-001 a ALT-006. Os nomes não mudam: o cenário C2 do
  bench depende de `checkout-api` existir e de `catalog` não existir. Os runbooks "de checkout" são
  do serviço `checkout-api`.
- Tier é a criticidade do serviço para o negócio: `checkout-api` e `payments` são `critical`,
  `auth` é `high`, `search` e `notifications` são `standard`.
- A data de resolução já existe no domínio (`resolvedAt`); a novidade em incidentes é o `summary`.
- Runbook é texto livre em pt-BR, escrito no seed; não há ferramenta para criar ou editar
  runbooks nesta feature.
- Não há importação de dados da base JSON (`data/db.json`): a base de desenvolvimento é
  descartável e começa do seed. Um `data/db.json` antigo fica no disco, ignorado pelo git e pelo
  sistema.
- Caminhos relativos em `OPSPILOT_DB` são resolvidos a partir da pasta onde o comando roda (os
  scripts `npm` rodam na raiz do projeto).
- O runtime do projeto (Node 22.23) traz SQLite embutido, sem flag; ele emite um aviso de recurso
  experimental na saída de erro, o que é aceitável. Nenhuma dependência nova é necessária.
- O caso normal é um processo gravando por vez; acesso simultâneo de dois processos à mesma base
  conta só com o bloqueio da própria base.
- `consultar_runbook` mantém o nome pedido (em português), embora as demais ferramentas tenham
  nome em inglês; a regra 1 exige só snake_case estável.
