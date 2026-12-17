# Contract: withReflection

Decorador sobre o contrato `ReasoningStrategy` da feature 001
([reasoning-strategy.md](../../001-reasoning-core/contracts/reasoning-strategy.md)). Tipos em
[data-model.md](../data-model.md).

```ts
function withReflection(strategy: ReasoningStrategy, options: ReflectionOptions): ReasoningStrategy;

interface ReflectionOptions {
  model: BaseChatModel;      // a mesma instância das estratégias (fábrica única, temperatura 0)
  maxReflections?: number;   // inteiro ≥ 0; padrão 2
  now?: () => number;        // relógio da latência
}

// A estratégia devolvida:
//   name = `reflect:${strategy.name}`
//   run(input, options) → RunResult com `reflection: { approved: boolean | null, regenerations }`
```

## Garantias

1. `run` **nunca lança** por falha do modelo (base, crítico ou regeneração). Valem as garantias 1,
   3, 4 e 5 da 001.
2. A base roda **uma vez**, com `input` e `options` sem alteração.
3. Se a base terminar com `stoppedBy ≠ "answer"`, o resultado é o da base, com `reflection =
   { approved: null, regenerations: 0 }` e nenhuma chamada extra.
4. Cada resposta (a da base e cada regenerada) é avaliada pelo crítico exatamente uma vez.
5. A regeneração é uma única chamada ao modelo **sem ferramentas**: nenhuma ação da base se
   repete.
6. `regenerations ≤ maxReflections`. Chamadas extras = `2 × regenerations + 1` quando todas as
   avaliações terminam; no pior caso, `2 × maxReflections + 1`.
7. `metrics.llmCalls` = chamadas da base + avaliações + regenerações, inclusive as que falharam.
   `metrics.latencyMs` vai do início ao fim do `run`.
8. Em falha do crítico ou da regeneração: `stoppedBy: "error"`, `error` preenchido, trace e
   métricas preservados, `answer` = última resposta gerada.
9. Um veredito sem `approved` booleano é falha, nunca aprovação.

**Exceção à garantia 2 da 001**: numa estratégia refletida, o trace tem um evento `answer` por
tentativa e termina com a `critique` da última resposta avaliada. `result.answer` é sempre o
texto do último evento `answer`.

## Sequência do trace

```text
<trace da base, terminando em answer>
critique { verdict: "aprovada" | "reprovada", text: feedback, remainingSteps: [] }
( answer { text: resposta regenerada }
  critique { verdict, text, remainingSteps: [] } )*
```

## Prompts (resumo)

- **Crítico**: recebe a pergunta, a resposta e as observações da base (`ferramenta → resultado`
  ou `ferramenta → ERRO: msg`, até 4000 caracteres cada; se não houver observações, isso é dito
  explicitamente). Reprova só por (a) fato sem suporte ou contraditório, (b) ação afirmada que
  não aparece nas observações, (c) pedido não respondido. Não reprova por estilo, formato ou
  sugestões extras.
- **Regeneração**: recebe a pergunta, as mesmas observações, a resposta reprovada e o feedback.
  Reescreve a resposta usando só as observações e diz o que não foi possível verificar.
