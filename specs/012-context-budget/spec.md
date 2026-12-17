# Feature Specification: Orçamento de contexto por seção

**Feature Branch**: `012-context-budget`

**Created**: 2026-12-14

**Status**: Draft

**Input**: User description: "ContextBuilder com orçamento por seção: src/context/context-builder.ts monta o prompt de TODAS as estratégias com teto por seção via env CONTEXT_BUDGET_*: system e mensagem intocáveis, resumo 200, janela 1200(cora as mais antigas), memórias 300 (corta menor score). Teste: tetos baixos cortam na ordem certa"

## Clarifications

### Session 2026-12-14

- Q: O teto da janela pode tirar do prompt mensagens que ainda não foram resumidas. O que fazer com elas? → A: Cortar e
  esperar o resumo. A mensagem cortada fica fora do prompt e entra no próximo resumo, que continua no ritmo da 011.
  Nenhuma chamada a mais ao modelo.
- Q: Onde o corte deve aparecer? → A: Em `metrics` do `/chat`: quantas mensagens e quantos fatos foram cortados, e se o
  resumo foi cortado. Só números, sem textos.
- Q: O esboço do builder enviado na implementação traz o resumo com corte "never" e as 8 últimas mensagens. O que vale? → A:
  O resumo nunca é cortado na montagem; ele já é guardado com no máximo 200 tokens, e só o teto zero o tira do pedido. O
  histórico continua de 8 a 14 mensagens, como na 011, para nada sumir entre um resumo e outro.

### Session 2026-12-15

- Q: Um `.env` com `CONTEXT_BUDGET_HISTORY` e `CONTEXT_BUDGET_SYSTEM` era ignorado sem aviso, e `CONTEXT_BUDGET_SUMMARY=100`
  não mudava nada. O que vale? → A: (1) a variável da janela passa a ser `CONTEXT_BUDGET_HISTORY`, como a seção no código, e
  `CONTEXT_BUDGET_WINDOW` deixa de valer; (2) qualquer outro nome com o prefixo impede a subida, com os nomes válidos na
  mensagem: não há teto para as instruções do sistema, que nunca são cortadas; (3) o teto do resumo limita o resumo guardado,
  no lugar dos 200 fixos, e o pedido de resumo passa a 3/4 dele. Na montagem, o resumo continua sem corte.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Contexto com tamanho previsível (Priority: P1)

Quem mantém o OpsPilot sabe quanto cada parte da conversa pode ocupar num pedido. Uma conversa cheia de respostas longas não
faz mais o custo e o tempo subirem sem limite: o resumo, as mensagens recentes e os fatos guardados têm, cada um, o seu
teto. O que sai primeiro é sempre o menos útil.

**Why this priority**: é o motivo da feature. Hoje há limite de quantidade (até 16 mensagens e 3 fatos), mas não de
tamanho: uma única resposta muito longa pode pesar mais do que todo o resto.

**Independent Test**: montar um pedido com resumo, mensagens e fatos acima de tetos baixos e conferir o que ficou, o que
saiu e em que ordem.

**Acceptance Scenarios**:

1. **Given** mensagens recentes que somam mais que o teto da janela, **When** chega uma mensagem nova, **Then** as mais
   antigas saem inteiras, uma a uma, até o resto caber, e as que ficam continuam na ordem da conversa.
2. **Given** fatos lembrados que somam mais que o teto das memórias, **When** chega uma mensagem nova, **Then** os menos
   próximos dela saem primeiro, e os mais próximos ficam.
3. **Given** um resumo e qualquer teto de resumo acima de zero, **When** chega uma mensagem nova, **Then** ele vai inteiro.
4. **Given** tetos muito baixos, inclusive zero, **When** chega uma mensagem nova, **Then** as instruções do sistema, as
   ferramentas e a mensagem atual seguem inteiras.
5. **Given** um teto reduzido aos poucos, **When** os pedidos são comparados, **Then** o que cada teto menor mantém é sempre
   parte do que o maior mantinha.
6. **Given** uma seção que estoura o teto e outras com folga, **When** o pedido é montado, **Then** só ela é cortada: a folga
   de uma não passa para outra.

---

### User Story 2 - O mesmo contexto em qualquer estratégia (Priority: P1)

O plantonista troca de estratégia ou pede reflexão, e o copiloto parte do mesmo contexto, com os mesmos cortes. Há um lugar
só em que o pedido é montado.

