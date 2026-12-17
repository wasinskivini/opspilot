# Research: Resumo do histórico da conversa

Medições de 2026-12-14, com o código do projeto, o `ChatOpenAI` real de `fetch` trocado e uma base SQLite temporária.
Nenhuma chamada ao OpenRouter. O que depende do modelo real está em R9.

## R1. Onde guardar o resumo

- **Decision**: tabela `conversation_summaries` criada pelo `SqliteConversationStore`, na conexão que ele já tem. Uma
  linha por conversa, com a última mensagem coberta (`covered_until`, que é um `messages.id`).
- **Rationale**: resumo e mensagens são lidos juntos e só fazem sentido juntos. O DDL é `IF NOT EXISTS`, e `openSqlite`
  confere várias tabelas: **(medido)** uma base só com `messages` ganha a tabela ao abrir e mantém os dados (FR-016). O
  seed e o `restore` só conhecem as tabelas de operação.
- **Por que um id, e não uma contagem**: as conversas se intercalam em `messages`, então os ids de uma conversa não são
  contíguos. `id > covered_until` funciona assim mesmo, usa o índice que já existe **(medido)** e continua certo se duas
  trocas forem gravadas ao mesmo tempo.
- **Sem `CHECK` de tamanho máximo**: o teto é regra do agente. Numa tabela já criada, mudá-lo exigiria recriá-la.
- **Alternatives considered**: store e conexão próprios, como as memórias (duas leituras que podem divergir); coluna em
  `messages` (muda a estrutura de uma tabela existente); guardar todas as versões do resumo (fora do escopo).

## R2. Como ler a conversa

- **Decision**: `load(id)` substitui `lastMessages(id, limit)`. Devolve o resumo, ou `null`, e todas as mensagens ainda
  não cobertas, com o id. Lê primeiro o resumo e depois as mensagens.
- **Rationale**: com a regra nova, um limite fixo na consulta esconderia mensagens pendentes. Nessa ordem de leitura, um
  resumo gravado por outro processo no meio só faz aparecer mensagens a mais, nunca a menos. `runChat` era o único uso de
  `lastMessages` fora dos testes.
- **Custo**: **(medido)** 0,5 ms para 1.000 mensagens pendentes de 1.000 caracteres e 6,4 ms para 5.000. Só uma conversa
  antiga e muito longa chega perto disso, e a cada pedido são 40 a menos.
- **Alternatives considered**: manter `lastMessages` ao lado (método sem uso em produção); buscar só as 40 mais antigas e
  as 16 mais novas (duas consultas e um buraco no meio, para economizar milissegundos).

## R3. Quando resumir e o que vai literal

- **Decision**: função pura sobre as mensagens não cobertas. As que sobram fora das 8 últimas são as pendentes; com 8 ou
  mais, resume as mais antigas, até 40. Vão literais as não cobertas depois disso, no máximo as 16 últimas.
- **Rationale**: **(medido)** em simulação com a base real:

| Cenário | Resultado |
|---|---|
| 20 turnos, outra conversa intercalada, base reaberta no 11º | resumos nos turnos 9, 13 e 17, de 8 mensagens cada |
| mensagens literais por turno | 0, 2, 4, 6, 8, 10, 12, 14, e depois 8, 10, 12, 14 em ciclo |
| 40 turnos | 8 resumos, no máximo 14 literais, nenhuma mensagem invisível |
| falhas do 9º ao 14º turno | para em 16 literais; no 15º, um resumo só cobre as 20 pendentes |
| conversa antiga com 60 mensagens | resume 40, depois 14, e entra no ciclo |

- **Mensagens invisíveis**: só nos dois últimos cenários, e só até o próximo resumo. É a exceção prevista no FR-002.
- **Alternatives considered**: contar turnos em vez de mensagens (erra na conversa antiga e depois de uma falha).

## R4. Dois resumos ao mesmo tempo

- **Decision**: um único `INSERT … ON CONFLICT DO UPDATE … WHERE excluded.covered_until >= covered_until`. Sem trava.
- **Rationale**: **(medido)** quem cobre menos não muda nada (`changes` 0); quem cobre o mesmo ou mais substitui. Uma trava
  por conversa faria um pedido esperar o outro, para evitar uma chamada a mais num caso raro.
- **Quem perde**: usa o próprio resumo nesse pedido. Ele combina com as mensagens literais que vão junto, e o evento
  mostra o texto usado. É o único caso em que o evento difere do que está guardado.

## R5. A chamada ao modelo

- **Decision**: texto simples, sem saída estruturada. O resumo anterior e cada mensagem vão em uma linha JSON. O texto
  devolvido passa por zod (não vazio) e pelo corte.
- **Rationale**: há um campo só. A saída estruturada dependeria de function calling, que falhou com modelos gratuitos na
  009, e cada falha aqui adia o resumo. **(medido)** `usage_metadata.input_tokens` chega na mensagem nesse tipo de
  chamada, e vem ausente quando o provedor não informa: a leitura da 010 serve, extraída para aceitar a mensagem.
- **Limite por mensagem**: 4.000 caracteres, o máximo aceito do plantonista. Só respostas do copiloto podem ser cortadas,
  com a marca `… [cortada]`.
