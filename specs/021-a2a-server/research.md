# Research: Ops-pilot como agente A2A

Fonte do protocolo: especificação em https://a2a-protocol.org/latest/specification/, lida em 2026-12-18 ("Latest Released
Version 1.0.0"; anteriores 0.3.0, 0.2.6 e 0.1.0). As seções lidas na íntegra foram 3, 4, 5.3, 8.2 e 9.3–9.4. Os pontos que
saíram só do resumo da página estão marcados com **(conferir)** e entram como tarefa de verificação antes do código.

## R1. Versão do protocolo e binding

**Decisão**: A2A **1.0**, só o binding **JSON-RPC 2.0** sobre HTTP. Todo pedido ao endpoint precisa do cabeçalho
`A2A-Version: 1.0` (ou do parâmetro de query de mesmo nome). Sem ele, a especificação manda tratar como 0.3, que não é
suportada, então a resposta é `VersionNotSupportedError` (-32009).

**Por quê**: a 1.0 é a versão publicada. Ela mudou o que um cliente 0.3 espera: métodos em PascalCase (`SendMessage`,
`GetTask`), estados `TASK_STATE_*`, `Part` sem discriminador `kind` e o cartão com `supportedInterfaces`. Suportar as duas
dobraria os schemas e os testes. O JSON-RPC é o binding em que o ops-pilot já está, HTTP com corpo JSON. gRPC pediria outra
dependência e outro servidor, e HTTP+JSON (REST) seria uma segunda superfície para o mesmo efeito.

**Alternativas**: 0.3, que tem SDKs mais difundidos e nomes como `message/send`, mas já está superada. 1.0 com os três bindings
cairia na mesma objeção da superfície em dobro.

## R2. Sem SDK: um subconjunto escrito com zod

**Decisão**: os tipos do protocolo usados aqui (`AgentCard`, `Message`, `Part`, `Task`, `TaskStatus`, `Artifact`,
`SendMessageRequest`, `GetTaskRequest` e o envelope JSON-RPC) ficam em schemas zod no próprio projeto. Nenhuma dependência
nova.

**Por quê**: a constituição permite só o zod para validação e só o Express como framework HTTP. O SDK oficial
(`@a2a-js/sdk`) traz os dois papéis por conta própria: validador, servidor e armazenamento de tarefas em memória. Usamos dois
métodos e um documento estático, e o resto do contrato (posse, permissão e registro) é do ops-pilot. Escrever os schemas
também deixa à vista cada campo que aceitamos, o que importa numa fronteira com autenticação.

**Alternativas**: o SDK como fonte só dos tipos TypeScript. Os tipos não validam nada em tempo de execução, e não ficou claro
se a versão publicada no npm já cobre a 1.0 (conferir na implementação: se cobrir, os testes de contrato podem comparar os
nossos schemas com os exemplos dela). Em 2026-12-18 (T002), `npm view @a2a-js/sdk` mostra a 1.3.0 como `latest`. Não foi
instalada, então não se sabe se ela cobre o protocolo 1.0. A decisão de não usar o SDK não depende disso.

## R3. Onde o A2A mora

**Decisão**: no mesmo servidor Express do `/chat`, com duas rotas:

- `GET /.well-known/agent-card.json`: o cartão, sem autenticação (§8.2).
- `POST /a2a`: o endpoint JSON-RPC, com autenticação.

As duas só existem com o A2A habilitado; sem ele, as duas dão o 404 `NOT_FOUND` de hoje. O código fica em
`src/http/a2a/`, na camada Controller, e `createApp` recebe uma opção `a2a`. Sem ela, o app é o de hoje.

O endereço publicado no cartão (`supportedInterfaces[0].url`) vem de `OPSPILOT_A2A_URL`. Vazio, vale
`http://{HOST}:{PORT}/a2a`. Atrás de um proxy, quem opera põe ali o endereço público.

