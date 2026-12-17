# Contract: módulos da medição

Tipos em [data-model.md](../data-model.md). Decisões em [research.md](../research.md).

Estendido por [011/summary.md](../../011-history-summary/contracts/summary.md): `contextParts` recebe também o resumo, que conta em `history`, e
`readMessageTokens` lê o uso de uma mensagem.

Mudado por [012/context-builder.md](../../012-context-budget/contracts/context-builder.md): a assinatura é `contextParts(context: BuildContext, tools)`. As
partes vêm prontas de `buildContext`, já dentro dos tetos.

Mudado na 013 ([router.md](../../013-unified-graph/contracts/router.md)): no `/chat`, o mesmo medidor acompanha também a chamada
do roteador. `promptTokens` e as fontes somam o prompt do roteador (em `instructions`), a ferramenta `route` (em `tools`) e o
texto montado, enviado de novo (em `history`, `memories` e `message`).

## `src/context/tokens.ts`

```ts
const CONTEXT_SOURCES: readonly ["instructions", "tools", "history", "memories", "message", "execution"];
const ContextBreakdown: z.ZodType<Record<(typeof CONTEXT_SOURCES)[number], number>>;

function estimateTokens(text: string): number;           // Math.ceil(text.length / 4); "" → 0
function readPromptTokens(output: LLMResult): number | null; // usage_metadata.input_tokens ≥ 1, senão null
```

Puras, nunca lançam. Não importam nada de `src/agents/` nem de `src/http/`.

## `src/agents/context-meter.ts`

```ts
interface ContextParts { composed: string; memories: string; history: string; message: string; toolList: string }

/** As partes do texto composto do pedido. Pura. */
function contextParts(message: string, context: { history?; facts?; tools }): ContextParts;

/** Cada texto da chamada em exatamente uma fonte. Pura. */
function splitContext(messages: BaseMessage[], tools: unknown, parts: ContextParts): Record<ContextSource, string>;

class ContextMeter extends BaseCallbackHandler {
  constructor(parts: ContextParts);
  total(): { promptTokens: number | null; contextBreakdown: ContextBreakdown };
}
```

Um medidor por pedido. `awaitHandlers` ligado, como no `LlmCallCounter`.

| Texto da chamada | Fonte |
|---|---|
| mensagem de sistema, sem `toolList` | `instructions` |
| `toolList` dentro da mensagem de sistema | `tools` |
| `JSON.stringify` das ferramentas e formatos de resposta | `tools` |
| partes de `composed` numa mensagem humana | `memories`, `history`, `message` |
| resto dessa mensagem humana, ou mensagem humana sem `composed` | `execution` |
| mensagem do modelo: texto, nome e argumentos das chamadas | `execution` |
| resultado de ferramenta | `execution` |

Ficam de fora: papéis, ids de chamada e a escolha de ferramenta.

## `src/agents/prompts.ts`

`describeTools(tools)`: uma linha `- nome: descrição` por ferramenta, como o plan-and-execute já monta.

## Contrato das estratégias

Delta de [001/reasoning-strategy.md](../../001-reasoning-core/contracts/reasoning-strategy.md): toda estratégia
repassa `options.callbacks` a todas as suas chamadas ao modelo. Sem isso, `promptTokens` vem `null`, e as fontes, 0.

## Casos de teste

- **tokens**: vazio, 1, 4 e 5 caracteres, acentos, emoji; uso presente, ausente, 0, negativo, fracionário e saída sem
  mensagem;
- **splitContext**: cada linha da tabela; mensagem que imita os marcadores; mensagem curta que se repete no texto; sem
  histórico, sem memórias;
- **ContextMeter**: soma de 3 chamadas; uma sem uso → `null`; chamada com erro fora das duas métricas; nenhuma
  chamada; dois medidores simultâneos não se misturam;
- **nada sobra** (`ChatOpenAI` real com `fetch` falso): a soma dos caracteres separados é igual à do corpo enviado, em
  ReAct, plan-and-execute com e sem replanner, e reflexão com regeneração;
- **nada muda**: o corpo enviado é o mesmo com e sem medidor; medidor que lança não derruba a execução;
- **runChat e HTTP**: métricas com e sem histórico, memórias, ferramentas e `reflect`; resposta parcial por limite e
  por falha; aprendizado fora da conta; corpos de erro iguais; nenhum texto em `metrics`;
- **tempo**: mensagem e histórico no máximo, menos de 10 ms somados.
