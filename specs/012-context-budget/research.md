# Research: Orçamento de contexto por seção

Medições de 2026-12-14, com um protótipo sobre o código do projeto e os tamanhos das mensagens da base local (só tamanhos,
sem textos). Nenhuma chamada ao modelo.

## R1. Onde montar o contexto

- **Decision**: `buildContext`, em `src/context/context-builder.ts`, recebe o resumo, as mensagens, os fatos, a mensagem atual
  e os tetos, e devolve o texto pronto. `runChat` o chama uma vez e entrega o texto à estratégia já resolvida. Os decoradores
  `withHistory` e `withMemories` saem.
- **Rationale**: o `/chat` tem um caminho só até as estratégias, então o que é montado ali vale para todas, atuais e futuras, com
  e sem reflexão (FR-001). Manter os decoradores deixaria dois jeitos de montar o mesmo texto, um deles sem tetos.
- **Camadas**: `src/context/` não importa `src/agents/`. Por isso, os textos de composição (`composeInput`,
  `composeWithMemories` e `messageLine`) vão para `src/context/compose.ts`, sem mudar uma letra. `src/agents/history.ts` fica
  vazio e é removido; `LITERAL_LIMIT` passa para `summary.ts`, que é quem o aplica.
- **Alternatives considered**: um decorador a mais com os tetos (não veria o resumo, as mensagens e os fatos separados); cortar
  dentro de cada decorador (os tetos e os cortes ficariam espalhados).

## R2. "System intocável"

- **Decision**: as instruções do sistema continuam em cada estratégia. O builder não as recebe, então não tem como cortá-las. A
  mensagem atual passa por ele sem mudança.
- **Rationale**: o plan-and-execute usa quatro instruções diferentes, e a reflexão, mais duas, escolhidas a cada chamada. Passar
  todas pelo builder só para devolvê-las iguais acrescentaria código sem efeito.
- **Alternatives considered**: o builder montar a lista de mensagens inteira, com a de sistema (mudaria o contrato das
  estratégias, a arena e o bench, contra a FR-021).

## R3. O que cada teto conta

- **Decision**: a soma de `estimateTokens` de cada item: o conteúdo da mensagem, o texto do fato e o texto do resumo.
- **Rationale**: é a regra da FR-006. Somar item a item, com cada um arredondado para cima, nunca passa do teto. Se rótulos e
  regras contassem, um resumo no limite de 200 seria sempre cortado.
- **Diferença para as métricas**: `contextBreakdown` mede o texto enviado, com rótulos, autoria e escapes, então `history` pode
  ficar acima da soma dos tetos. O contrato explica.

## R4. Ordem de corte

- **Decision**:
  - **janela**: da mais nova para a mais antiga, para na primeira que não cabe;
  - **memórias**: da maior proximidade para a menor, para na primeira que não cabe. Em empate, o fato mais novo tem
    preferência. Os que ficam mantêm a ordem em que vieram;
  - **resumo**: nunca. Decisão do usuário em 2026-12-14, no esboço do builder: ele já é guardado dentro do teto. Desde
    2026-12-15, esse teto é o de `CONTEXT_BUDGET_SUMMARY` (antes, 200 fixos), aplicado quando o resumo é feito;
- **Rationale**: parar na primeira que não cabe, em vez de pular para uma menor, evita buracos na conversa e faz um teto menor
  manter sempre parte do que o maior mantinha. **(medido)** as regras valeram em 16.400 montagens com tamanhos, proximidades e
  tetos sorteados.
- **Proximidade**: `recall` já devolve `score`; `recallOrNothing` só o escondia no tipo. O builder ordena por ele em vez de
  confiar na ordem da lista.
- **Corte do resumo**: a função da 011 vira `clipText(text, maxTokens)`, em `src/context/clip.ts`, usada só ao guardar o
  resumo. **(medido)** com 200, o resultado é igual ao atual em 3.000 textos.
- **Alternatives considered**: encaixar o máximo de itens (um fato pouco próximo tomaria o lugar de um mais próximo só por ser
  curto).

## R4.1. Esboço do usuário e o que foi adaptado

O esboço descreve cada seção com teto e regra de corte, `fitToBudget`, a montagem e um breakdown por seção. O código segue essa
forma, com quatro adaptações:

| No esboço | No código | Motivo |
|---|---|---|
| `conversations.summaryOf`, `lastMessages` e `memories.recall` dentro do builder | `runChat` busca e passa os dados | o recall é assíncrono e pode falhar sem derrubar o pedido; o resumo pode ser refeito na hora; e a constituição pede funções puras (VI) |
| `section("system", SYSTEM_PROMPT, …, cut: "never")` | fora do builder | não há um `SYSTEM_PROMPT` só: são sete instruções, escolhidas a cada chamada (R2). Nunca são cortadas, e o peso delas sai em `contextBreakdown.instructions` |
| `lastMessages(…, 8)` | de 8 a 14 | decisão do usuário, consultado em 2026-12-14: manter a da 011 |
| regras de corte em texto | funções `never`, `oldestFirst` e `lowestScoreFirst` | o TypeScript confere que cada regra combina com o tipo da seção |

## R5. A mensagem mais recente não cabe

- **Decision**: fica o começo dela, terminado em `…`, ocupando o teto inteiro.
- **Rationale**: a mais recente é sempre uma resposta do copiloto, e o começo costuma trazer a conclusão e os ids. A marca de um
  caractere cabe até num teto de 1 token. O corte não deixa metade de um emoji.
- **Com teto 0**: a seção some.

## R6. Quanto cabe em 1.200

Na base local, as respostas do copiloto têm em média 657 caracteres e no máximo 1.448. A amostra é pequena: 5 trocas.

| Tamanho das respostas | Mensagens no ciclo da 011 → enviadas |
|---|---|
| 300 caracteres | 8, 10, 12, 14 → todas |
| 657 (média) | 8, 10, 12, 14 → 8, 10, 12, **12** |
| 1.448 (maior) | 8, 10, 12, 14 → **6** em todos |

- **Consequência**: com respostas médias, o padrão corta uma troca por ciclo, no último turno antes do resumo. Com respostas
  longas, cabem 3 turnos, e uma mensagem pode ficar até 4 fora do prompt antes de entrar no resumo.
- **Decision**: manter 1.200, como pedido. `metrics.contextCuts` mostra quando está apertado.
- **Memórias**: três fatos no tamanho máximo (500 caracteres) somam 375 tokens. O de menor proximidade sai.

## R7. Configuração

- **Decision**: `loadContextEnv` em `src/config/env.ts`, com zod, no padrão de `PORT`. Só `src/index.ts` a usa. `budget` é opção
  obrigatória de `createApp` e de `runChat`.
- **Rationale**: obrigatória, a falta dela é erro de compilação, e não um teto ignorado em silêncio. Arena, bench e MCP não leem
  as variáveis: um valor errado nelas não os impede de rodar.
- **(medido)** ausente, vazio e só espaços → padrão; `0` e `500` → aceitos; `-1`, `1.5`, `abc` e números fora do alcance →
  recusados com a mesma mensagem.

## R8. Métricas

- **Decision**: `metrics.contextCuts: { messages, memories, summary }`. `messages` inclui a que foi cortada em parte, e
  `summary` só é verdadeiro com o teto zero. Sai do breakdown por seção do builder, por `cutsOf`.
- **Rationale**: foi a escolha do usuário, e só `/chat` a tem: `Metrics` e `RunResult` não mudam. As mensagens barradas pelo
  limite de 16 da 011 não contam, porque não saíram por orçamento.
- **`historyMessages`**: as que foram no pedido, inclusive a cortada em parte.

## R9. Custo

**(medido)** 0,2 ms para montar o pior caso: 16 mensagens e uma mensagem atual de 4.000 caracteres cada, com resumo. A meta é
10 ms.

## Riscos

| Risco | O que o contém |
|---|---|
| Mensagem invisível até o próximo resumo | `contextCuts.messages`; aumentar `CONTEXT_BUDGET_HISTORY` |
| Variável com nome errado ignorada sem aviso | nome desconhecido com o prefixo `CONTEXT_BUDGET_` impede a subida (FR-013a) |
| Fato cortado não pode ser apagado pelo copiloto nesse pedido | só acontece com mais de 300 tokens em até 3 fatos |
| Estimativa abaixo do real (14% a 26%, 010) | documentado: 1.200 estimados são de 1.400 a 1.620 reais |
