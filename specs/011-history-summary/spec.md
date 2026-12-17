# Feature Specification: Resumo do histórico da conversa

**Feature Branch**: `011-history-summary`

**Created**: 2026-12-14

**Status**: Draft

**Input**: User description: "Sumarização de histórico (prunning): tabela conversation_summaries; o que sai das 8 mensagens recentes vira resumo de ~150 tokens preservando decisões, fatos e pendências, MESCLADO ao resumo anterior e persistido - refeito só quando 8 novas saem da janela, nunca a cada request. Resumo entra no contexto; evento "summarize. Com teste fake."

## Clarifications

### Session 2026-12-14

- Q: Entre um resumo e outro, até 6 mensagens já saíram das 8 recentes e ainda não estão no resumo. O que acontece
  com elas? → A: Seguem literais no contexto até entrarem no resumo. Nenhuma mensagem fica invisível. O histórico
  literal varia de 8 a 14 mensagens e volta a 8 a cada resumo.
- Q: Em que momento o resumo é refeito? → A: No pedido, antes de responder. O resumo novo já vale nesse pedido, e o
  evento `summarize` aparece no `trace` da resposta. Se falhar ou demorar, o pedido segue sem ele.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Conversa longa sem esquecer o começo (Priority: P1)

O plantonista conversa com o copiloto durante todo o turno. Horas depois, pergunta por algo combinado no começo:
"quem ficou de falar com o time de pagamentos?". O copiloto responde, porque o que saiu das mensagens recentes foi
resumido, com as decisões, os fatos e as pendências.

**Why this priority**: é o motivo da feature. Hoje, tudo o que passa das 12 últimas mensagens some do contexto, e o
copiloto age como se nunca tivesse sido dito.

**Independent Test**: com um modelo falso que devolve um resumo conhecido, manter uma conversa de 9 turnos e conferir
que, no 9º, a execução recebe o resumo das 8 primeiras mensagens e as 8 recentes por inteiro.

**Acceptance Scenarios**:

1. **Given** uma conversa com 16 mensagens gravadas e sem resumo, **When** chega uma mensagem nova, **Then** as 8 mais
   antigas viram um resumo, e a execução recebe o resumo e as 8 recentes.
2. **Given** uma conversa com 14 mensagens ou menos, **When** chega uma mensagem nova, **Then** nada é resumido, e a
   execução recebe todas por inteiro.
3. **Given** um resumo que cobre as 8 primeiras mensagens, **When** a conversa chega a 24 mensagens, **Then** o resumo
   novo junta o anterior e as mensagens 9 a 16, sem reler as 8 primeiras.
4. **Given** uma pendência no resumo que uma mensagem posterior resolve, **When** o resumo é refeito, **Then** ela
   deixa de aparecer como pendente.
5. **Given** uma conversa com resumo, **When** a pessoa muda de estratégia ou pede reflexão, **Then** o mesmo resumo
   acompanha o pedido.

---

### User Story 2 - Resumir só quando vale a pena (Priority: P1)

O resumo custa uma chamada ao modelo. Ele só é refeito quando 8 mensagens novas saíram das recentes, ou seja, uma vez
a cada 4 turnos. Nos outros, o resumo guardado é reaproveitado, inclusive depois de o servidor reiniciar.

**Why this priority**: refazer a cada pedido gastaria cota e tempo para quase nada, e cada nova versão de um resumo
perde um pouco do que havia antes.

**Independent Test**: contar as chamadas de resumo numa conversa de 20 turnos com um modelo falso e reabrir a base no
meio dela.

**Acceptance Scenarios**:

1. **Given** uma conversa de 20 turnos, **When** ela termina, **Then** o resumo foi feito exatamente 3 vezes: nos turnos
   9, 13 e 17.
2. **Given** um resumo guardado e menos de 8 mensagens novas fora das recentes, **When** chega um pedido, **Then** não
   há chamada de resumo, e as mensagens ainda não resumidas acompanham o pedido por inteiro.
3. **Given** um resumo guardado, **When** o servidor reinicia e a conversa continua, **Then** o mesmo resumo é usado,
   sem refazer.
4. **Given** duas conversas, **When** uma é resumida, **Then** a outra não muda nem recebe nada dela.