**Why this priority**: tetos que valessem só para algumas estratégias tornariam a comparação entre elas injusta e o custo
imprevisível.

**Independent Test**: enviar o mesmo pedido, com tetos baixos, às duas estratégias, com e sem reflexão, e comparar o que
cada uma recebeu.

**Acceptance Scenarios**:

1. **Given** uma conversa que passa dos tetos, **When** o mesmo pedido vai para cada estratégia, com e sem reflexão, **Then**
   todas recebem o mesmo texto montado.
2. **Given** uma conversa dentro dos tetos, **When** chega uma mensagem nova, **Then** o texto enviado é idêntico ao de antes
   desta feature.
3. **Given** uma comparação de estratégias sem conversa nem pessoa identificada, **When** ela roda, **Then** nada muda.
4. **Given** uma estratégia acrescentada depois, **When** ela é usada pelo `/chat`, **Then** os tetos já valem, sem nada
   próprio nela.

---

### User Story 3 - Ajustar os tetos sem mexer no código (Priority: P2)

Quem opera o servidor muda o teto de cada seção na configuração do ambiente. Sem configurar nada, valem 200 para o resumo,
1.200 para a janela e 300 para as memórias. Um valor errado é recusado na subida, com o nome da variável.

**Why this priority**: o tamanho ideal depende do modelo e do custo aceitável, e só se descobre usando.

**Independent Test**: subir o servidor sem configuração, com valores válidos e com valores inválidos.

**Acceptance Scenarios**:

1. **Given** nenhuma variável definida, ou definida em branco, **When** o servidor sobe, **Then** valem os tetos padrão.
2. **Given** um teto definido, **When** o servidor sobe, **Then** ele vale para todos os pedidos, e os demais ficam no padrão.
3. **Given** um teto negativo, fracionário ou que não é número, **When** o servidor sobe, **Then** ele não começa a atender, e
   a mensagem diz qual variável corrigir.
4. **Given** um teto igual a zero, **When** chega uma mensagem, **Then** a seção não aparece no pedido.

---

### User Story 4 - Ver o que ficou de fora (Priority: P2)

A resposta diz quantas mensagens e quantos fatos foram cortados por falta de orçamento, e se o resumo ficou de fora. Quem
calibra os tetos vê na hora se estão apertados demais.

**Why this priority**: sem isso, um corte só seria percebido quando o copiloto parecesse ter esquecido algo.

**Independent Test**: comparar os números da resposta com o que a execução recebeu, com e sem cortes.

**Acceptance Scenarios**:

1. **Given** um pedido com cortes, **When** a resposta chega, **Then** as métricas trazem o número de mensagens e de fatos
   cortados e se o resumo ficou de fora.
2. **Given** um pedido sem cortes, **When** a resposta chega, **Then** os mesmos campos aparecem, zerados.
3. **Given** qualquer pedido, **When** a resposta chega, **Then** as métricas não trazem nenhum texto da conversa, do resumo
   ou dos fatos.

---

### Edge Cases

- A mensagem mais recente sozinha passa do teto da janela: em vez de sumir, ela é cortada no fim, com uma marca, e ocupa a
  janela inteira. Sem isso, "resolva ele" ficaria sem nenhuma referência.
- O fato mais próximo sozinho passa do teto das memórias: fica de fora. Meio fato pode dizer o contrário do fato inteiro.
- Dois fatos com a mesma proximidade: o mais antigo sai primeiro.
- Mensagem antiga curta, atrás de uma longa que não coube: também sai. A janela nunca tem buracos no meio.
- Teto da janela em zero, com resumo: vai só o resumo. Teto do resumo em zero: como uma conversa sem resumo.
- Todos os tetos em zero: a execução recebe só a mensagem atual, como numa conversa nova.
- Mensagem cortada da janela: continua guardada e entra no próximo resumo. Se o resumo falhar, ela espera o seguinte.
- Fato cortado: continua guardado, mas não pode ser apagado pelo copiloto nesse pedido, porque ele não o vê.
- Teto do resumo diferente de zero: vale para o próximo resumo guardado. Um resumo guardado com um teto maior vai inteiro até
  ser refeito (a cada 4 turnos, a partir do 9º), porque o resumo nunca é cortado na montagem.
- Teto do resumo em zero: o resumo sai do pedido, mas continua sendo feito e guardado com o padrão de 200, para voltar se o
  teto mudar.
