# Feature Specification: Medição de contexto

**Feature Branch**: `010-context-metrics`

**Created**: 2026-12-14

**Status**: Draft

**Input**: User description: "Instrumente a medição de contexto: src/context/tokens.ts com estimateTokens (chars/4) e o usage real do LangChain; métricas do /chat com promptTokens real e contextBreakdown estimado por fontes; conversa-longa.sh imprime o promptTokens por turno. Com testes"

## Clarifications

### Session 2026-12-14

- Q: Um pedido faz várias chamadas ao modelo, e cada uma reenvia o contexto. O que `promptTokens` e
  `contextBreakdown` medem? → A: A soma de todas as chamadas do pedido, o mesmo escopo de `llmCalls`. O script
  mostra `llmCalls` ao lado, para separar o efeito das ferramentas do crescimento do histórico.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Saber quanto contexto cada pedido consumiu (Priority: P1)

Quem mantém o OpsPilot envia um pedido ao `/chat` e vê, nas métricas da resposta, quantos tokens de entrada o
modelo processou para atendê-lo. O número é o informado pelo provedor, não um cálculo do OpsPilot.

**Why this priority**: histórico, memórias e ferramentas aumentam o contexto a cada feature, e hoje ninguém vê
quanto. Sem o número real, qualquer decisão sobre encurtar o contexto é palpite.

**Independent Test**: com um modelo falso que informa o uso de cada chamada, enviar um pedido que faça mais de
uma chamada e conferir que `metrics.promptTokens` é a soma exata dos valores informados.

**Acceptance Scenarios**:

1. **Given** um pedido atendido com 3 chamadas ao modelo, **When** o provedor informa 1.000, 1.200 e 1.500
   tokens de entrada, **Then** a resposta traz `metrics.promptTokens` igual a 3.700.
2. **Given** um pedido com `reflect: true`, **When** ele é respondido, **Then** as chamadas da revisão entram na
   soma, como já entram em `llmCalls`.
3. **Given** um provedor que não informa o uso, **When** o pedido é respondido, **Then** `promptTokens` vem
   nulo, e a resposta é entregue normalmente.
4. **Given** um pedido com `userId`, **When** o aprendizado roda depois da resposta, **Then** o consumo dele não
   aparece em `promptTokens`.

---

### User Story 2 - Saber de onde vem o contexto (Priority: P1)

Além do total, a pessoa vê uma estimativa de quanto cada parte ocupou: instruções, definições das ferramentas,
histórico, memórias, a própria mensagem e o que foi produzido durante a execução. Assim descobre qual parte
vale a pena reduzir.

**Why this priority**: o total diz que o contexto está grande, mas não por quê. O provedor não informa a
divisão, então ela precisa ser estimada.

**Independent Test**: enviar o mesmo pedido sem conversa, com histórico e com memórias guardadas, e conferir que
só a fonte correspondente muda de valor na primeira chamada.

**Acceptance Scenarios**:

1. **Given** um pedido sem histórico e sem `userId`, **When** ele é respondido, **Then** `contextBreakdown` traz
   todas as fontes, com histórico e memórias em 0.
2. **Given** uma conversa com mensagens anteriores, **When** chega uma mensagem nova, **Then** a fonte do
   histórico passa a ser maior que 0, e a da mensagem reflete só a mensagem nova.
3. **Given** uma pessoa com fatos que acompanham o pedido, **When** ele é respondido, **Then** a fonte das
   memórias é maior que 0.
4. **Given** um pedido que usa ferramentas, **When** os resultados voltam ao modelo na chamada seguinte, **Then**
   eles aparecem na fonte da execução, e não na da mensagem.
5. **Given** qualquer pedido, **When** se compara a soma das fontes com `promptTokens`, **Then** as duas cobrem
   as mesmas chamadas. A diferença entre elas é o erro da estimativa e não é escondida nem corrigida.

---

### User Story 3 - Ver o contexto crescer numa conversa longa (Priority: P2)

A pessoa roda um script que mantém uma conversa de vários turnos com o servidor local e imprime uma linha por
turno com o `promptTokens`. Ela vê a curva subir e o ponto em que o limite do histórico a estabiliza.

**Why this priority**: torna a medição visível e repetível. Depende das métricas da US1.

**Independent Test**: rodar o script contra um servidor falso com respostas conhecidas e conferir as linhas
impressas, a continuação da mesma conversa e o comportamento em caso de erro.

**Acceptance Scenarios**:

1. **Given** o servidor no ar, **When** a pessoa roda o script sem argumentos, **Then** ele conversa por 8 turnos
   na mesma conversa e imprime, em cada um, o turno, `promptTokens`, a soma estimada das fontes, `llmCalls` e o
   número de mensagens do histórico.
2. **Given** um turno em que o uso não foi informado, **When** a linha é impressa, **Then** o valor aparece como
   indisponível, e não como 0.
3. **Given** o servidor fora do ar, ou um turno que falha, **When** isso acontece, **Then** o script para, diz o
   turno e o motivo e termina com código de erro.
4. **Given** a base da pessoa, **When** o script termina, **Then** nenhum incidente foi pedido nem aprendizado
   gerado. Só a conversa do próprio script foi acrescentada.

---

### Edge Cases

- Só parte das chamadas respondidas informa o uso: `promptTokens` vem nulo. Uma soma incompleta pareceria um
  valor baixo.
- Chamada que falha (limite de cota, tempo esgotado): conta em `llmCalls`, como hoje, mas não em `promptTokens`
  nem em `contextBreakdown`, porque não houve resposta.
- Nenhuma chamada respondida (resposta parcial por falha): `promptTokens` nulo e todas as fontes em 0.
- O provedor informa 0 tokens: é tratado como não informado, porque nenhuma chamada tem entrada vazia.
- Resposta parcial por limite de iterações: métricas normais, com tudo o que foi chamado até ali.
- Erros (4xx, 500, 504): o corpo de erro não muda e não traz métricas.
- Parte da entrada atendida pelo cache do provedor: conta como entrada, sem separar.
- Texto com acentos, emoji ou vazio: a estimativa nunca falha nem fica negativa. Texto vazio vale 0.
- Português rende mais tokens por caractere que inglês: a estimativa tende a ficar abaixo do real. É esperado.
- Mensagem da pessoa que imita os marcadores internos do histórico ou das memórias: continua contada na fonte da
  mensagem.
- Com `openrouter/free`, cada chamada pode cair num modelo com outra contagem: turnos iguais podem dar números
  diferentes.

## Requirements *(mandatory)*

### Functional Requirements

**Uso real**

- **FR-001**: Toda resposta 200 do `POST /chat` MUST trazer `metrics.promptTokens`: a soma dos tokens de entrada
  informados pelo provedor em todas as chamadas respondidas durante a execução, em qualquer estratégia e com ou
  sem reflexão.
- **FR-002**: Se alguma chamada respondida não informar o uso, ou se nenhuma tiver sido respondida,
  `promptTokens` MUST ser nulo. O sistema MUST NOT preenchê-lo com a estimativa.
- **FR-003**: `promptTokens` MUST NOT incluir o aprendizado posterior à resposta (009) nem o cálculo de
  proximidade das memórias (008), que não faz parte do contexto do modelo.

**Estimativa por fontes**

- **FR-004**: O sistema MUST estimar tokens por uma regra única e fixa: 1 token a cada 4 caracteres, arredondado
  para cima. O mesmo texto MUST dar sempre o mesmo valor, sem rede nem modelo.
- **FR-005**: Toda resposta 200 MUST trazer `metrics.contextBreakdown`, com a estimativa, em inteiros, de cada
  fonte abaixo. As seis MUST estar sempre presentes, com 0 quando não houver conteúdo.

  | Fonte | O que conta |
  |---|---|
  | `instructions` | instruções fixas do OpsPilot ao modelo, em todas as etapas |
  | `tools` | definições das ferramentas e dos formatos de resposta exigidos |
  | `history` | mensagens anteriores da conversa e as regras que as acompanham |
  | `memories` | fatos sobre a pessoa e as regras que os acompanham |
  | `message` | a mensagem atual |
  | `execution` | o que surgiu durante a execução e voltou ao modelo: plano, passos, chamadas e resultados de ferramentas, resposta em revisão e críticas |

- **FR-006**: `contextBreakdown` MUST cobrir as mesmas chamadas de `promptTokens`: um conteúdo reenviado em 3
  chamadas conta 3 vezes.
- **FR-007**: Todo texto enviado ao modelo MUST ser contado em exatamente uma fonte, sem sobra nem repetição. Os
  marcadores que o provedor acrescenta a cada mensagem ficam de fora.
- **FR-008**: `contextBreakdown` MUST ser apresentado como estimativa no contrato e MUST NOT ser ajustado para
  bater com `promptTokens`.

**Script da conversa longa**