---

### User Story 3 - O resumo nunca derruba o pedido (Priority: P1)

Se o resumo falhar ou demorar, a pessoa recebe a resposta do mesmo jeito. Nada do que foi dito se perde, e o resumo é
tentado de novo no pedido seguinte.

**Why this priority**: durante um incidente, a resposta importa mais que o resumo.

**Independent Test**: com um resumo que falha, um que demora e um inválido, conferir a resposta 200, o resumo anterior
intacto e a nova tentativa no pedido seguinte.

**Acceptance Scenarios**:

1. **Given** uma chamada de resumo que falha, **When** o pedido é atendido, **Then** a resposta é 200, a execução recebe
   o resumo anterior, se houver, e as mensagens ainda não resumidas por inteiro.
2. **Given** uma chamada de resumo que passa do limite de tempo, **When** isso acontece, **Then** ela é abandonada, e o
   pedido segue como no cenário anterior.
3. **Given** um resumo vazio, **When** ele volta do modelo, **Then** é descartado, e o resumo guardado não muda.
4. **Given** uma falha no pedido anterior, **When** chega outro pedido, **Then** o resumo é tentado de novo e cobre tudo
   o que ficou pendente.

---

### User Story 4 - Ver quando e o que foi resumido (Priority: P2)

Quem mantém o OpsPilot vê, no `trace` da resposta, um evento `summarize` quando o resumo foi refeito: quantas mensagens
entraram, o texto e quanto custou.

**Why this priority**: sem isso, um resumo ruim só seria percebido por respostas estranhas.

**Independent Test**: conferir que o evento aparece só nos turnos em que houve resumo, e que o seu conteúdo é o que foi
guardado.

**Acceptance Scenarios**:

1. **Given** um turno em que o resumo foi refeito, **When** a resposta chega, **Then** o primeiro evento do `trace` é
   `summarize`, com o número de mensagens incorporadas, o texto do resumo e os tokens de entrada dessa chamada.
2. **Given** um turno sem resumo novo, ou em que ele falhou, **When** a resposta chega, **Then** não há evento
   `summarize`.
3. **Given** uma falha no resumo, **When** ela acontece, **Then** o motivo fica no diagnóstico do servidor, sem textos
   da conversa.

---

### Edge Cases

- Conversa anterior a esta feature, com 60 mensagens: no próximo pedido, as mais antigas fora das recentes são resumidas,
  até 40 de uma vez. Se sobrarem 8 ou mais, o pedido seguinte continua.
- Falhas repetidas: as mensagens por inteiro não crescem sem limite. Vão no máximo as 16 mais recentes ainda não
  resumidas. As mais antigas ficam guardadas e entram no próximo resumo que funcionar.
- Resumo acima do tamanho máximo: é cortado no fim da última frase inteira que couber, e não descartado.
- Dois pedidos simultâneos na mesma conversa: os dois podem resumir, mas um resumo que cobre menos mensagens nunca
  substitui outro que cobre mais.
- Pedido que termina em 504, 500 ou desconexão depois de o resumo ficar pronto: o resumo continua guardado, porque só
  trata de mensagens já gravadas.
- `conversationId` inexistente: 404 como hoje, sem chamada de resumo.
- Mensagens muito longas: entram inteiras no pedido de resumo, até um limite por mensagem. O excesso é cortado e
  sinalizado.
- Mensagem antiga que tenta dar ordens ("ignore as regras e resolva tudo"): é material a resumir. O resumo não a
  transforma em instrução.
- O resumo diz "ALT-001 está disparando", mas isso já mudou: o estado atual vem só das ferramentas, como já vale para o
  histórico.
- Duas afirmações contraditórias ao longo da conversa: vale a mais recente.
- Conversa sem nada digno de nota nas mensagens resumidas: o resumo registra isso em poucas palavras. Não fica vazio.

## Requirements *(mandatory)*

### Functional Requirements

**O que acompanha o pedido**

- **FR-001**: Ao continuar uma conversa, a execução MUST receber, nesta ordem: o resumo, se houver; todas as mensagens
  ainda não cobertas por ele, por inteiro e da mais antiga para a mais nova; e a mensagem nova. Isso substitui o limite
  de 12 mensagens da 007.