**Por quê**: o A2A precisa do grafo, dos stores, do registro, do prazo e da lista de origens que o servidor HTTP já monta. Um
segundo servidor duplicaria a composição em `src/index.ts`. `src/http/a2a/` é uma subpasta da camada Controller, e não uma
camada nova: importa `src/agents/` e `src/graph/` como o `/chat` importa, e o `/chat` não a importa.

**Alternativas**: um processo próprio (`npm run a2a`), como o MCP. Faria sentido se o A2A não usasse o grafo. Também foi
descartado um caminho sob `/chat`, que misturaria dois formatos de erro na mesma rota.

## R4. Autenticação: uma chave por cliente

**Decisão**: `OPSPILOT_A2A_CLIENTS` lista os clientes, separados por vírgula, no formato `nome:permissão:chave`.

- `nome` segue `^[a-z][a-z0-9-]{1,31}$`.
- `permissão` é `read` ou `write`.
- `chave` segue `^[A-Za-z0-9_-]{32,256}$`. Uma forma de gerar: `openssl rand -hex 32`.

Variável vazia: A2A desabilitado. A subida falha com nome repetido, chave repetida, item fora do formato ou permissão
desconhecida. A mensagem cita a posição do item, nunca o valor (o mesmo padrão de `OPSPILOT_CORS_ORIGINS`).

A chave vai em `Authorization: Bearer <chave>`. A verificação acontece antes de o corpo ser lido, porque o middleware fica
antes do `express.json`:

- Compara o SHA-256 da chave recebida com o de cada chave configurada, por `timingSafeEqual`.
- Percorre sempre todos os clientes, sem saída antecipada.
- Sem cabeçalho, ou com um valor que não confere, a resposta é HTTP 401 com `WWW-Authenticate: Bearer realm="opspilot"` e o
  corpo JSON-RPC `{ "jsonrpc": "2.0", "id": null, "error": { "code": -32000, "message": "Não autenticado." } }`.
- A recusa não chama o modelo, não abre a mensagem e não deixa registro. No log sai só `a2a.refused` com `reason:
  "unauthenticated"`.

O cartão declara o esquema assim: `securitySchemes: { "bearer": { "httpAuthSecurityScheme": { "scheme": "Bearer" } } }` e
`securityRequirements: [{ "schemes": { "bearer": { "list": [] } } }]`.

Conferido em 2026-12-18 (T002):

- O nome `httpAuthSecurityScheme` está em §4.5.1, e `scheme` é o único campo obrigatório de `HTTPAuthSecurityScheme` (§4.5.3).
- A especificação não define `SecurityRequirement` em texto. O único exemplo é o cartão de §8.5:
  `[{ "schemes": { "google": { "list": ["openid", "profile", "email"] } } }]`.
- A forma usada aqui vem desse exemplo, com `list` vazia, porque bearer não tem escopos.

As seções §7.3 e §13.3 ainda citam `AgentCard.security`, mas o campo da §4.4.1 é `securityRequirements`.

**Por quê**: foi a escolha da clarificação (Q2: A). A especificação exige recusar credencial ausente ou inválida e sugere o 401
com desafio no HTTP (§3.3.2). Para o JSON-RPC ela deixa o código livre ("JSON-RPC custom error"), e -32000 é o primeiro da
faixa reservada à implementação. O hash antes do `timingSafeEqual` iguala os tamanhos, para o tempo de resposta não revelar o
comprimento da chave.

**Alternativas**:

- Uma variável por cliente (`OPSPILOT_A2A_KEY_DEPLOY=...`): o nome do cliente iria para o nome da variável, e listar os
  clientes exigiria varrer o ambiente.
- Guardar o hash em vez da chave: o `.env` já é o lugar dos segredos (constituição VII), e o hash não protegeria nada que o
  `.env` não protege.
- Recarregar as chaves sem reiniciar: fica para depois, e a spec aceita o reinício (US5, cenário 4).

## R5. Leitura e escrita: o conjunto de ferramentas

