# Data Model: War room: a tela do plantão

Nada muda na base do servidor. Tudo aqui vive na página, fora a configuração, que fica no navegador.

## `ChatState`: estado da conversa (`chat/state.ts`)

| Campo | Tipo | Regra |
|---|---|---|
| `conversationId` | texto ou `null` | o da última resposta que trouxe um; `null` numa conversa nova |
| `items` | lista de `Item` | na ordem em que aconteceram; nunca reordenada |
| `phase` | `idle`, `waiting` ou `approval` | só `idle` aceita mensagem |
| `waitingSince` | instante ou `null` | preenchido só em `waiting` |

### `Item`

Todo item tem `id` e `at`, o instante em que entrou na conversa: a tela é um diário, com o horário ao lado de cada entrada.

| `kind` | Campos |
|---|---|
| `user` | `id`, `text` |
| `assistant` | `id`, `text`, `requestId`, `trace`, `partial` (`stoppedBy` diferente de `answer`) |
| `approval` (`ApprovalItem`) | `id`, `approvalId`, `requestId`, `action`, `args`, `status`, `decision`, `decidedAt`, `failure` |
| `error` | `id`, `failure`, `retryText` (a mensagem enviada, ou `null` numa decisão), `decision` (`approve` ou `deny`, ou `null` numa mensagem) |

### Transições da fase

| De | Acontecimento | Para |
|---|---|---|
| `idle` | enviar mensagem válida | `waiting` |
| `waiting` | 200 ou falha | `idle` |
| `waiting` | 202 | `approval` |
| `approval` | aprovar ou negar | `waiting` |
| `idle`, `approval` | nova conversa ou URL trocada | `idle`, sem itens nem `conversationId` |

Qualquer outro par é ignorado pelo reducer.

### `ApprovalItem.status`: situação do cartão

| De | Acontecimento | Para |
|---|---|---|
| `pending` | aprovar / negar | `approving` / `denying`, com `decision` e `decidedAt` |
| `approving` / `denying` | 200 ou 202 | `approved` / `denied` |
| `approving` / `denying` | 400, 404, 409 ou outro 4xx: recusada antes de executar | `unavailable`, com `failure` |
| `approving` / `denying` | sem resposta, 5xx ou formato inesperado | `unconfirmed`, e um item `error` com a mesma `decision` |

Nenhuma transição volta a `pending`. A chamada à API acontece só na saída de `pending`.

| Campo | Regra |
|---|---|
| `ApprovalItem.decision` | `approve` ou `deny`, a que a pessoa enviou; `null` só em `pending`. Nunca muda depois |
| `ApprovalItem.decidedAt` | o instante do acionamento; `null` só em `pending` |
| `ApprovalItem.failure` | a `Failure` da recusa; `null` fora de `unavailable` |

## `CallResult`: resultado de uma chamada (`api/client.ts`)

O cliente nunca lança: devolve um destes.

| `kind` | Quando | Dados |
|---|---|---|
| `reply` | 200 no formato | `requestId`, `conversationId`, `answer`, `partial`, `trace` |
| `pending` | 202 no formato | `requestId`, `conversationId` ou `null`, `approvalId`, `action`, `args` |
| `failure` | o resto | `Failure` |

### `Failure`

| `kind` | Quando | Dados |
|---|---|---|
| `api` | erro no formato da API | `status`, `code`, `requestId` se houver, `issues`, `toolsExecuted`, `timeoutSeconds`, `decision` (só num 409: a que já valia) |
| `unreachable` | a chamada não teve resposta, ou passou de 200 s | `url` |
| `unexpected` | resposta fora do formato | `status`, `url` |

Um `code` que a tela não conhece continua `api`, e recebe o texto genérico.

## `TraceItem`: evento do trace (`api/schemas.ts`)

Os 9 tipos e campos de `ChatTraceEvent` (`src/graph/trace.ts`): `summarize`, `route`, `fallback`, `thought`, `action`,
`observation`, `plan`, `critique` e `answer`, todos com `node`. O que não passa no schema vira
`{ type: "unknown", name, node, raw }`. A ordem da lista é a do servidor.

## `Settings`: configuração no navegador

| Campo | Chave | Valor | Sem valor, ou inválido |
|---|---|---|---|
| `apiUrl` | `opspilot.apiUrl` | URL normalizada | `http://127.0.0.1:3000` |
| `theme` | `opspilot.theme` | `light` ou `dark` | segue o sistema |

URL válida: `http` ou `https`, sem usuário, senha, parâmetros nem fragmento. Um caminho é aceito (API atrás de um prefixo), e a barra
final é retirada. Sem `localStorage`, o valor fica na memória da página, e a tela avisa.

## `CorsConfig.origins`: origens permitidas (servidor, `config/env.ts`)

`OPSPILOT_CORS_ORIGINS`: lista separada por vírgulas. Cada item é uma origem exata (`new URL(item).origin === item`), `http` ou
`https`. Vazia: `http://localhost:5173`.
