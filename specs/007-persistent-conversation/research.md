# Research: Conversa persistente no `POST /chat`

Feature: [spec.md](./spec.md) · Plano: [plan.md](./plan.md)

Nenhum item do Technical Context ficou como NEEDS CLARIFICATION. Os pontos marcados com
**(protótipo)** foram verificados em 2026-12-11 num script descartável, fora do repositório, com
Node v22.23.4 e os módulos atuais do projeto (`SqliteOpsStore`, `runWithDeadline`, `RunResult`).

## R1. Contrato `ConversationStore`

- **Decision**: interface em `src/store/conversation-store.ts` com três métodos:
  - `create(): Promise<string>`: emite um id novo (UUID v4 de `node:crypto`). Não grava nada;
  - `append(conversationId, messages): Promise<void>`: grava uma ou mais mensagens numa transação;
  - `lastMessages(conversationId, limit): Promise<ConversationMessage[]>`: as `limit` mais recentes,
    da mais antiga para a mais nova. Sem nenhuma mensagem gravada, lança `ConversationNotFoundError`.
- **Rationale**: uma conversa existe a partir da primeira troca concluída (spec, Key Entities). Com
  isso, uma única tabela basta, e o FR-014 (nada de conversa órfã) vale por construção. `append`
  recebe a lista para gravar pergunta e resposta juntas (FR-013). 122 bits aleatórios tornam o id
  impraticável de adivinhar (FR-002).
- **Alternatives considered**:
  - Tabela `conversations` + `messages`: exige criar a conversa e gravar a troca na mesma transação
    para não deixar órfã, e hoje não há nenhum atributo de conversa a guardar. Entra se surgir
    título, dono ou expiração.
  - `lastMessages` devolver `[]` para id desconhecido: a checagem de existência ficaria no chamador,
    fácil de esquecer, e o erro viraria contexto perdido em silêncio.

## R2. Onde fica a tabela `messages`

- **Decision**: classe nova `SqliteConversationStore` (`src/store/sqlite-conversation-store.ts`), com
  conexão própria para o mesmo arquivo de `OPSPILOT_DB`. A abertura que hoje está dentro do
  `SqliteOpsStore` (criar a pasta, abrir, aplicar o DDL, conferir as colunas, traduzir o erro) sai
  para `src/store/sqlite-db.ts` e é usada pelas duas.
- **Rationale**:
  - O `SqliteOpsStore` não passa a conhecer conversas. Seed, `reset`, `snapshot` e `restore` não
    tocam em `messages` (FR-018), e arena, bench e MCP nem criam a tabela (FR-019).
  - Duas conexões no mesmo processo não se bloqueiam: o `DatabaseSync` é síncrono, então cada
    transação termina antes de a outra começar. Contra outro processo valem o `BEGIN IMMEDIATE` e o
    `timeout` de 5 s.
  - **(protótipo)** Uma base criada pelo `SqliteOpsStore` atual ganhou a tabela com
    `CREATE TABLE IF NOT EXISTS`, os incidentes ficaram, e o `SqliteOpsStore` reabriu a base com a
    tabela extra sem erro (FR-017). As mensagens sobreviveram a `reset()` e `restore()`.
- **Alternatives considered**:
  - `SqliteOpsStore` implementar também `ConversationStore`: mistura dois contratos, e todo usuário
    do store de operações herdaria a tabela.
  - Compartilhar a conexão via `opsStore._db`: acopla a ordem de abertura e fechamento e usa um
    campo que existe para os testes.
  - Copiar a lógica de abertura: duas traduções de erro para manter iguais.

## R3. Base em memória

- **Decision**: com `--store memory`, o servidor usa `new SqliteConversationStore(":memory:")`. Não há
  implementação separada em memória.
- **Rationale**: descartável no encerramento, como pede o FR-016, e os testes exercitam o mesmo SQL
  de produção. O pedido do usuário é "testes `:memory:` + fake", sem um terceiro store.
