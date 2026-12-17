# Research: Endpoint HTTP de Chat (`POST /chat`)

**Feature**: `003-chat-http-endpoint` | **Date**: 2026-12-01

Mesma stack das features 001 e 002: Node 22.23, TypeScript 7.0, `express` 5.3.0 (já era
dependência e ainda não era usado), `zod` 4.6.7, `@langchain/core` 1.5.1, `@langchain/langgraph`
1.7.5. **Nenhuma dependência nova.**

As verificações abaixo rodaram localmente, sem rede: scripts no scratchpad importando o código do
projeto, com o `ScriptedModel`, a base em memória, um servidor Express em `127.0.0.1` e o `fetch`
nativo do Node.

## R1. Estrutura da camada HTTP

- **Decision**: a camada HTTP fica em `src/http/`:
  - `server.ts`: `createApp(options)`, que monta o app Express (rotas e middleware de erro), e
    `listen(app, { port, host })`;
  - `schemas.ts`: schemas zod do pedido, da resposta e do corpo de erro;
  - `errors.ts`: `toHttpError(err)`, função pura que traduz um erro em `{ status, body }`.

  `src/index.ts` (hoje vazio, rodado pelo `npm run dev`) é o ponto de entrada: valida o ambiente,
  abre a base, cria modelo, ferramentas e app, e sobe o servidor.
- **Rationale**: segue o pedido do usuário (`src/http/server.ts`) e a camada Controller da
  constituição II. Com `createApp` separado de `listen`, o teste sobe o app numa porta efêmera
  com o catálogo e o tempo limite que quiser (FR-021). A tradução de erros, sendo pura, é testável
  sem HTTP.
- **Alternatives considered**: tudo em `src/index.ts`. Seria impossível testar o app sem subir o
  processo real, com modelo e base reais.

## R2. Catálogo de estratégias em `src/agents/index.ts`

- **Decision**:
  - `STRATEGIES = { react, "plan-and-execute" }`, com nome associado à fábrica `(deps) =>
    ReasoningStrategy`;
  - `resolveStrategy(catalog, name, { reflect }, deps)` cria a estratégia e, com `reflect`,
    aplica `withReflection(estratégia, { model: deps.model })`;
  - nome ausente do catálogo → `UnknownStrategyError`, com o nome recebido e os nomes válidos;
    nome com prefixo `reflect:` → o mesmo erro, com a dica `reflect: true`.

  A arena deixa de ter o próprio `REGISTRY`. Ela deriva os nomes que aceita do catálogo: cada
  nome `n` e `reflect:n`, nessa ordem. Resolve `reflect:n` como `resolveStrategy(catalog, n,
  { reflect: true })`.
- **Rationale**: um só lugar define as estratégias (FR-016, FR-019, SC-007). A ordem derivada
  reproduz exatamente o `STRATEGY_NAMES` atual (`react`, `plan-and-execute`, `reflect:react`,
  `reflect:plan-and-execute`), então os testes da arena continuam valendo sem mudança.
- **Alternatives considered**:
  - manter `reflect:*` como entradas do catálogo: duplicaria cada estratégia e daria dois jeitos
    de pedir reflexão no HTTP;
  - manter o `REGISTRY` da arena separado: arena e HTTP podem divergir.

## R3. Validação do pedido

- **Decision**: `ChatRequest = z.strictObject({ message, strategy, reflect })`:
  - `message`: `string().trim().min(1).max(4000)`;
  - `strategy`: `string().trim().min(1).default("react")`;
  - `reflect`: `boolean().default(false)`.

  As mensagens são em português, definidas no schema (como em `config/env.ts`). Cada issue do
  zod vira `{ path, message }`, com `path` igual aos segmentos unidos por `.` (raiz = `""`). A
  issue `unrecognized_keys` é desdobrada em uma issue por campo desconhecido.
- **Rationale**: verificado no zod 4.6.7:
  - `{}` dá `path ["message"]`;
  - `"  "` dá `too_small`, porque o trim vem antes do min;
  - `null` em `strategy` e `"sim"` em `reflect` dão duas issues, uma por campo;
  - campos extras dão uma única `unrecognized_keys` com `keys: ["stratgy","foo"]`;
  - `[]` e `undefined` dão uma issue na raiz;
  - `" oi "` vira `"oi"` com os padrões preenchidos.

  O modo estrito atende ao FR-001 (um erro de digitação não cai na estratégia padrão).
- **Alternatives considered**: `z.config(z.locales.pt())`, que é global e mudaria também as
  mensagens que as ferramentas devolvem ao LLM.

## R4. JSON malformado, corpo grande e Content-Type

- **Decision**: usar `express.json()` (limite padrão de 100 kb):
  - erro com `type === "entity.parse.failed"` → 400 `INVALID_BODY`, com a issue `{ path: "",
    message: "JSON malformado" }`;
  - erro com `type === "entity.too.large"` → 413 `PAYLOAD_TOO_LARGE`;
  - Content-Type diferente de JSON deixa `req.body === undefined`, que o schema rejeita na raiz
    com "o corpo deve ser um objeto JSON (Content-Type: application/json)".