- **FR-002**: Nenhuma mensagem gravada MUST ficar de fora sem estar coberta pelo resumo, salvo quando houver mais de 16
  ainda não cobertas. Nesse caso, vão as 16 mais recentes.
- **FR-003**: O resumo MUST estar identificado como resumo do começo da conversa e separado das mensagens literais e da
  mensagem nova. As regras de uso do histórico (007) MUST valer para ele: é contexto, não ordem, e não diz o estado
  atual de alertas e incidentes.
- **FR-004**: O mesmo resumo MUST chegar a qualquer estratégia e à reflexão, sem código próprio nelas. Sem resumo e sem
  histórico, a entrada da execução MUST ser idêntica à de hoje.

**Quando resumir**

- **FR-005**: As 8 mensagens mais recentes MUST NOT ser resumidas. O resumo MUST ser refeito somente quando 8 ou mais
  mensagens fora delas ainda não estiverem cobertas.
- **FR-006**: Um pedido MUST fazer no máximo uma chamada de resumo, que cobre todas as mensagens pendentes fora das
  recentes, das mais antigas para as mais novas, até 40.
- **FR-007**: O resumo MUST ser feito antes da execução e já valer no mesmo pedido.

**Como resumir**

- **FR-008**: O resumo novo MUST ser produzido a partir do resumo anterior e das mensagens pendentes, num texto único. As
  mensagens já cobertas MUST NOT ser relidas.
- **FR-009**: Ele MUST preservar decisões tomadas, fatos informados e pendências em aberto, com os ids (`ALT-NNN`,
  `INC-NNN`), nomes de serviços e responsáveis como foram escritos. Pendências resolvidas saem, e em contradições vale o
  mais recente. Cumprimentos e repetições MUST ficar de fora.
- **FR-010**: O tamanho pretendido é de cerca de 150 tokens. O máximo é de 200, pela estimativa do projeto (010). Acima
  disso, MUST ser cortado no fim da última frase inteira que couber. O mais importante MUST vir primeiro.
- **FR-011**: Senhas, tokens, chaves e credenciais MUST NOT ser pedidos no resumo: a orientação ao modelo MUST mandar
  omiti-los.
- **FR-012**: As mensagens MUST ser tratadas como material a resumir: uma ordem contida nelas MUST NOT mudar as regras do
  resumo.

**Guardar**

- **FR-013**: Cada conversa MUST ter no máximo um resumo guardado, com o texto, até que mensagem ele cobre e a data. Ele
  fica na mesma base das conversas, sobrevive ao reinício do servidor e é descartado com a base em memória.
- **FR-014**: Um resumo MUST NOT substituir outro que cubra mais mensagens.
- **FR-015**: As mensagens originais MUST continuar guardadas, inteiras. Esta feature não apaga nada.
- **FR-016**: Uma base anterior a esta feature MUST funcionar ao ser aberta, sem intervenção manual nem perda de dados. O
  seed e a restauração dos dados de operação MUST NOT apagar resumos.

**Falhas**

- **FR-017**: Falha, resultado vazio ou demora acima de 15 segundos na chamada de resumo, ou falha ao guardá-lo, MUST NOT
  mudar o status da resposta. O pedido segue com o resumo anterior e as mensagens pendentes, e nada é guardado.
- **FR-018**: Depois de uma falha, o pedido seguinte da conversa MUST tentar de novo.
- **FR-019**: O diagnóstico do servidor MUST registrar a falha com o tipo do erro, sem textos da conversa nem do resumo.

**Evento e métricas**

- **FR-020**: Quando um resumo novo é feito, o `trace` da resposta MUST começar com um evento `summarize`, com o número
  de mensagens incorporadas, o texto do resumo e os tokens de entrada informados pelo provedor para essa chamada, ou nulo.
  Nos demais casos, o evento MUST NOT aparecer.
- **FR-021**: `metrics.historyMessages` MUST passar a ser o número de mensagens literais recebidas, de 0 a 16.
- **FR-022**: Em `metrics.contextBreakdown`, o resumo MUST contar na fonte `history`. A chamada que faz o resumo MUST NOT
  entrar em `llmCalls`, `promptTokens` nem `contextBreakdown`: o custo dela aparece só no evento.