**Decisão**: `src/agents/tools.ts` passa a exportar `WRITE_TOOL_NAMES = ["open_incident", "resolve_incident"]`. Para um
cliente `read`, o handler do A2A entrega ao grafo `deps.tools.filter(t => !WRITE_TOOL_NAMES.includes(t.name))`. O efeito em
cada caminho:

- react, plan-and-execute e reflexão: recebem só as ferramentas filtradas, então nenhuma ferramenta de escrita existe para
  elas.
- Equipe (020): `toolsFor("executor", tools)` devolve uma lista vazia, e o executor fica sem ferramentas.
- Supervisor e planejador: não mudam. A instrução do R6 avisa que não há como agir.

`forget_preference` nunca entra, porque o A2A não tem `userId` (R11).

**Por quê**: a garantia vem do conjunto, como na 020 (FR-006). O filtro fica num ponto só, antes do grafo, e o modelo nunca vê
a ferramenta. Um teste que lista essas ferramentas pelo nome protege contra uma ferramenta de escrita nova que alguém esqueça
de incluir: toda ferramenta que não é de leitura precisa estar em `WRITE_TOOL_NAMES`.

**Alternativas**:

- Envolver as ferramentas de escrita para recusarem: o modelo as veria e tentaria usá-las, gastando chamadas.
- Instrução no prompt: não é garantia nenhuma.

## R6. O modelo sabe quem pede e o que pode

**Decisão**: o pedido do A2A leva uma linha de canal, que entra pelo `buildContext` como prefácio da seção da mensagem. Ela
nunca é cortada, conta na fonte `message` do medidor e não é gravada na conversa.

- `read`: `Pedido do agente externo "<nome>" pelo A2A, com permissão só de leitura: não há ferramentas para abrir nem
  resolver incidentes. Se ele pedir uma ação, diga que esta credencial não pode agir e descreva o que seria feito.`
- `write`: `Pedido do agente externo "<nome>" pelo A2A.`

O `BuildInput` ganha `preface?: string`. A invariante `memories + history + message === text` continua valendo, porque o
prefácio faz parte de `message`. O `runChat` grava só a mensagem original.

**Por quê**: a spec pede que a resposta diga que não pode agir, em vez de fingir (US3, cenário 3). Sem ferramentas, a maioria
dos modelos já diria isso, mas não de forma confiável. O CLAUDE.md manda que todo texto novo que acompanha a mensagem entre
pelo builder. O prefácio é fixo e curto (cerca de 50 tokens), sem conteúdo variável além do nome, que tem formato restrito
(R4), e por isso não pede um teto próprio nem uma fonte nova em `contextBreakdown`, o que mudaria o contrato do `/chat`.

**Alternativas**:

- Juntar o aviso ao texto da mensagem antes do `runChat`: iria para o histórico a cada turno.
- Uma seção nova com teto: mudaria `ContextBudget`, `ContextBreakdown`, as colunas e a tela por um texto constante.

## R7. Tarefa = pedido, contexto = conversa

**Decisão**:

- `Task.id` é o `requestId` (015). `Task.contextId` é o `conversationId` (007).
- O `SendMessage` é sempre bloqueante: responde depois de o pedido terminar, com `{ "task": Task }` e nunca uma `Message`
  solta. `configuration.returnImmediately: true` dá `UnsupportedOperationError` (-32004).
- Estados usados:
  - `TASK_STATE_COMPLETED`: resposta 200 do `/chat`, inclusive a parcial no limite de iterações. `metadata.stoppedBy` diz qual.
  - `TASK_STATE_FAILED`: o que seria 500, 503 ou 504 no `/chat`. `status.message` traz um texto curto do agente, e
    `metadata.error` traz `{ code, models?, toolsExecuted? }`, os mesmos campos do `ErrorBody`, sem `message` interna.
- A resposta vai num artefato `{ "artifactId": "resposta", "name": "resposta", "parts": [{ "text": <answer>, "mediaType":
  "text/markdown" }] }`. `metadata` traz `{ strategy, stoppedBy, llmCalls, modelUsed }`. O trace não sai pelo A2A: ele é do
  ops-pilot, e quem opera o lê em `GET /requests/:id`.
