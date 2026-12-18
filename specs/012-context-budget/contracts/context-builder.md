# Contract: `buildContext`

> **Mudado na 021**: `BuildInput` ganha `preface?`, um texto que vai antes da mensagem atual, na mesma seção e sem corte nem
> teto. O A2A o usa para dizer ao modelo quem pede e com que permissão ([021/research.md](../../021-a2a-server/research.md),
> R6). Ele não entra na conversa guardada.

Tipos em [data-model.md](../data-model.md), decisões em [research.md](../research.md).

## `src/context/context-builder.ts`

```ts
const ContextBudget: z.ZodType<{ summary: number; history: number; memories: number }>;
const DEFAULT_CONTEXT_BUDGET: ContextBudget; // 200, 1.200 e 300
const ContextCuts: z.ZodType<{ messages: number; memories: number; summary: boolean }>;

function buildContext(input: BuildInput, budget: ContextBudget): BuildContext;
function cutsOf(context: Pick<BuildContext, "breakdown">): ContextCuts;
```

Cada seção é uma entrada com itens, teto e regra de corte; `fitToBudget` aplica as duas coisas, e a montagem junta o que ficou.
Com teto 0, a seção sai, qualquer que seja a regra.

Pura: quem busca o resumo, as mensagens e os fatos é `runChat`. Nunca lança. Não importa nada de `src/agents/` nem de `src/http/`.

| Seção | Teto | Regra de corte |
|---|---|---|
| mensagem atual | não tem | nunca |
| resumo | `budget.summary` | `never`: vai inteiro. Já é guardado dentro do teto (`summaryCap`, `src/agents/summary.ts`) |
| janela | `budget.history` | `oldestFirst`: sai a mensagem mais antiga, inteira, até caber. Se nem a mais recente couber, fica o começo dela, com `…` |
| memórias | `budget.memories` | `lowestScoreFirst`: sai o fato de menor `score`, inteiro, até caber. Em empate, o mais antigo e, na mesma hora, o de `id` menor |

As instruções do sistema e as ferramentas ficam nas estratégias e não passam por aqui.

## Texto montado

Ordem, rótulos e regras de [011/summary.md](../../011-history-summary/contracts/summary.md) e
[008/memory.md](../../008-semantic-memory/contracts/memory.md): fatos, resumo, mensagens e mensagem atual. Sem cortes, o texto é
idêntico ao de antes.

Uma seção vazia sai com os seus rótulos e regras:

| O que sobrou | Texto |
|---|---|
| nada | só a mensagem atual |
| só mensagens | como na 007, sem nada sobre resumo |
| só resumo (novo) | o resumo, com o rótulo `Resumo do começo da conversa com o plantonista, em JSON:`, as regras de uso e a mensagem atual, sem o rótulo das mensagens |

## Apoio

- `src/context/compose.ts`: `composeInput`, `composeWithMemories` e `messageLine`, movidas de `src/agents/` sem mudança de texto,
  salvo o caso "só resumo". Em produção, só `buildContext` e `summary.ts` (`messageLine`) as usam.
- `src/context/clip.ts`: `clipText(text, maxTokens)`, a `clipSummary` da 011 com o teto como parâmetro, usada ao guardar o resumo. Com 0,
  devolve `""`.
  `clipStart(text, maxTokens)` fica com o começo do texto e `…`, sem metade de emoji: é o corte da mensagem mais recente.

## Uso em `src/agents/`

- `runChat`: carregar → recall e resumo → **`buildContext`** → executar com `text` → gravar a mensagem original.
- `contextParts(context: BuildContext, tools)`: as partes vêm prontas do builder.
- `withHistory`, `withMemories` e `src/agents/history.ts` deixam de existir. `LITERAL_LIMIT` vai para `summary.ts`.

Delta do contrato das estratégias: nenhum.

## Casos de teste

- **sem cortes**: texto idêntico ao das funções de composição, em todas as combinações de resumo, mensagens e fatos;
- **janela**: teto que cabe exato; um token a menos tira a mais antiga; tetos decrescentes; mensagem curta atrás de uma longa
  também sai; a mais recente sozinha acima do teto; emoji no ponto do corte; zero;
- **memórias**: sai o de menor `score`, mesmo com a lista fora de ordem; empate; ordem mantida; o mais próximo não cabe → nenhum;
  zero;
- **resumo**: inteiro com qualquer teto acima de zero; zero;
- **breakdown**: teto, tokens, itens enviados e cortados por seção; mensagem cortada em parte; seções ausentes;
- **independência**: estourar uma seção não muda as outras;
- **intocáveis**: mensagem de 4.000 caracteres inteira com todos os tetos em 0;
- **propriedades**, com entradas geradas por semente fixa: teto respeitado, sem buracos, menor contido no maior, invariante das
  partes, mesma entrada → mesma saída, entrada não modificada;
- **estratégias** (`runChat` com tetos baixos): ReAct, plan-and-execute, reflexão e regeneração recebem o mesmo texto;
- **011**: mensagem cortada da janela entra no resumo seguinte; o ritmo dos resumos não muda; a base não muda;
- **tempo**: menos de 10 ms no pior caso.