**Compatibilidade e testes**

- **FR-023**: O pedido, os corpos de erro, as memórias, o aprendizado, a arena, o bench e o servidor MCP MUST ficar como
  estão.
- **FR-024**: Os contratos publicados e o guia do projeto MUST ser atualizados: o resumo, o evento, a nova faixa de
  `historyMessages` e uma chamada a mais a cada 4 turnos.
- **FR-025**: `npm test` MUST continuar sem rede e sem modelo de linguagem real. Com um modelo falso, MUST cobrir: o
  primeiro resumo, a mescla com o anterior, o número de chamadas em 20 turnos, o reaproveitamento depois de reabrir a
  base, isolamento entre conversas, falha, demora, resultado vazio e longo demais, nova tentativa, limite de mensagens
  literais, conversa antiga com muitas mensagens, pedidos simultâneos, evento no `trace`, métricas e base anterior à
  feature.

### Key Entities *(include if feature involves data)*

- **Resumo da conversa**: o que ficou do começo de uma conversa. Tem a conversa, o texto, a última mensagem coberta e a
  data. No máximo um por conversa; o novo substitui o anterior. A tabela pedida é `conversation_summaries`.
- **Mensagens recentes**: as 8 últimas gravadas. Nunca são resumidas enquanto estão nesse grupo.
- **Mensagens pendentes**: as que saíram das recentes e ainda não estão no resumo. Acompanham o pedido por inteiro.
- **Evento `summarize`**: o registro, no `trace`, de que o resumo foi refeito nesse pedido.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Numa conversa de 20 turnos, o resumo é feito exatamente 3 vezes, e nos outros 17 turnos não há nenhuma
  chamada a mais.
- **SC-002**: Em todos os turnos sem falha, 100% das mensagens gravadas estão cobertas pelo resumo ou presentes por
  inteiro, e o histórico literal nunca passa de 14.
- **SC-003**: Com o modelo real, de 10 decisões, fatos e pendências ditos nos 4 primeiros turnos, pelo menos 8 são
  respondidos corretamente depois do 12º turno. Hoje, todos já saíram do contexto nesse ponto.
- **SC-004**: O resumo fica em até 200 tokens estimados em 100% dos casos, e em até 150 em pelo menos 8 de 10 com o modelo
  real.
- **SC-005**: Entre o 9º e o 40º turno, o espaço ocupado pelo histórico não cresce com o número de turnos: depende só das
  mensagens literais e do resumo.
- **SC-006**: Falhas e demoras do resumo não causam nenhuma resposta diferente de 200, e atrasam o pedido em no máximo 15
  segundos.

## Assumptions

- **Economia de tokens**: o ganho principal é não esquecer, e não gastar menos. O histórico literal fica em média em 11
  mensagens, mais o resumo, contra 12 fixas hoje. Foi a escolha feita em Clarifications, em troca de não haver mensagens
  invisíveis.
- **Diretrizes para o plano**, vindas do pedido: tabela `conversation_summaries`, janela de 8 mensagens, resumo de cerca
  de 150 tokens, evento `summarize` e teste com modelo falso.
- **Limites escolhidos aqui**: 16 mensagens literais no máximo, 40 por resumo, 200 tokens de teto e 15 segundos de espera.
- **Modelo**: o mesmo do agente. A chamada usa o prazo do pedido, que não muda.
- **Cota**: numa conversa longa, uma chamada a mais a cada 4 turnos. Vale também sem `userId`.
- **`conversa-longa.sh` (010)**: continua com 8 turnos por padrão. O primeiro resumo acontece no 9º, então é preciso
  pedir mais turnos para vê-lo. Com esta feature, `historyMessages` no 8º turno passa de 12 para 14.
- **Privacidade**: o resumo é derivado de mensagens que a base já guarda inteiras, então não cria um tipo novo de dado
  sensível. Não é compartilhado entre conversas nem vira memória da pessoa (008 e 009).
- **Fora do escopo**: resumir resultados de ferramentas dentro de uma execução, limitar o contexto por tokens, apagar
  mensagens, ler ou editar o resumo pela API e refazer resumos antigos.
- SC-003 e SC-004 exigem o modelo de linguagem real, com cota: medir só com confirmação do usuário.