- **Rationale**: verificado no Express 5.3.0:
  - `{oops` → `SyntaxError` com `status 400` e `type entity.parse.failed`;
  - 200 kb → `PayloadTooLargeError` com `status 413` e `type entity.too.large`;
  - `text/plain` → `req.body` fica `undefined`;
  - corpo vazio com `application/json` → `{}`.
- **Alternatives considered**: um parser próprio de JSON, que só repetiria o body-parser.

## R5. Tempo limite (180 s → 504)

- **Decision**: `runWithDeadline(run, { timeoutMs, signal })` em `src/agents/deadline.ts`:
  - cria um `AbortController` encadeado ao sinal externo (a desconexão do cliente, R7) e chama
    `run(signal)`;
  - corre a execução contra um `setTimeout(timeoutMs)`;
  - se o tempo esgota primeiro, aborta o controller e rejeita com `ExecutionTimeoutError(timeoutMs)`;
  - limpa o timer no `finally`.

  O padrão é `CHAT_TIMEOUT_MS = 180_000`, substituível em `createApp({ timeoutMs })` (FR-021). O
  prazo cobre o `run` inteiro, inclusive a reflexão (FR-011).
- **Rationale**: a lógica fica testável com prazos de milissegundos e uma estratégia falsa. O
  aborto é o que interrompe a execução (R6). O erro tipado é traduzido para 504 só na borda
  (constituição IV).
- **Alternatives considered**:
  - `AbortSignal.timeout(ms)`: não separa tempo esgotado de desconexão e não permite um erro de
    domínio próprio;
  - middleware `connect-timeout`: dependência nova, e não interrompe a execução;
  - timeout de socket do Node: derruba a conexão sem corpo de erro.

## R6. Interrupção cooperativa com `AbortSignal`

- **Decision**: `RunOptions` (strategy.ts) ganha `signal?: AbortSignal`, opcional, validado com
  `z.instanceof(AbortSignal)`:
  - a ReAct e a plan-and-execute repassam o sinal na config do `stream` do grafo;
  - a reflexão repassa `runOptions` à base, como já faz, põe o sinal na config do crítico e da
    regeneração, e chama `signal?.throwIfAborted()` antes de cada uma dessas chamadas;
  - quando o sinal foi abortado, o erro do resultado fica `"execução interrompida"` e o
    `stoppedBy` continua `"error"` (nenhum valor novo no enum);
  - o `ScriptedModel` passa a chamar `options.signal?.throwIfAborted()` no `_generate`, como faz
    o modelo real (a chamada de rede recusa um sinal abortado).
- **Rationale**: verificado no LangGraph 1.7.5 e no core 1.5.1:
  - (a) ReAct com o sinal abortado durante a 1ª chamada ao modelo (que pedia `open_incident`):
    o `stream` lança `AbortError` antes do nó de ferramentas, com 1 chamada ao modelo e
    0 incidentes gravados;
  - (b) `tool.invoke` com o sinal já abortado lança `AbortError` sem executar a ferramenta;
  - (c) `withStructuredOutput(...).invoke` com o sinal abortado lança `AbortError`;
  - (d) `BaseChatModel.invoke` sozinho **não** checa um sinal já abortado; o `ChatOpenAI` real
    repassa o sinal ao `fetch`, que aborta;
  - por causa de (d), a reflexão checa o sinal explicitamente, e o `ScriptedModel` imita o
    `fetch` para os testes refletirem o modelo real.

  Sem `signal`, nada muda: arena, bench e os testes atuais seguem iguais (FR-012). O `run` nunca
  lança, nem quando interrompido (garantia 1 da 001).
- **Alternatives considered**:
  - deixar a execução terminar em segundo plano: rejeitada pelo usuário (Clarifications Q2);
  - um novo `stoppedBy: "interrupted"`: mudaria o enum, a arena e os resumos sem ganho, porque o
    HTTP descarta o resultado interrompido.

## R7. Desconexão do cliente

- **Decision**: no handler, `res.on("close", () => { if (!res.writableEnded) controller.abort() })`.
  O sinal desse controller é o sinal externo de `runWithDeadline`.
- **Rationale**: verificado. Quando o cliente aborta o `fetch`, `close` dispara com
  `writableEnded=false`; depois de uma resposta normal, dispara com `writableEnded=true`. O evento
  `close` do `req` não serve, porque no Node 22 ele dispara quando o corpo termina de ser lido.
- **Alternatives considered**: `req.on("aborted")`, obsoleto.

## R8. Tradução de erros e 404