- Nome com o prefixo que não é um dos três (por exemplo, `CONTEXT_BUDGET_SYSTEM`, ou o antigo `CONTEXT_BUDGET_WINDOW`): o
  servidor não sobe e diz quais são os nomes válidos. Em branco, o nome é ignorado.
- Conversa com mais de 16 mensagens ainda não resumidas: o limite de 16 (011) vale antes; o teto age sobre o que sobrar.
- Mensagem atual muito longa: segue inteira, mesmo que sozinha pese mais que todos os tetos.

## Requirements *(mandatory)*

### Functional Requirements

**Montagem**

- **FR-001**: Um único componente MUST montar o texto que a execução recebe, a partir do resumo, das mensagens recentes, dos
  fatos lembrados e da mensagem atual, para todas as estratégias e para a reflexão.
- **FR-002**: Quando nada passa do teto, o texto montado MUST ser idêntico ao de antes desta feature, na mesma ordem e com os
  mesmos rótulos e regras de uso.
- **FR-003**: As instruções do sistema, as definições das ferramentas e a mensagem atual MUST NOT ser cortadas nem alteradas,
  qualquer que seja o teto.
- **FR-004**: Uma seção que fica vazia MUST sair por completo, com os seus rótulos e regras.

**Tetos e ordem de corte**

- **FR-005**: O resumo, a janela e as memórias MUST ter, cada um, um teto próprio, medido pela estimativa de tokens do projeto
  (010). A folga de uma seção MUST NOT aumentar o teto de outra.
- **FR-006**: O teto MUST contar o conteúdo da seção: o texto do resumo, das mensagens e dos fatos. Rótulos e regras fixas
  MUST NOT contar.
- **FR-007**: Acima do teto da janela, as mensagens MUST sair inteiras, da mais antiga para a mais nova, até o resto caber. As
  que ficam MUST ser as mais recentes, sem buracos e na ordem da conversa.
- **FR-008**: Se a mensagem mais recente sozinha não couber e o teto for maior que zero, ela MUST ser cortada no fim e marcada
  como cortada, dentro do teto.
- **FR-009**: Acima do teto das memórias, os fatos MUST sair inteiros, do menos próximo da mensagem para o mais próximo, até o
  resto caber. Em empate, sai o mais antigo. Um fato MUST NOT ser cortado pela metade.
- **FR-010**: O resumo MUST NOT ser cortado na montagem. O tamanho dele é limitado ao ser guardado, a 200 tokens estimados (011).
  Só o teto zero o remove.
- **FR-011**: Com a mesma entrada e os mesmos tetos, o resultado MUST ser sempre o mesmo.

**Configuração**

- **FR-012**: Cada teto MUST poder ser definido no ambiente do servidor, por variáveis com o prefixo `CONTEXT_BUDGET_`.
  Ausente ou em branco, valem 200 para o resumo, 1.200 para a janela e 300 para as memórias.
- **FR-013**: Um teto MUST ser um número inteiro a partir de zero. Qualquer outro valor MUST impedir a subida do servidor, com
  uma mensagem que nomeia a variável, como nas demais configurações.
- **FR-013a**: Uma variável preenchida com o prefixo `CONTEXT_BUDGET_` que não seja uma das três MUST impedir a subida, com uma
  mensagem que a nomeia e lista as válidas, sem mostrar o valor.
- **FR-013b**: Acima de zero, o teto do resumo MUST ser o tamanho máximo do resumo guardado, e o pedido de resumo MUST pedir
  3/4 dele (150 com o padrão). Em zero, o resumo é guardado com o padrão de 200.

**Convivência com o que já existe**

- **FR-014**: O corte MUST valer só para o pedido em curso: nenhuma mensagem, resumo ou fato guardado é apagado ou alterado.
- **FR-015**: O teto MUST NOT mudar quando o resumo é refeito nem o que entra nele (011). Uma mensagem cortada da janela MUST
  entrar no próximo resumo como as outras.
- **FR-016**: A chamada que faz o resumo e a do aprendizado (009) MUST NOT mudar. Exceção (FR-013b): com um teto do resumo
  diferente do padrão, o tamanho pedido no prompt do resumo acompanha o teto; o resto do texto não muda.
- **FR-017**: O que a própria execução produz, como resultados de ferramentas e passos do plano, MUST NOT ser limitado por esta
  feature.

**Visibilidade**

