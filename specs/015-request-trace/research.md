# Research: Registro de pedidos com trace e logs estruturados

Medições de 2026-12-15, sem rede, numa cópia do projeto, com o `ChatOpenAI` real sobre provedor falso.

## R1. Onde registrar

**Decision**: na camada HTTP, depois que o `runChat` termina ou falha, e antes de responder. O grafo avisa cada etapa concluída
por `GraphContext.onProgress`, opcional.

**Rationale**: só o servidor conhece todos os desfechos. O prazo rejeita por fora do grafo (`runWithDeadline`), a desconexão vem
do socket, e um defeito pode acontecer depois do grafo (`ChatResponse.parse`). Um nó de registro não rodaria em nenhum deles.

**Alternatives considered**: gravar no nó `resposta`, como no esboço do usuário, ou num nó `registro` no fim do grafo (perdem 503,
504, 500 e desconexão, e a validação da resposta ainda pode falhar depois); callback do LangChain (vê chamadas
ao modelo, não `route`, `fallback` nem `node`); checkpointer do LangGraph (guarda estado interno e traz dependência nova).

## R2. O que sobra do trace quando o pedido falha

**Decision**: depois de uma falha, esperar o grafo terminar por até `SETTLE_MS` = 250 ms e então registrar o que houver. O que
chegar depois disso é ignorado.

**Rationale**: no 504 e na desconexão, `runWithDeadline` rejeita na hora, e a estratégia ainda está devolvendo o trace parcial.
Medido, do abort até o resultado da estratégia:

| Caso | Tempo | Trace |
|---|---|---|
| react, modelo travado | 7,9 ms | action, observation, answer |
| react com reflexão | 3,3 ms | action, observation, answer |
| plan-and-execute, replanner travado | 2,9 ms | plan, action, observation, answer |
| reflection | 4,1 ms | action, observation, answer |
| react, ferramenta que ignora o sinal | 2,1 ms | action, answer |

Sem a espera, o registro do 504 não teria as ferramentas executadas, que são o que mais importa. A espera só acontece em falha
e acaba assim que o grafo termina. Na última linha, a ferramenta interrompida fica como `action` sem `observation`: ela pode ter
tido efeito, e o registro mostra isso.

O `answer` final de uma estratégia interrompida é um texto montado por ela ("Resposta parcial: a execução falhou…") que ninguém
recebeu. No registro de uma falha, nenhum evento vai para o nó `resposta`: esse `answer` fica com a rota. Se o grafo terminou e a
falha veio depois (500 na validação da resposta, cliente que saiu), vale o trace completo.

**Alternatives considered**: gravar depois da resposta (contra FR-009: o registro não estaria lá quando a resposta chega);
gravar a cada etapa (várias transações, e um registro pela metade, contra FR-008).

## R3. Estrutura da base

**Decision**: `requests`, uma linha por pedido, com as métricas simples em colunas e `context_breakdown` e `context_cuts` em JSON;
`trace_events`, uma linha por evento, com `seq`, `node`, `type` e `payload` em JSON (o evento inteiro). As duas
são `STRICT`, com chave estrangeira. Conexão própria, pelo `openSqlite`.

**Rationale**: métricas em colunas permitem perguntas em SQL (latência por rota, tokens por dia) sem abrir JSON. O payload muda de
forma por tipo e só é lido inteiro. Medido com 50 eventos de 4 kB, em arquivo: mediana de 0,9 ms, p99 de 2,8 ms, máximo de
3,6 ms. A chave estrangeira e `json_valid` recusam evento órfão e JSON quebrado.

`type` não tem `CHECK`: cada feature recente acrescentou um tipo (`summarize`, `route`, `fallback`), e o SQLite não altera um
`CHECK` sem recriar a tabela. O servidor valida o tipo com zod, ao gravar e ao ler.

**Alternatives considered**: o trace inteiro num JSON em `requests` (o pedido cita `trace_events`, e não daria para filtrar por
ferramenta ou etapa); usar a conexão das conversas (mistura dois stores).

**Cuidado**: `openSqlite` recusa uma base cujas colunas não sejam exatamente as esperadas. Uma coluna nova no futuro vai exigir
migração ou apagar a base.

## R4. A mensagem da pessoa no registro (FR-005)

**Decision**: coluna `message`, obrigatória, em todo pedido registrado (clarificação de 2026-12-15).

**Rationale**: em 503, 504 e 500 a conversa não guarda a mensagem. Sem ela, o registro mostra o que foi feito sem dizer o que foi
pedido. O texto já fica na mesma base quando o pedido dá certo.

**Alternatives considered**: só o tamanho (literal ao pedido, "métricas", mas a pergunta se perde justamente nas falhas). Mudar
depois da implementação exige recriar a tabela.

## R5. Identificador

**Decision**: `randomUUID()` do Node, criado antes do leitor do corpo. Um `X-Request-Id` recebido é ignorado.

**Rationale**: 122 bits aleatórios: não dá para deduzir um a partir de outro (FR-002), e é o formato que as conversas já usam.
Criado antes do `express.json`, ele acompanha também o 400 de JSON malformado e o 413. Medido no 400: o cabeçalho sai.

**Alternatives considered**: aceitar o id do cliente (colisão e sobrescrita de registro); id sequencial `REQ-001` (dedutível, e a
consulta não tem autenticação).