- Não há `history` na resposta: `historyLength` é aceito e ignorado (§3.2.2 permite omitir).
- `message.taskId` presente: as tarefas do ops-pilot já nascem terminais, então a resposta é `UnsupportedOperationError`
  (§3.1.1, mensagem para tarefa terminal).
- O `GetTask` remonta a tarefa a partir do registro do pedido. O texto da resposta é o do último evento `answer` com `node:
  "resposta"`.
- O prazo e a desconexão são os do `/chat` (`CHAT_TIMEOUT_MS`, 180 s): a execução para, e o registro fica com o desfecho.

**Por quê**: o registro (015) já guarda tudo o que uma tarefa precisa, e criar outra tabela de tarefas duplicaria o estado. O
modo bloqueante é o padrão da especificação ("If false (default), the operation MUST wait until the task reaches a terminal
... state"). O assíncrono pediria fila e `CancelTask`, que a spec deixou fora (Assumptions).

**Alternativas**: responder com `Message`, sem tarefa. Seria mais simples, mas o cliente perderia o `GetTask` (US4) e o
`contextId`.

## R8. Recusas antes de executar são erros do protocolo, não tarefas

**Decisão**: o que é recusado antes de executar não cria tarefa nem registro. Volta como erro JSON-RPC:

| Situação | Código | HTTP |
|---|---|---|
| Sem credencial ou credencial inválida | -32000 | 401 |
| Corpo que não é JSON | -32700 Parse error | 400 |
| Envelope fora do JSON-RPC 2.0 | -32600 Invalid Request | 400 |
| Corpo acima de 100 KB | -32600 | 413 |
| Método desconhecido | -32601 Method not found | 200 |
| Parâmetros inválidos (mensagem vazia, acima de 4000 caracteres, `role` não usuário, contexto desconhecido) | -32602 | 200 |
| Tarefa não encontrada (inexistente ou de outro cliente) | -32001 TaskNotFoundError | 200 |
| Cancelamento | -32002 TaskNotCancelableError | 200 |
| Notificações por push | -32003 PushNotificationNotSupportedError | 200 |
| `SendStreamingMessage`, `SubscribeToTask`, `ListTasks`, `returnImmediately`, mensagem para tarefa terminal | -32004 UnsupportedOperationError | 200 |
| Parte que não é texto, ou `acceptedOutputModes` sem `text/markdown` nem `text/plain` | -32005 ContentTypeNotSupportedError | 200 |
| `GetExtendedAgentCard` | -32007 ExtendedAgentCardNotConfiguredError | 200 |
| Versão ausente ou diferente de 1.0 | -32009 VersionNotSupportedError | 200 |
| Cliente com tarefa em andamento | -31001 (ocupado) | 429 |
| Cliente acima do limite da janela | -31002 (limite), com `Retry-After` e `data.retryAfterSeconds` | 429 |

`CancelTask` responde sempre -32002, porque toda tarefa visível já é terminal. Uma tarefa de outro cliente dá -32001, para
não revelar que existe (§3.3.2: "SHOULD NOT distinguish").

**Por quê**: uma tarefa `TASK_STATE_REJECTED` daria ao cliente um id que o `GetTask` não acharia, porque nada foi registrado,
ou exigiria registrar pedidos que nunca rodaram. Os erros não têm esse problema e seguem a tabela da própria especificação. O
429 com `Retry-After` é o que qualquer cliente HTTP entende. Os códigos de ocupado (-31001) e de limite (-31002) ficam fora
da faixa de -32000 a -32099, que o JSON-RPC reserva ao servidor e de que o A2A usa -32001 a -32099 (§9.5). Assim um código
futuro do protocolo não colide com eles. O -32000 é o único livre dessa faixa e fica para a falta de autenticação. Isto ajusta o FR-009 da spec: "rejeitada" passa a ser "recusada
com erro do protocolo" (spec atualizada).

**Alternativas**: `TASK_STATE_REJECTED` com registro, descartado pelo motivo acima.

## R9. Idempotência pelo `messageId`

**Decisão**: o par `(cliente, messageId)` é único. O mesmo `messageId`, já concluído, devolve a tarefa registrada sem
executar de novo e sem contar no limite. Ainda em andamento, recebe -31001.

**Por quê**: um agente que repete o pedido depois de uma conexão cair abriria dois incidentes. O problema é o mesmo do R10 da
017, e aqui não há navegador para segurar o reenvio. A especificação define o `messageId` como o identificador da mensagem,
então reenviar com o mesmo id é repetir a mesma mensagem.

**Alternativas**: nenhuma proteção. Com permissão de escrita, o risco é real.

## R10. Posse do contexto

**Decisão**: um contexto pertence ao cliente que fez a primeira tarefa nele. Na prática, o `contextId` é aceito se houver ao
menos um pedido registrado daquele cliente com aquele `conversationId`. Fora isso, a resposta é -32602 `contextId
desconhecido`, com a mesma mensagem para um contexto inexistente, de outro cliente ou de uma conversa do `/chat`.

- Sem `contextId`, o `runChat` cria a conversa, e a tarefa devolve o id dela.
- Se a primeira tarefa de um contexto falhar antes de gravar a troca, o contexto fica registrado, mas a conversa não existe.
  Usá-lo dá o mesmo -32602.
- O `/chat` não muda (FR-020): quem souber o `conversationId` de uma conversa do A2A pode continuá-la pelo `/chat`, como
  qualquer conversa. O `/chat` não tem autenticação, e o id é um UUID que só o cliente do A2A recebeu.

**Por quê**: a especificação manda recusar o contexto que o servidor não aceita, sem gerar outro (§3.4.1). A posse sai do
registro (R12), sem tabela nova.

**Alternativas**: uma tabela `conversation_owners`. Seria a mesma informação em dois lugares.

## R11. Sem `userId`, sem memória

**Decisão**: o A2A não tem `userId`. Sem ele, o grafo não faz o recall, não oferece `forget_preference` e o aprendizado não
dispara. É o que o `/chat` já faz sem `userId`.

**Por quê**: um agente de fora falando em nome de uma pessoa poderia ler os fatos dela ou gravar fatos falsos (spec, Edge
Cases).

## R12. Registro e estatísticas

**Decisão**:

- `RequestRecord` ganha `client: string | null` e `messageId: string | null`, os dois presentes juntos ou os dois `null` (no
  `/chat`).
- `SqliteRequestStore` cria a tabela `request_origins (request_id PK → requests ON DELETE CASCADE, client, message_id,
  UNIQUE (client, message_id))` e grava nela na mesma transação do pedido.
- A tabela `requests` não muda. Uma base existente abre sem ser apagada: o `CREATE TABLE IF NOT EXISTS` acrescenta a tabela
  nova, e a conferência de colunas a encontra.
- `RequestStore` ganha três métodos:
  - `findByMessage(client, messageId)`, para o R9.
  - `ownsContext(client, conversationId)`, para o R10.
  - `loadFor(client, id)`, para o `GetTask`. Lança `RequestNotFoundError` também quando o pedido é de outro cliente ou do
    `/chat`.
- `RequestFacts` ganha `client`. `requestStats` ganha `byChannel` (`chat` e `a2a`) e `byClient` (só o A2A).
- `GET /requests/:id` ganha `client`. É uma mudança só aditiva, e a tela lê só o que usa.

**Por quê**: o CLAUDE.md avisa que uma coluna nova em `requests` faz o `openSqlite` recusar a base existente. Uma tabela à
parte evita apagar o histórico de quem já usa o ops-pilot e deixa a posse e a idempotência com um índice único só.

**Alternativas**:

- Colunas novas em `requests`: obrigariam a apagar a base.
- Um store separado com conexão própria: a gravação do pedido e da origem deixaria de ser atômica, e uma origem perdida
  deixaria a tarefa invisível ao `GetTask`.

## R13. Limites por cliente

**Decisão**: o controle fica em memória, no Controller, com uma função pura `admit(state, client, now, limit)` que devolve a
decisão e o estado novo.

- Uma tarefa em andamento por cliente.
- No máximo `OPSPILOT_A2A_TASKS_PER_HOUR` tarefas (padrão 30, de 1 a 1000) numa janela móvel de 60 minutos, contadas na
  admissão.
- Repetições idempotentes (R9) não contam.
- O reinício zera as contagens.

**Por quê**: a spec pede o limite antes de qualquer chamada ao modelo (SC-006). A janela em memória é suficiente para conter
um laço, e reiniciar o servidor já exige acesso de quem opera. Contar a partir do registro deixaria de fora a tarefa em
andamento, que só é gravada no fim.

**Alternativas**:

- Contar pelo registro: mais lento e com a lacuna citada.
- Um limite global, para todos os clientes juntos: um cliente em laço bloquearia os outros.

## R14. Log e segredos

**Decisão**:

- Acontecimentos novos:
  - `a2a.refused { reason, client? }`, com `reason` em `unauthenticated | version | busy | rate_limited | unsupported |
    invalid`.
  - `a2a.replayed { client }`, para a repetição idempotente.
  - `a2a.insecure_host { host }`, na subida, quando o A2A está habilitado e `HOST` não é `127.0.0.1`, `::1` nem
    `localhost`.
- `request.start` e `request.end` ganham `client` opcional.
- A chave nunca é guardada fora do objeto de configuração: não vai para log, erro, registro nem cartão. Um teste sobe o app
  com uma chave conhecida, percorre todos os caminhos (sucesso, 401, 429, -32602, falha do modelo) e procura a chave no
  stderr, nas respostas e na base.

**Por quê**: o CLAUDE.md pede que linha nova de log leve só ids, contagens, tipos e valores fixos. O nome do cliente é um valor
fixo escolhido por quem opera.

## R15. O cartão

**Decisão**: um documento montado uma vez, na subida, por uma função pura, a partir da configuração. Campos:

- `name: "ops-pilot"`.
- `description`: o copiloto de plantão, em uma frase.
- `version`: a do `package.json`.
- `supportedInterfaces: [{ url, protocolBinding: "JSONRPC", protocolVersion: "1.0" }]`.
- `capabilities: { streaming: false, pushNotifications: false, extendedAgentCard: false }`.
- `defaultInputModes: ["text/plain"]`.
- `defaultOutputModes: ["text/markdown", "text/plain"]`.
- `skills`: uma só, `{ id: "plantao", name: "Copiloto de plantão", description, tags: ["alertas", "incidentes",
  "plantão"], examples: [3 frases] }`.
- `securitySchemes` e `securityRequirements`: os do R4.

O cartão vai com `Cache-Control: public, max-age=300`. Não traz nomes de clientes nem dados do plantão (FR-002). É o mesmo
para todos: a permissão não muda a habilidade, só o que ela pode fazer.

**Por quê**: foi a escolha da clarificação (Q1: A), com uma habilidade de conversa. Os campos obrigatórios da 1.0 são `name`,
`description`, `supportedInterfaces`, `version`, `capabilities`, `defaultInputModes`, `defaultOutputModes` e `skills`
(§4.4.1).

## R16. Custo e verificação com o modelo real

**Decisão**: a feature inteira é testada sem rede, com `ScriptedModel` e um cliente A2A escrito nos testes, sem SDK. Não há
bench novo. O quickstart traz uma rodada opcional com o modelo real, que custa as chamadas de um `/chat` (de 2 a 12, conforme
a rota). Ela só roda com aprovação.

**Por quê**: o A2A não muda o raciocínio, então o que o modelo real mediria já está medido nas features 013 e 020.
