# Research: Núcleo de Raciocínio do OpsPilot

**Feature**: `001-reasoning-core` | **Date**: 2026-11-25

Todas as decisões foram verificadas contra as versões instaladas: `@langchain/langgraph` 1.7.5,
`@langchain/core` 1.5.1, `@langchain/openai` 1.8.5, `zod` 4.6.7, `sequelize` 6.37.8, `mysql2`
3.24.6, TypeScript 7.0.2 e Node 22.23. Os testes de verificação rodaram sem rede, com um modelo
falso roteirizado.

## R1. Agente ReAct pré-construído

- **Decision**: usar `createReactAgent` de `@langchain/langgraph/prebuilt`, como o usuário pediu.
- **Rationale**: é o agente ReAct pré-construído do LangGraph. Na 1.7.5 ele está marcado como
  `@deprecated` ("moved to langchain package"), mas continua exportado e funcional. Verificado:
  import, execução e tool calling com modelo falso. O aviso de depreciação aparece só nos tipos
  e não quebra o typecheck.
- **Alternatives considered**: `createAgent` do pacote `langchain` v1 (sucessor oficial). Foi
  rejeitado por ora porque exige uma dependência nova e porque o usuário pediu explicitamente o
  agente do LangGraph. A migração fica isolada em `src/agents/react.ts`.

## R2. Limite de iterações na ReAct sem perder o trace

- **Decision**: `recursionLimit = 2 × maxIterations`, executar com
  `stream(..., { streamMode: "values" })` e guardar o último estado. Ao capturar
  `GraphRecursionError`, devolver resposta parcial com `stoppedBy: "iteration-limit"`.
- **Rationale**: cada iteração ReAct ocupa 2 supersteps (nó do modelo + nó de ferramentas).
  Medido: com `2n`, exatamente `n` chamadas ao modelo (n=1 → 1, n=3 → 3). Com `2n+1`, acontecem
  `n+1`. O `invoke` perde o estado quando o erro é lançado; o streaming preservou as mensagens
  parciais (3 e 7 mensagens, respectivamente).
- **Alternatives considered**: checkpointer (`MemorySaver`) + `getState` após o erro. Funciona,
  mas adiciona estado e configuração (`thread_id`) sem ganho.

## R3. Contagem de chamadas ao modelo

- **Decision**: um `BaseCallbackHandler` com `handleChatModelStart` incrementando um contador,
  passado em `config.callbacks` de cada execução.
- **Rationale**: o callback dispara no início de cada chamada, então chamadas que falham também
  contam (FR-005). Ele se propaga para as chamadas aninhadas do grafo. Verificado: 3 chamadas
  roteirizadas → contador = 3.
- **Alternatives considered**: envolver o modelo num wrapper. É mais frágil com `bindTools` e
  `withStructuredOutput`, que devolvem novos runnables.

## R4. Ferramentas, validação e erros

- **Decision**: `tool()` de `@langchain/core/tools` com esquemas zod 4. Erros de validação ficam
  com o `ToolNode`, que os devolve como `ToolMessage` de erro. Erros de domínio são capturados
  dentro da ferramenta e serializados como `{ "error": { "code", "message" } }`.
- **Rationale**: verificado que um argumento inválido (`status: "bogus"`) vira observação de
  erro, e o modelo pode se corrigir na iteração seguinte, sem quebrar (FR-011). Serializar o
  erro de domínio com `code` estável torna a observação determinística e testável (FR-012).
- **Alternatives considered**: deixar o erro de domínio estourar para o `ToolNode`. A mensagem
  fica dependente do formato interno do LangChain e não tem `code`.

## R5. Modelo via OpenRouter

- **Decision**: `ChatOpenAI` de `@langchain/openai` com
  `configuration.baseURL = "https://openrouter.ai/api/v1"`, `apiKey = OPENROUTER_API_KEY`,
  `model = OPENROUTER_MODEL` (vazio: `openai/gpt-4o-mini`) e `temperature: 0`, criado só em
  `src/agents/model.ts`. `temperature` fica no nível de cima: dentro de `configuration` (opções
  do cliente HTTP) ela é ignorada e o typecheck falha. `modelName` está depreciado; usar `model`.
  Os ids do OpenRouter têm prefixo do provedor (`openai/gpt-4o-mini`; `gpt-4o-mini` sozinho não
  existe na lista pública `/api/v1/models`).
- **Rationale**: o OpenRouter expõe uma API compatível com OpenAI. `configuration`
  (`ClientOptions.baseURL`) existe na 1.8.5. Não há chamada à API da OpenAI (constituição). O
  modelo escolhido precisa suportar tool calling.
- **Alternatives considered**: pacote específico do OpenRouter. Seria dependência nova e não
  traz nada que o cliente compatível não faça.

## R6. Saída estruturada do planner e do replanner

- **Decision**: `withStructuredOutput(schemaZod, { method: "functionCalling" })`, com esquemas
  planos, sem uniões. Planner: `{ steps: string[] (0..8) }`. Um plano vazio vai direto ao
  replanner, que responde (edge case "olá" da spec). Replanner:
  `{ decision: seguir|ajustar|encerrar, critique: string, steps: string[], answer: string }`
  (2026-11-26: a decisão explícita substituiu `done: boolean` + `remainingSteps`). O teto de
  passos não está no schema: é imposto pela aresta do grafo, então um plano maior é aceito e
  cortado.