## R6. O `requestId` em cada linha

**Decision**: `AsyncLocalStorage` em `src/obs/request-context.ts`, aberto junto com a criação do id. O logger o lê; os módulos não o
conhecem.

**Rationale**: roteador, resumo, refletor e modelo são criados uma vez na subida, com o `log` injetado. Passar o id por parâmetro
mudaria a assinatura de todos. É o mesmo mecanismo da sessão de modelo (014). Medido com Express 5: o contexto chega ao handler
depois de um corpo de 90 kB, ao tratamento de erro do JSON malformado e ao `finish`, de onde parte o aprendizado.

**Alternatives considered**: `logger.child({ requestId })` por pedido (exigiria recriar roteador, resumo e refletor por pedido).

## R7. Das linhas de texto aos eventos (FR-018, FR-022)

**Decision**: os módulos emitem um `LogEvent`, uma união fechada em que cada acontecimento tem os seus campos. Há duas saídas:
`createLogger`, em JSON, usada pelo servidor; e `textLog`, que escreve as linhas de hoje e é o padrão dos módulos.

**Rationale**: a arena e os benches usam os mesmos módulos, e a saída deles não pode mudar (FR-022). Com a união fechada, um
campo de texto novo no log exige mudar o tipo, e não só lembrar da regra. Os testes atuais das linhas continuam valendo por
`textLog`.

**Mudança de conteúdo**: a linha do recall hoje traz a mensagem do erro (`TypeError: fetch failed …`). Ela passa a trazer só o
tipo, como as outras, e `TIMEOUT` quando passa do prazo.

**Alternatives considered**: manter as linhas antigas em texto no servidor (stderr misturado, e falhas sem o id do pedido);
biblioteca de log como pino (dependência nova para uma função de poucas linhas); converter o texto de hoje em
`{ message: "…" }` (JSON válido, mas sem campos para filtrar).

## R8. Quando sai cada linha

**Decision**: `request.start` quando o pedido chega; as linhas `trace` todas juntas, no fim, a partir do mesmo trace que é
gravado; `request.end` logo antes da resposta. Os diagnósticos saem na hora em que acontecem.

**Rationale**: as estratégias só devolvem o trace ao terminar, e não mudam nesta feature. Usar a mesma lista para a base e para o
log garante a SC-005. O custo: o `ts` das linhas `trace` é o do fim do pedido, e não o de cada evento. Não há tempo por etapa.

## R9. Textos que poderiam vazar pelo log

- **Nome de ferramenta**: vem do modelo, que pode inventar qualquer texto. No log, um nome fora de `[A-Za-z0-9_-]{1,64}` vira
  `desconhecida`. No registro, fica como veio.
- **`reason` da rota, erros de observação e mensagens de erro**: fora do log. De um erro de ferramenta, sai só `failed: true`.
- **Erro interno**: a primeira parte do stack repete a mensagem. Saem o tipo e até 5 posições do código, tiradas do stack depois
  de remover a mensagem.
- **`strategy` e `conversationId` do cliente**: são texto livre. Só aparecem depois de conferidos: a rota que rodou e a conversa
  que existe.

## R10. Falhas do próprio registro e do log

**Decision**: um erro ao gravar vira a linha `request.save_failed`, só com o tipo, e `recorded: false` no `request.end`. O log
escreve por `console.error`, que no Node ignora erros do stream.

**Rationale**: FR-010 e FR-020. Uma base ocupada por outro processo pode segurar a gravação por até 5 s, o limite que já vale para
a gravação da conversa.

## R11. Consulta de um id malformado

**Decision**: qualquer texto vira busca e 404 `REQUEST_NOT_FOUND`. Uma URL com codificação quebrada (`/requests/%E0`) também.

**Rationale**: o Express lança `URIError` ao decodificar o parâmetro, e o `toHttpError` de hoje trata todo erro desconhecido como
500. O teste confirma o caso.

## R12. O sinal da estratégia dentro do grafo (achado na implementação)

**Decision**: o nó da rota executa a estratégia fora do contexto do LangGraph (`AsyncLocalStorageProviderSingleton.runWithConfig`
com configuração vazia).

**Rationale**: cada estratégia é um grafo. Executado dentro do nó do grafo de produção, o LangGraph o trata como parte dele e usa o
sinal do grafo de fora, que não existe, no lugar do `signal` recebido. Medido: num 504 com o modelo travado, a resposta saía na hora,
mas a chamada ao modelo seguia até o limite dela (60 s) e ainda podia passar à reserva. É um defeito que vinha da 013: gastava cota
à toa e escreveria linhas no log depois do `request.end`. Com a mudança, a chamada é cancelada junto com o pedido, nas três rotas.

**Alternatives considered**: passar o sinal ao grafo de produção (ele rejeitaria na hora, e o trace parcial da R2 se perderia); mudar
as estratégias (elas também rodam na arena, onde o problema não existe).

## Riscos aceitos

- **Crescimento da base**: sem expiração, com o resultado completo de cada ferramenta.
- **Exposição**: quem abrir `HOST` para a rede expõe mensagens e resultados a quem tiver um id, sem autenticação, como no `/chat`.
- **Esquecer um fato**: `forget_preference` apaga a memória, mas o registro de um pedido antigo pode citar o fato, como a conversa.
- **Encerramento**: um pedido em curso pode ficar sem registro, com a base já fechada.
