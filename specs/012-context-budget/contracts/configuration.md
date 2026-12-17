# Contract: variáveis `CONTEXT_BUDGET_*`

Lidas só por `npm run dev`, na subida. Arena, bench, MCP e os demais comandos as ignoram.

| Variável | Padrão | Limita |
|---|---|---|
| `CONTEXT_BUDGET_SUMMARY` | `200` | o resumo guardado, quando é feito; o pedido de resumo pede 3/4 do teto. Na montagem, ele nunca é cortado. `0` tira o resumo do pedido, e ele continua sendo guardado com 200 |
| `CONTEXT_BUDGET_HISTORY` | `1200` | as mensagens recentes, por inteiro |
| `CONTEXT_BUDGET_MEMORIES` | `300` | os fatos lembrados sobre a pessoa |

- Em tokens estimados: 1 a cada 4 caracteres do conteúdo, sem rótulos. O uso real tende a ser maior.
- Inteiro a partir de 0. `0` remove a seção. Ausente ou em branco: o padrão.
- Um resumo guardado com um teto maior que o atual vai inteiro até ser refeito.
- Qualquer outra variável preenchida com o prefixo `CONTEXT_BUDGET_` também impede a subida, porque o zod a ignoraria sem
  aviso. Não há teto para as instruções do sistema nem para as ferramentas: elas nunca são cortadas.
  `CONTEXT_BUDGET_WINDOW` foi o nome da janela até 2026-12-15.
- Valor inválido: o servidor não sobe, sai com código 2 e escreve no stderr, sem mostrar o valor:

```text
Configuração inválida:
  - CONTEXT_BUDGET_HISTORY: deve ser um inteiro a partir de 0
Preencha o .env a partir do .env.example.
```

Com nomes desconhecidos, primeiro vêm os valores inválidos, depois os nomes, em ordem alfabética:

```text
Configuração inválida:
  - CONTEXT_BUDGET_SYSTEM: não existe, porque as instruções do sistema nunca são cortadas; as válidas são CONTEXT_BUDGET_SUMMARY, CONTEXT_BUDGET_HISTORY e CONTEXT_BUDGET_MEMORIES
  - CONTEXT_BUDGET_TOOLS: não existe; as válidas são CONTEXT_BUDGET_SUMMARY, CONTEXT_BUDGET_HISTORY e CONTEXT_BUDGET_MEMORIES
  - CONTEXT_BUDGET_WINDOW: foi renomeada para CONTEXT_BUDGET_HISTORY
Preencha o .env a partir do .env.example.
```

`loadContextEnv(env): ContextBudget`, em `src/config/env.ts`.

## Casos de teste

Ausentes, em branco, válidas, só uma definida, `0`, `-1`, `1.5`, `abc`, número fora do alcance e duas inválidas ao mesmo tempo
(as duas aparecem na mensagem, e nenhum valor). Nomes desconhecidos: genérico, `CONTEXT_BUDGET_SYSTEM`,
`CONTEXT_BUDGET_WINDOW`, em branco (ignorado), outro prefixo (ignorado), junto com um valor inválido, e o `.env` de quatro
linhas do usuário. Resumo: teto 100 (pede 75, guarda até 100), teto 400, padrão idêntico ao prompt da 011, `summaryCap(0)`
e teto inválido no `createSummarizer`.