- **Rationale**: `functionCalling` é o método mais suportado entre os modelos do OpenRouter.
  `jsonSchema` varia por provedor. Esquemas planos evitam incompatibilidade com `anyOf`. O zod 4
  é aceito (`ZodV4Like` nas assinaturas da 1.5.1, verificado).
- **Alternatives considered**: união discriminada `finish | continue`. É mais expressiva, mas
  falha em alguns provedores.

## R7. Grafo plan-and-execute

- **Decision**: `StateGraph` com `Annotation.Root`. Nós: `planner → executor → replanner`, com
  aresta condicional `replanner → executor | END`. O executor faz **1 chamada** com `bindTools`
  por passo e executa as tool calls com um `ToolNode`. O limite de passos é
  `min(8, maxIterations)`, checado na aresta condicional. O `recursionLimit` do grafo fica folgado
  (`3 × limite + 5`), porque o teto real é imposto pela aresta.
- **Rationale**: um passo = uma decisão do executor = uma iteração, o que deixa a contagem
  previsível: `1 (plan) + passos × 2` chamadas no máximo. Interromper por limite monta a resposta
  parcial de forma determinística, sem chamada extra.
- **Alternatives considered**: executor como um sub-agente ReAct por passo (padrão do tutorial
  LangGraph). Foi rejeitado porque multiplica as chamadas por passo e torna o limite ambíguo.

## R8. Store com duas implementações

- **Decision**: interface `Store` com `MemoryStore` e `MysqlStore` (Sequelize 6). As regras de
  domínio (serviço existe, incidente pode ser resolvido, formato de ID) ficam em funções puras
  em `src/domain/`, usadas pelas duas implementações. A criação das tabelas usa
  `sequelize.sync()` no seed.
- **Rationale**: regras compartilhadas garantem o mesmo comportamento observável (FR-014,
  SC-008). Import ESM `from "sequelize"` com `Model`, `InferAttributes` e `CreationOptional`
  verificado: typecheck TS7 OK e execução via tsx OK.
- **Alternatives considered**: migrations (`sequelize-cli`/umzug). São dependências novas e
  excessivas para um schema de 3 tabelas que o seed recria. Ficam para quando houver dados reais.

## R9. MySQL local

- **Decision**: `docker-compose.yml` com `mysql:8.4` (LTS), porta 3306. Credenciais via variáveis
  `DB_*` do `.env`, que o Compose lê para substituição (o agente nunca lê o arquivo).
- **Rationale**: o MySQL não está instalado. O Docker Compose v5.3.1 está disponível. **O daemon
  do Docker não está rodando**: é preciso abrir o Docker Desktop antes de usar a base persistente.
- **Alternatives considered**: `brew install mysql`. Instala um serviço global na máquina; o
  container é descartável e isolado.

## R10. CLI da arena

- **Decision**: `parseArgs` de `node:util` + validação zod das flags (`--strategies`,
  `--max-iterations`, `--store`) e pergunta como argumento posicional.
- **Rationale**: é nativo, sem dependência nova. Verificado: `parseArgs` + `z.coerce.number()`
  produz `{ strategies, "max-iterations": 3, store: "memory" }`.
- **Alternatives considered**: `commander`/`yargs`. São dependências novas para três flags.

## R11. Testes determinísticos das estratégias

- **Decision**: um modelo falso roteirizado (subclasse de `BaseChatModel` com `bindTools`
  retornando `this`), em `src/agents/testing/`, para testar ReAct e plan-and-execute sem rede.
- **Rationale**: a constituição exige teste para toda lógica nova. Limites, contagem e trace são
  lógica das estratégias. A abordagem foi validada nesta pesquisa.
- **Alternatives considered**: `FakeListChatModel` do `@langchain/core`. Não suporta tool calls.

## R13. Base em arquivo JSON (2026-11-26)

- **Decision**: `createJsonStore({ path, now })` sobre `data/db.json`, com as operações puras de
  `src/store/dataset.ts` (as mesmas do MemoryStore). Escrita atômica (arquivo temporário +
  `rename`) e uma fila que serializa as operações do store.
- **Rationale**: pedido do usuário: usar o JSON como base enquanto o MySQL não está configurado.
  A fila é necessária porque o `ToolNode` executa as tool calls de uma mesma mensagem em
  paralelo. Sem ela, duas aberturas liam o mesmo arquivo e uma escrita apagava a outra; a suíte
  de contrato agora cobre esse caso. Na arena, o conteúdo inicial do arquivo é restaurado antes
  de cada estratégia (FR-022) e o resultado da última fica gravado.
- **Alternatives considered**: `lowdb` ou SQLite. São dependências novas para um arquivo pequeno
  de desenvolvimento.

## R12. Latência e relógio

- **Decision**: o relógio (`now: () => number`, padrão `performance.now`) é injetado nas
  estratégias e no store.
- **Rationale**: princípio VI (efeitos nas bordas). Com o relógio injetado, os testes verificam
  `latencyMs` e os timestamps de forma determinística.