- **FR-009**: O projeto MUST ter `conversa-longa.sh`, que mantém uma única conversa com o servidor local e
  imprime uma linha por turno com turno, `promptTokens`, a soma de `contextBreakdown`, `llmCalls` e
  `historyMessages`. A soma permite medir o SC-005 sem repetir a conversa.
- **FR-010**: Sem argumentos, MUST fazer 8 turnos, o bastante para o histórico chegar ao limite de 12 mensagens e
  repetir. O número de turnos e o endereço do servidor MUST poder ser trocados.
- **FR-011**: As mensagens do script MUST ser fixas e só de consulta: não pedem para abrir nem resolver
  incidentes e não informam `userId`.
- **FR-012**: O script MUST parar com código de erro e uma mensagem clara quando faltar um programa de que
  depende, o servidor não responder, a resposta for um erro ou a execução terminar por falha do modelo. Um valor
  nulo MUST aparecer como indisponível, sem interromper a conversa.

**Compatibilidade e testes**

- **FR-013**: Medir MUST NOT mudar o que é enviado ao modelo, a resposta, o `trace` nem o número de chamadas. Uma
  falha na medição MUST NOT derrubar o pedido.
- **FR-014**: As métricas MUST trazer só números: nenhum trecho de mensagem, fato ou resultado.
- **FR-015**: O pedido, os corpos de erro e os demais campos da resposta MUST ficar como estão. A saída da arena,
  do bench e do servidor MCP MUST NOT mudar.
- **FR-016**: O contrato do `/chat` e o guia do projeto MUST documentar as novas métricas, o que a estimativa vale
  e o script, inclusive o consumo de cota.
- **FR-017**: `npm test` MUST continuar sem rede e sem modelo de linguagem real, e MUST cobrir: a estimativa
  (vazio, arredondamento, acentos), a soma do uso real, uso ausente e parcial, chamada que falha, cada fonte nas
  duas estratégias e na reflexão, a resposta do `/chat` e o script contra um servidor falso.

### Key Entities *(include if feature involves data)*

- **Uso real**: tokens de entrada de uma chamada, informados pelo provedor. Pode faltar. Não é guardado.
- **Fonte de contexto**: uma das seis origens do texto enviado ao modelo.
- **Divisão do contexto**: a estimativa por fonte, somada em todas as chamadas respondidas do pedido.
- **Turno**: um pedido e a sua resposta dentro da conversa do script.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Em 100% dos pedidos em que todas as chamadas informam o uso, `promptTokens` é exatamente a soma dos
  valores informados.
- **SC-002**: 100% do texto enviado ao modelo é atribuído a uma fonte, nas duas estratégias, com e sem reflexão.
- **SC-003**: Na conversa de 8 turnos, o histórico estimado por chamada cresce do 2º ao 7º turno, e a pessoa
  identifica em menos de 1 minuto o turno em que o limite de 12 mensagens é atingido.
- **SC-004**: Medir acrescenta no máximo 10 ms a um pedido com a mensagem e o histórico no tamanho máximo, e
  nenhuma chamada ao modelo.
- **SC-005**: Numa conversa de 8 turnos com o modelo real, a diferença entre a soma das fontes e `promptTokens` é
  registrada por turno. A meta é ficar em até 30%. Acima disso, o resultado é documentado e a regra de estimativa
  não muda, porque ela é uma escolha desta feature.

## Assumptions

- **Escopo**: só mede. Reduzir, resumir ou limitar o contexto por tokens fica para outra feature, assim como
  tokens de saída, custo em dinheiro, percentual da janela do modelo e guardar as métricas na base.
- **Diretrizes para o plano**, vindas do pedido: a estimativa e a leitura do uso ficam em `src/context/tokens.ts`,
  com uma função `estimateTokens`. O uso real é o que o LangChain já entrega em cada resposta do modelo. Os nomes
  `promptTokens` e `contextBreakdown` são os do pedido; os nomes das fontes foram escolhidos aqui.
- **`conversa-longa.sh` ainda não existe** no projeto: é criado nesta feature. O lugar do arquivo fica para o
  plano.
- **Custo do script**: fala com o modelo configurado no servidor. São pelo menos 8 chamadas, e normalmente de 2 a
  3 por turno quando há ferramentas, de uma cota gratuita de 50 por dia. Rodá-lo com o modelo real exige a
  confirmação da pessoa durante a implementação.
- **Histórico por mensagens, não por tokens**: depois de 12 mensagens, a curva estabiliza, mas ainda varia com o
  tamanho das mensagens e com `llmCalls`.
- A métrica aparece em toda resposta, sem precisar ser ligada: são poucos números e não expõem textos.
