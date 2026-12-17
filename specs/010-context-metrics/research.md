# Research: Medição de contexto

Medições de 2026-12-14, com o `ChatOpenAI` real, o `fetch` trocado e as estratégias do projeto. Nenhuma chamada ao
OpenRouter.

## R1. De onde vem o uso real

- **Decision**: ler `usage_metadata.input_tokens` da mensagem devolvida pelo LangChain, no evento de fim de cada
  chamada.
- **Rationale**: **(medido)** o valor chega nas duas estratégias, no crítico e na regeneração, inclusive com saída
  estruturada, em que a mensagem não fica visível para quem chamou. As estratégias não usam streaming, então não é
  preciso pedir o uso à parte. Segundo a
  [documentação do OpenRouter](https://openrouter.ai/docs/use-cases/usage-accounting), a contagem usa o tokenizer do
  próprio modelo, e a cobrança se baseia nela.
- **Uso ausente**: **(medido)** sem `usage` na resposta, `usage_metadata` vem sem `input_tokens`. A leitura com zod
  exige um inteiro maior que 0 e devolve `null` no resto.
- **Alternatives considered**: ler das mensagens do grafo (perde planejador, replanner e crítico, que devolvem só o
  objeto estruturado); consultar a API de geração do OpenRouter por id (uma requisição a mais por chamada).

## R2. Como observar as chamadas sem mudar as estratégias

- **Decision**: `RunOptions` ganha `callbacks`, e as estratégias e a reflexão o somam ao `LlmCallCounter` que já
  passam ao modelo. `runChat` cria um medidor por pedido. `Metrics` e `RunResult` não mudam.
- **Rationale**: é uma linha em cada um dos três arquivos, passa pelos decoradores de histórico e memória, que já
  repassam as opções, e isola pedidos simultâneos. A arena e o bench não passam callbacks, então a saída deles não
  muda (FR-015). O aprendizado e o cálculo de proximidade ficam fora sem nenhuma regra (FR-003).
- **Alternatives considered**: pôr as métricas em `Metrics` (mudaria a arena e o bench, que não sabem separar
  histórico de mensagem); callback no modelo compartilhado (misturaria pedidos simultâneos e o aprendizado);
  `AsyncLocalStorage` (dependência escondida); embrulhar o modelo (o LangChain perde `bindTools`).
- **Estratégia que não repassa `callbacks`**: o medidor não vê chamadas, e o resultado é `null` e zeros, nunca um
  número errado. O repasse passa a fazer parte do contrato das estratégias.

## R3. Como atribuir cada texto a uma fonte

- **Decision**: no início de cada chamada, o callback recebe as mensagens e as ferramentas. A separação é:
  - mensagem de sistema: `instructions`, menos a lista de ferramentas que o planejador e o replanner escrevem no
    prompt, que vai para `tools`;
  - ferramentas e formatos de resposta (`invocation_params.tools`): `tools`;
  - mensagem humana: dentro dela está o texto composto do pedido, que é `memórias + histórico + mensagem`. Cada
    parte vai para a sua fonte, e o que sobra em volta vai para `execution`;
  - mensagens do modelo, com nome e argumentos das chamadas de ferramenta, e resultados: `execution`.
- **Rationale**: **(medido)** o que o callback vê é igual ao corpo enviado, textos e ferramentas. No protótipo, a
  soma das fontes foi idêntica aos caracteres enviados nos 5 cenários: ReAct com e sem histórico,
  plan-and-execute com e sem replanner, e reflexão com uma regeneração. O texto composto é procurado inteiro e
  dividido por posição, então uma mensagem que imita os marcadores continua em `message`.
- **Lista de ferramentas no prompt**: hoje é montada dentro do plan-and-execute. Passa a vir de `describeTools`, em
  `prompts.ts`, usada também pelo medidor. O texto enviado não muda.
- **Rótulos** como "Pedido original:" e "Passos já executados:": contam em `execution`. São poucos caracteres e só
  existem em volta do que a execução produziu.
- **Alternatives considered**: marcar cada trecho na origem (exigiria mudar todos os prompts e o formato das
  mensagens); estimar só a primeira chamada (contraria a decisão do usuário).

## R4. Estimativa

- **Decision**: `Math.ceil(text.length / 4)`. É aplicada ao texto de cada fonte em cada chamada, e os resultados são
  somados.
- **Rationale**: é a regra pedida. Contar por chamada faz um conteúdo reenviado 3 vezes valer exatamente 3 vezes.
  `length` conta um emoji como 2, o que está mais perto do custo real dele em tokens do que 1.
- **Alternatives considered**: um tokenizer (`tiktoken`): dependência nova e errado para modelos de outras famílias,
  que o `openrouter/free` sorteia.

- **Erro medido** (2026-12-14, modelo real): de -13,7% a -26,2% em 12 pedidos, sempre abaixo do real. Numa conversa de 8
  turnos, -21,4%. Detalhes em [tasks.md](./tasks.md), T026.

## R5. Uso incompleto

- **Decision**: só contam as chamadas respondidas, nas duas métricas. Se uma delas não informar o uso, ou se não
  houver nenhuma, `promptTokens` é `null`.
- **Rationale**: **(medido)** uma chamada recusada com 429 termina no evento de erro, sem uso. Uma soma incompleta
  pareceria um contexto pequeno. As novas tentativas internas do LangChain fazem parte da mesma chamada.
- **Falha no medidor**: o LangChain captura erros de callback e segue a execução, o que um teste confirma (FR-013).

## R6. Script da conversa longa

- **Decision**: `src/scripts/conversa-longa.sh [turnos] [url]`, com padrão 8 e `http://127.0.0.1:3000`, e
  `npm run conversa-longa`. Usa `curl` e `jq`, monta o corpo com `jq` e imprime uma tabela.
- **Rationale**: é o arquivo pedido. Fica em `src/scripts/` para que o teste entre no padrão `src/**/*.test.ts`. O
  macOS traz o bash 3.2, então nada de recursos da 4. Os nomes das colunas não têm acento, porque o `printf` dele
  alinha por bytes.
- **Sem ler `.env`**: se `PORT` ou `HOST` forem outros, a pessoa informa a url.
- **Coluna a mais**: a soma de `contextBreakdown` ao lado do valor real mede o SC-005 numa só conversa, sem gastar
  cota de novo.
- **Alternatives considered**: script TypeScript (o pedido é um `.sh`); ler as métricas do log do servidor (não são
  registradas).

## R7. Custo da medição

- **Decision**: sem opção para desligar.
- **Rationale**: **(medido)** de 0,2 a 0,8 ms por pedido, com até 297 mil caracteres em 5 chamadas. A meta é 10 ms.

## Achado para quem for usar a métrica

As definições das ferramentas pesam cerca de 1.440 tokens estimados **em cada chamada** que as leva, mais que as
instruções, a mensagem e 3 fatos juntos. Num primeiro turno do ReAct com 2 chamadas, são 2.881 de cerca de 3.400
tokens. Com histórico de mensagens curtas, as ferramentas continuam sendo a maior fonte.