- **Alternatives considered**: `createMemoryConversationStore` com `Map`: uma segunda implementação e
  uma suíte de contrato, sem ninguém que precise dela.

## R4. Histórico por composição

- **Decision**: decorador `withHistory(strategy, history)` em `src/agents/history.ts`. Ele compõe um
  texto com o histórico e a mensagem nova, chama `strategy.run(texto, options)`. É aplicado **por fora** da reflexão: `withHistory(withReflection(base))`.
  Com histórico vazio, a entrada é a própria mensagem, sem nenhum acréscimo (FR-010).
- **Rationale**:
  - Segue o padrão do `withReflection`: nenhuma estratégia muda, e uma estratégia nova do catálogo
    recebe o histórico de graça (FR-008).
  - A ordem importa. A reflexão repassa a mesma entrada para a base, o crítico e a regeneração (no
    campo `Pedido:`). Com o histórico por fora, os três o veem. Por dentro, o crítico avaliaria
    "resolve ele" sem saber quem é "ele".
  - A métrica `historyMessages` é de um pedido de chat, não da estratégia: quem a acrescenta é o
    `runChat` (R6), que tem a lista em mãos. `Metrics` das estratégias não muda.
- **Alternatives considered**:
  - `history` em `RunOptions`, virando mensagens reais (`HumanMessage`/`AIMessage`): é mais natural
    para o ReAct, mas exige mudar as duas estratégias e a reflexão, e o `toTrace` do ReAct
    transformaria as respostas antigas em eventos `answer` (viola FR-012).
  - Checkpointer do LangGraph: o de memória não persiste, e o oficial de SQLite usa um driver externo
    (`better-sqlite3`), proibido pela constituição. Também gravaria o estado interno de cada grafo,
    e cada estratégia tem um estado diferente.

## R5. Formato do histórico no prompt

- **Decision**: uma linha JSON por mensagem (`{"autor":"plantonista"|"opspilot","texto":"…"}`),
  seguida de regras curtas de uso e, por último, da mensagem atual. Texto em
  [contracts/history.md](./contracts/history.md).
- **Rationale**: mensagens têm quebras de linha e markdown; o JSON as escapa, então uma mensagem
  antiga não consegue imitar o marcador da mensagem atual. As regras de uso resolvem três conflitos
  com os prompts que já existem, sem alterá-los:

  | Prompt atual | Risco com histórico | Regra no texto composto |
  |---|---|---|
  | "Execute todas as ações possíveis do pedido" (`OPS_RULES`) | reabrir um incidente pedido antes | os pedidos anteriores já foram tratados; não execute de novo, a menos que a mensagem atual peça |
  | "use só [ids] que aparecerem nas observações" (`OPS_RULES`) | recusar o `INC-001` vindo da conversa | a conversa vale como fonte dos ids citados; confirme o estado pelas ferramentas |
  | "Avalie APENAS contra o pedido e as observações" (`CRITIQUE_PROMPT`) | reprovar resposta correta sobre a conversa | a conversa faz parte do pedido e vale como fonte do que já foi dito |

- **Risco**: o efeito dessas regras depende do modelo e não é coberto pelos testes com fake. A
  verificação é manual, no [quickstart](./quickstart.md) passo 3 (SC-001, 9 de 10). Se falhar, o
  ajuste é no texto composto.
- **Alternatives considered**: transcrição livre (`Usuário: …`), ambígua com texto de várias linhas;
  mudar `OPS_RULES`, que afetaria arena e bench (viola FR-019).

## R6. Quem orquestra: carregar, executar, gravar

- **Decision**: função `runChat` em `src/agents/conversation.ts`, chamada pela rota dentro de
  `runWithDeadline`:
  1. com `conversationId`, `lastMessages(id, 12)` (id desconhecido → erro, antes de executar);
  2. `withHistory(strategy, history).run(message, { signal })`, com o resultado validado;
  3. `signal.throwIfAborted()`;
  4. `create()` se a conversa é nova, e `append(id, [pergunta, resposta])`;
  5. devolve `{ ...resultado, conversationId }`.