- **FR-018**: Toda resposta 200 do `/chat` MUST trazer, em `metrics`, quantas mensagens e quantos fatos foram cortados por
  orçamento, no todo ou em parte, e se o resumo ficou de fora. Sem cortes, zeros e falso.
- **FR-019**: `metrics.historyMessages` MUST contar as mensagens que a execução recebeu, depois dos cortes, e
  `metrics.contextBreakdown` MUST medir o texto enviado, já cortado.
- **FR-020**: As métricas de corte MUST NOT trazer textos nem ids.

**Compatibilidade e testes**

- **FR-021**: O pedido, os corpos de erro, a arena, o bench e o servidor MCP MUST ficar como estão.
- **FR-022**: Os contratos publicados, o guia do projeto e o exemplo de configuração MUST ser atualizados.
- **FR-023**: `npm test` MUST continuar sem rede e sem modelo de linguagem real, e cobrir: tetos baixos cortando na ordem certa
  em cada seção, tetos decrescentes, teto exato, zero, seção independente das outras, mensagem mais recente maior que a
  janela, empate de proximidade, intocáveis, texto idêntico sem cortes, as duas estratégias e a reflexão, configuração
  ausente, válida e inválida, métricas com e sem cortes, e mensagem cortada que entra no resumo seguinte.

### Key Entities *(include if feature involves data)*

- **Seção**: uma parte do contexto com origem própria. Instruções e mensagem atual são intocáveis; resumo, janela e memórias
  têm teto.
- **Orçamento**: os três tetos, em tokens estimados. Vale para todos os pedidos enquanto o servidor está no ar.
- **Contexto montado**: o texto entregue à execução, com o que coube de cada seção.
- **Cortes**: o que ficou de fora por orçamento num pedido: mensagens, fatos e se o resumo saiu. Não é guardado.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Em 100% dos pedidos, as mensagens e os fatos ficam, cada um, dentro do seu teto, e o resumo, dentro de 200 tokens,
  pela estimativa do projeto.
- **SC-002**: Com tetos baixos, a ordem de corte é a esperada em 100% dos casos de teste: mensagem mais antiga e fato
  menos próximo. O resumo vai inteiro.
- **SC-003**: Em conversas dentro dos tetos, 100% dos pedidos enviam exatamente o mesmo texto de antes.
- **SC-004**: Com os tetos padrão, resumo, janela e memórias somam no máximo 1.700 tokens estimados por pedido montado, seja
  qual for o tamanho das respostas anteriores.
- **SC-005**: Todas as estratégias, com e sem reflexão, recebem o mesmo texto para o mesmo pedido.
- **SC-006**: Quem opera muda um teto e o vê valer em menos de 1 minuto, só com configuração e reinício.
- **SC-007**: Montar o contexto acrescenta no máximo 10 milissegundos por pedido, mesmo com mensagens no tamanho máximo.

## Assumptions

- **Diretrizes para o plano**, vindas do pedido: componente em `src/context/context-builder.ts`, variáveis
  `CONTEXT_BUDGET_*` e os padrões 200, 1.200 e 300.
- **Nomes das variáveis**: `CONTEXT_BUDGET_SUMMARY`, `CONTEXT_BUDGET_HISTORY` e `CONTEXT_BUDGET_MEMORIES`. Até 2026-12-15, a
  da janela era `CONTEXT_BUDGET_WINDOW`.
- **"Todas as estratégias"**: as do `/chat`, atuais e futuras, com e sem reflexão. Arena e bench não têm conversa nem pessoa,
  então nada neles pode ser cortado.
- **Estimativa**: 1 token a cada 4 caracteres. Medida na 010, fica de 14% a 26% abaixo do real, então os tetos reais são um
  pouco maiores que os configurados.
- **Muda uma garantia da 011**: até aqui, sem falhas, toda mensagem estava no resumo ou ia por inteiro. Agora, uma mensagem
  ainda não resumida pode ficar de fora por alguns turnos: até 3, se as 8 mais recentes couberem no teto, e até 7 se só a
  última couber. Foi a escolha feita em Clarifications. O teto da janela é o ajuste para isso.
- **Sem teto total**: cada seção tem o seu, e não há um limite para a soma nem para o pedido inteiro.
- **Dependências**: estimativa de tokens (010), resumo (011), e a proximidade que o recall já calcula (008).
- **Fora do escopo**: limitar resultados de ferramentas, contar tokens com o tokenizador do modelo, tetos por pedido ou por
  pessoa, ajuste automático e antecipar o resumo quando a janela estoura.