- **Pedido de esquecer**: "esqueça que eu moro em Lisboa" (008) faz o fato sair do resumo. O prompt diz isso.
- **Alternatives considered**: resumir sem modelo, por extração de frases (não mescla nem percebe pendência resolvida);
  um modelo mais barato só para isso (mais uma variável de ambiente; a spec fixa o mesmo modelo).

## R6. Tamanho

- **Decision**: o prompt pede no máximo 150 tokens, em tópicos, com o mais importante primeiro. O teto é de 800 caracteres, que são 200
  tokens em `estimateTokens`. Acima disso, corta no fim da última frase que couber; fim de linha também conta como fim de
  frase. Sem nenhuma frase inteira, corta na última palavra e põe `…`.
- **Rationale**: **(medido)** 800 caracteres exatos passam sem corte; `v1.2.3` não é confundido com fim de frase; uma lista
  de tópicos é cortada entre itens. Não usar `maxTokens`: em modelos que raciocinam, ele conta o raciocínio e poderia
  devolver um texto vazio.
- **Limite conhecido**: uma frase curta seguida de outra com mais de 800 caracteres sem ponto perde a segunda inteira. É o
  que a FR-010 pede, e o prompt pede tópicos telegráficos.

## R7. Prazo, falha e encerramento

- **Decision**: `runWithDeadline` com 15 s e o sinal do pedido, em volta só da chamada. Gravar vem depois. Qualquer falha
  vai para o log com o tipo do erro, e o pedido segue com o que tinha. Se quem parou foi o pedido, o motivo dele é
  relançado.
- **Rationale**: **(medido)** um modelo que nunca responde é abandonado no prazo, e a saída do cliente interrompe na hora.
  Os 15 s também limitam as novas tentativas internas do LangChain. Uma resposta atrasada não é gravada.
- **Em paralelo com o recall**: os dois só dependem da conversa carregada. O recall pode levar até 10 s no primeiro uso, e
  em sequência os atrasos somariam 25 s.
- **Encerramento**: derrubar as conexões aborta os pedidos, e com eles o resumo. Não precisa de espera própria como o
  aprendizado (009), porque nada fica em segundo plano.
- **Tipo do erro**: `failureType`, hoje dentro de `learning.ts`, vai para `src/agents/failure.ts`, usado pelos dois.

## R8. Contexto, evento e métricas

- **Decision**: `composeInput` e `withHistory` ganham o resumo como último parâmetro, opcional. O evento existe só no nível
  do chat: `ChatResponse.trace` aceita `summarize` ou um `TraceEvent`. `TraceEvent` não muda.
- **Rationale**: o resumo é parte do histórico, então acompanha qualquer estratégia e a reflexão sem código nelas. Sem
  resumo, o texto é igual ao de hoje, byte a byte. O medidor calcula `history` como o que sobra do texto composto, então o
  resumo cai nessa fonte. **(medido)** a união aninhada do zod aceita os dois tipos e recusa os desconhecidos, e
  `RunResult` continua recusando `summarize`: a arena, o bench e a interpretação do trace não mudam.
- **Custo da chamada**: ela não recebe o medidor nem o contador do pedido. `llmCalls`, `promptTokens` e `latencyMs`
  continuam falando só da execução. Quem mede o tempo total do pedido vê o atraso do resumo fora de `latencyMs`.
- **Alternatives considered**: pôr `summarize` em `TraceEvent` (obrigaria arena e formatador a tratar um evento que nunca
  recebem); fazer o resumo num nó do grafo (cada estratégia teria o seu, contra a FR-004).

## R9. Medição com o modelo real

- **Decision**: `npm run summary-bench` (`src/summary-bench.ts`), como o `learning-bench`. Conversa fixa de 44 turnos, com
  10 decisões, fatos e pendências nos 4 primeiros.
  - **SC-004**: o resumo é refeito 10 vezes, uma a cada 8 mensagens: 10 chamadas.
  - **SC-003**: no 13º turno, as 10 perguntas, cada uma numa cópia da conversa, pelo `runChat` com ReAct: de 10 a 20
    chamadas.
- **Rationale**: 12 turnos conversados de verdade gastariam a cota diária de 50 e mudariam a cada execução. A conversa fixa
  deixa variar só o que se quer medir. O acerto é conferido por texto esperado, sem outro modelo de juiz.
- **Também mede**: quantas chamadas falham ou passam de 15 s. Com `openrouter/free`, que sorteia o modelo, é o maior risco
  da feature: uma falha não derruba o pedido, mas repetida deixa o resumo para trás.
- **Custo**: de 20 a 30 chamadas. Só com confirmação do usuário. A lógica do bench tem teste com modelo falso.

## Riscos

| Risco | O que o contém |
|---|---|
| O modelo inventa ou perde um fato ao mesclar | o texto aparece no evento; as mensagens originais ficam na base; R9 mede |
| Erro que se repete de resumo em resumo | a mesclagem é só a cada 4 turnos; as 8 últimas mensagens sempre vão literais e prevalecem |
| Estado antigo tratado como atual | a regra do histórico já manda consultar as ferramentas |
| Segredo no resumo | o prompt manda omitir; a mensagem original já está na base, então nada novo é exposto |