- **Rationale**: a rota continua só validando, resolvendo a estratégia e traduzindo erros
  (constituição II). O passo 3 garante o FR-014:
  - no prazo ou na desconexão, a estratégia devolve `stoppedBy: "error"` **sem lançar**. Sem a
    checagem, essa resposta interrompida seria gravada;
  - **(protótipo)** depois do 504, o trabalho atrasado para no `throwIfAborted`, nada é gravado e não
    sobra `unhandledRejection`;
  - entre a checagem e o fim da gravação só há operações síncronas do `DatabaseSync` e microtarefas.
    O timer e o evento de desconexão não conseguem disparar no meio, então não existe 504 com troca
    gravada.

  A validação do resultado no passo 2 impede gravar uma execução que viraria 500 por sair do contrato.
- **Alternatives considered**: gravar a pergunta antes e a resposta depois: deixa pergunta sem
  resposta quando falha (viola FR-013/FR-014). Orquestrar na rota: regra de negócio no Controller.

## R7. Contrato HTTP

- **Decision**:
  - Pedido: `conversationId` opcional, texto aparado e não vazio. O formato UUID não é exigido: para o
    cliente o id é opaco, e qualquer texto que não corresponda a uma conversa é 404.
  - Resposta: `ChatResponse = RunResult` + `conversationId` + `metrics.historyMessages` obrigatório
    (0 a 12).
  - `Metrics` (estratégias) não muda; `historyMessages` existe só na resposta do chat.
  - 404 com código próprio `CONVERSATION_NOT_FOUND` e o `conversationId` recebido.
  - Ordem das checagens: 400/413 → 422 (estratégia) → 404 (conversa) → execução.
- **Rationale**: **(protótipo)** o schema estendido recusa um resultado sem a métrica e aceita com 0.
  Arena e bench não passam pelo `runChat`, então nada muda neles (FR-019).
- **Alternatives considered**: métrica em `Metrics`: as estratégias e os fakes passariam a carregar um
  campo que não é delas.

## R8. Desempenho

- **Decision**: índice `(conversation_id, id)`; leitura com `ORDER BY id DESC LIMIT ?`, invertida em
  memória.
- **Rationale**: **(protótipo)** numa conversa de 1.000 mensagens, ler as 12 últimas levou 0,05 ms e
  gravar uma troca em arquivo, 0,21 ms. O plano da consulta usa o índice. A meta é 100 ms (SC-008).

## R9. Ordem e integridade

- **Decision**: `id INTEGER PRIMARY KEY` define a ordem; `created_at` é informativo e vem do relógio
  injetado. As duas mensagens de uma troca recebem a mesma data. `CHECK (role IN ('user',
  'assistant'))`, tabela `STRICT`, e leitura validada com zod.
- **Rationale**: FR-015 pede ordem estável com datas iguais. A troca é gravada numa transação, então
  duas trocas simultâneas ficam inteiras, na ordem em que terminam. **(protótipo)** O `CHECK` recusou
  `role = 'system'`. O conteúdo pode ser vazio: uma estratégia pode terminar com resposta `""`.

## R10. Texto com caractere NUL

- **Decision**: limitação documentada, sem tratamento.
- **Rationale**: no protótipo, um texto com NUL (`\0`), emoji e aspas não voltou igual. A implementação
  (T005) isolou a causa: aspas, emoji, acentos, quebras de linha, tabulação e texto vazio voltam iguais;
  só o NUL falha, e a leitura corta o texto nele. Ele não aparece em conversa digitada, o corte fica na
  própria mensagem, e a resposta da API não é afetada, só o histórico dos pedidos seguintes.
- **Alternatives considered**: recusar NUL em `message` (muda as regras do campo, que o FR-001 mantém);
  gravar o texto codificado (a base deixa de ser legível por um caso que não ocorre).