- **Decision**: um middleware de erro final chama `toHttpError(err)`:

  | Erro | Status | Código |
  |---|---|---|
  | `InvalidBodyError` (local da camada HTTP, com as issues) ou `entity.parse.failed` | 400 | `INVALID_BODY` |
  | `entity.too.large` | 413 | `PAYLOAD_TOO_LARGE` |
  | `UnknownStrategyError` | 422 | `UNKNOWN_STRATEGY` |
  | `ExecutionTimeoutError` | 504 | `TIMEOUT` |
  | rota inexistente (catch-all antes do middleware) | 404 | `NOT_FOUND` |
  | qualquer outro, inclusive falha na validação da resposta | 500 | `INTERNAL` |

  Regras do middleware:
  - em 500, registra o erro completo no `stderr` e devolve só uma mensagem genérica;
  - com `res.headersSent` ou o cliente já desconectado, não escreve nada.

  `UnknownStrategyError` e `ExecutionTimeoutError` são `DomainError` em `src/domain/errors.ts`.
- **Rationale**: o Express 5 repassa ao middleware de erro as rejeições de handlers `async`
  (verificado: `throw` num handler async → 500 pelo middleware). Assim, o handler fica sem
  try/catch. O 404 padrão do Express é HTML (verificado), por isso o catch-all em JSON. O erro de
  validação do pedido é um erro de protocolo (constituição III): fica numa classe da camada HTTP,
  não no domínio.
- **Alternatives considered**: tratar cada erro dentro do handler, o que repetiria a tradução e
  misturaria status com fluxo.

## R9. Contrato da resposta

- **Decision**: `ChatResponse` é o próprio schema `RunResult` da 001/002 (`answer`, `trace`,
  `metrics`, `stoppedBy`, `error?`, `reflection?`). O handler faz `ChatResponse.parse(result)`
  antes de responder. Os corpos de erro passam por `ErrorBody.parse`.
- **Rationale**: atende ao FR-005 e ao SC-005 (corpo idêntico ao resultado) sem um segundo
  modelo de dados. O `z.object` do zod descarta chaves desconhecidas, então nada fora do contrato
  vaza. Uma falha nesse parse vira 500 (FR-007).
- **Alternatives considered**: um DTO HTTP próprio, que duplicaria o `RunResult` e poderia
  divergir dele.

## R10. Inicialização, base e configuração

- **Decision**: `npm run dev -- [--store json|memory|mysql]` (padrão `json`, flag validada com
  zod, como na arena).
  - `config/env.ts` ganha `loadServerEnv`, com `PORT` (inteiro de 1 a 65535, padrão 3000) e
    `HOST` (padrão `127.0.0.1`).
  - Antes do `listen`, validam-se o OpenRouter (`loadOpenRouterEnv`) e a base:
    - JSON: `store.load()`;
    - MySQL: `connectMysql`.
  - Qualquer falha → mensagem no `stderr` e exit 2, como na arena (FR-020).
  - A base é aberta **uma vez**, e `createTools(store)` também. O servidor nunca restaura o seed.
  - SIGINT e SIGTERM fecham o servidor e a conexão MySQL.
- **Rationale**: reaproveita a validação de ambiente e os erros da arena (`ConfigError`,
  `StoreUnavailableError`). Escutar em `127.0.0.1` por padrão segue a premissa de rede de
  confiança sem autenticação.
- **Alternatives considered**: reaproveitar o `openStore` da arena, cujo `fresh()` restaura a
  base antes de cada execução, o contrário do que o servidor precisa.

## R11. Testes de integração sem rede

- **Decision**: `src/http/server.test.ts` faz o seguinte:
  - sobe `createApp` com:
    - um catálogo falso (fábricas que devolvem estratégias determinísticas e registram as
      chamadas);
    - `deps` com um `ScriptedModel`, usado só pela reflexão;
    - `timeoutMs: 50`;
  - chama `listen(app, { port: 0, host: "127.0.0.1" })` e fala com o servidor pelo `fetch`
    nativo;
  - fecha o servidor no `after`.

  Estratégias falsas:
  - `answers`: devolve um `RunResult` fixo;
  - `partial`: devolve `iteration-limit` ou `error`;
  - `hangs`: espera o sinal, marca `aborted` e só faria uma "ação" se não estivesse abortada;
  - `throws`: lança, como faria um defeito;
  - `bad-contract`: devolve um resultado fora do contrato.

  Testes unitários novos:
  - `agents/index.test.ts`: catálogo e `resolveStrategy`;
  - `agents/deadline.test.ts`: tempo esgotado, sinal externo, limpeza do timer;
  - casos de interrupção em `react.test.ts`, `plan-and-execute.test.ts` e
    `reflection.test.ts`, com o `ScriptedModel`.
- **Rationale**: atende ao FR-022 e ao SC-008. O loopback não é rede externa. O limite de 50 ms
  mantém o teste do 504 rápido.
- **Alternatives considered**: `supertest`, dependência nova e desnecessária com o `fetch`
  nativo.

## R12. Pedidos simultâneos

- **Decision**: sem fila nem trava. Cada pedido cria a sua estratégia e o seu contador de
  chamadas; modelo, ferramentas e base são compartilhados.
- **Rationale**: o `ChatOpenAI` não guarda estado entre chamadas, e as métricas são por execução
  (callbacks por `run`). Disputas de gravação no arquivo JSON ficam fora do escopo (spec,
  Assumptions).
- **Alternatives considered**: serializar as gravações da base JSON, adiado.
