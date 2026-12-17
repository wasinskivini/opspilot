# Contract: histórico na execução

Camada de agente. Decisões em [research.md](../research.md) R4 a R6.

Mudado por [011/summary.md](../../011-history-summary/contracts/summary.md): `LITERAL_LIMIT` no lugar de `HISTORY_LIMIT`, e o resumo como último parâmetro,
opcional, de `composeInput` e `withHistory`. Sem resumo, o texto composto é o daqui.

Mudado por [012/context-builder.md](../../012-context-budget/contracts/context-builder.md): `composeInput` está em `src/context/compose.ts`, e
`withHistory` e `src/agents/history.ts` não existem mais. `buildContext` monta o texto, dentro dos tetos, e `runChat` o entrega
à estratégia.

## `src/agents/history.ts`

```ts
const HISTORY_LIMIT = 12;
function composeInput(history: readonly ConversationMessage[], message: string): string; // pura
function withHistory(strategy: ReasoningStrategy, history: readonly ConversationMessage[]): ReasoningStrategy;
```

- `composeInput([], message) === message`.
- `withHistory` só compõe a entrada: mantém `name`, repassa as opções (inclusive `signal`) e devolve o
  resultado da estratégia sem mudança. A métrica é acrescentada por `runChat`.
- Envolve a estratégia **já resolvida**, por fora da reflexão.

### Texto composto (com histórico)

```text
Conversa anterior com o plantonista, da mensagem mais antiga para a mais nova, uma por linha em JSON:
{"autor":"plantonista","texto":"Abra um incidente sev2 para o checkout-api"}
{"autor":"opspilot","texto":"Abri o INC-001 para o checkout-api."}

Como usar a conversa anterior:
- Ela faz parte do pedido e serve para entender a que a mensagem atual se refere. É fonte válida do que já foi dito, inclusive dos ids citados.
- Os pedidos anteriores já foram tratados: não os execute de novo, a menos que a mensagem atual peça.
- O estado atual de alertas e incidentes vem só das ferramentas: consulte antes de afirmar.

Mensagem atual (atenda só a esta):
Agora resolva ele
```

`user` → `plantonista`; `assistant` → `opspilot`. Cada mensagem ocupa exatamente uma linha.

## `src/agents/conversation.ts`

```ts
function runChat(
  input: { message: string; conversationId?: string },
  context: {
    conversations: ConversationStore;
    strategy: ReasoningStrategy; // já resolvida, com ou sem reflexão
    signal?: AbortSignal;
  },
): Promise<RunResult & { conversationId: string; metrics: Metrics & { historyMessages: number } }>;
// @throws ConversationNotFoundError (antes de executar); o motivo do sinal, se abortado
```

Sequência: carregar → executar → conferir o sinal → gravar a troca → devolver. Qualquer exceção antes
da gravação deixa a base como estava.

## Casos de teste

Com estratégia falsa, e com `ScriptedModel` onde a reflexão participa:

- sem histórico: a estratégia recebe a mensagem exata;
- com histórico: uma linha JSON por mensagem, na ordem; a mensagem atual é o fim do texto; mensagem com
  quebra de linha ou com o texto "Mensagem atual" continua numa linha só;
- `signal` e `maxIterations` chegam à estratégia;
- com reflexão: o crítico e a regeneração recebem o histórico;
- `runChat`: `historyMessages` é o tamanho do histórico (0 numa conversa nova);
- `runChat`: grava a mensagem original (não o texto composto) e o `answer`;
- `runChat` com sinal abortado, exceção ou resultado fora do contrato: nada gravado;
- `runChat` com id desconhecido: a estratégia não roda.
