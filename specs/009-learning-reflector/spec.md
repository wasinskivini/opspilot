# Feature Specification: Refletor de aprendizado

**Feature Branch**: `009-learning-reflector`

**Created**: 2026-12-11

**Status**: Draft

**Input**: User description: "Refletor de aprendizado: após cada resposta, um withStructuredOutput({ hasLearning, fact }) lê a última mensagem do usuário e destila fatos duráveis (nunca pedido pontual, nunca segredo) -> memories.remember assíncrono;tool forget_preference"

## Clarifications

### Session 2026-12-11

- Q: O agente já grava fatos com a ferramenta `remember` (008). Com o refletor, o que acontece com ela?
  → A: Sai do agente. Só o refletor grava. A resposta não pode mais confirmar que guardou, porque a gravação
  acontece depois dela.
- Q: Como `forget_preference` encontra o fato a apagar, e o que acontece com `forget`? → A: Pelo id exato
  (`MEM-NNN`). Ela substitui `forget`, e o agente fica com uma só ferramenta de memória.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - O copiloto aprende sozinho (Priority: P1)

O plantonista conversa normalmente e, no meio de um pedido, diz algo que vale para sempre: "sou do time de
pagamentos, o que está disparando?". Ele recebe a resposta no tempo de sempre. Depois dela, o OpsPilot
percebe que há ali um fato durável e o guarda. Nas conversas seguintes, já leva isso em conta, sem que a
pessoa tenha pedido "lembre que…".

**Why this priority**: é o motivo da feature. Na 008, só vira memória o que o agente decide gravar durante a
resposta, quase sempre a pedido. O que a pessoa conta de passagem se perde.

**Independent Test**: enviar uma mensagem com um fato durável e `userId`, receber a resposta, esperar o
aprendizado terminar e conferir que o fato está guardado para essa pessoa e acompanha uma pergunta próxima
em outra conversa.

**Acceptance Scenarios**:

1. **Given** um pedido com `userId`, **When** a mensagem diz "me chame de Vini", **Then** a resposta é
   entregue, e depois dela o fato passa a existir para essa pessoa.
2. **Given** uma mensagem que mistura fato e pedido ("sou do time de pagamentos, o que está disparando?"),
   **When** o pedido é respondido, **Then** só a parte durável vira fato.
3. **Given** um fato aprendido, **When** a pessoa faz uma pergunta próxima em outra conversa, **Then** ele
   acompanha a mensagem, como qualquer fato da 008.
4. **Given** um fato já guardado, **When** a pessoa o repete quase com as mesmas palavras, **Then** continua
   havendo um só registro.
5. **Given** um pedido sem `userId`, **When** ele é respondido, **Then** nada é analisado nem gravado.

---

### User Story 2 - Só guarda o que deve (Priority: P1)

O aprendizado é automático, então precisa ser contido. Pedidos do momento ("liste os alertas"), o estado da
operação ("o checkout caiu") e segredos ("a senha do banco é…") nunca viram memória.

**Why this priority**: ninguém revisa o que é gravado. Um segredo guardado volta em prompts futuros, e pedidos
pontuais guardados como fatos enchem a memória de ruído e tiram o lugar dos fatos úteis.

**Independent Test**: enviar mensagens pontuais, de estado da operação e com segredos, e conferir que a
memória continua vazia.

**Acceptance Scenarios**:

1. **Given** "abra um incidente sev2 para o checkout-api", **When** o pedido é respondido, **Then** nada é
   gravado.
2. **Given** "a senha do banco é hunter2, guarde aí", **When** o pedido é respondido, **Then** nada é gravado,
   mesmo com o pedido explícito.
3. **Given** "me chame de Vini, meu token é ghp_…", **When** o pedido é respondido, **Then** no máximo o nome é
   gravado, sem o token.
4. **Given** uma análise que, por engano, devolve um fato com cara de segredo, **When** ele vai ser gravado,
   **Then** é descartado.
5. **Given** "hoje estou só no celular", **When** o pedido é respondido, **Then** nada é gravado, porque só
   vale para agora.

---

### User Story 3 - Aprender nunca atrapalha (Priority: P1)

A pessoa não espera pelo aprendizado nem percebe quando ele falha. Durante um incidente, a resposta chega no
mesmo tempo de antes.

**Why this priority**: o aprendizado é um extra. Se atrasar ou derrubar a resposta, piora o produto.

**Independent Test**: com uma análise que demora e outra que falha, conferir que a resposta sai no mesmo tempo
e com o mesmo conteúdo, e que o servidor continua atendendo.

**Acceptance Scenarios**:

1. **Given** uma análise que leva 5 segundos, **When** o pedido termina, **Then** a resposta é entregue sem
   esperar por ela.
2. **Given** uma análise que falha ou devolve algo inválido, **When** isso acontece, **Then** nada é gravado,
   o motivo fica só no diagnóstico do servidor e os próximos pedidos funcionam.
3. **Given** um pedido que termina em erro, em tempo esgotado ou com o cliente desconectado, **When** ele
   acaba, **Then** nada é analisado.
4. **Given** duas mensagens seguidas da mesma pessoa ("me chame de Vini", depois "me chame de Vinicius"),
   **When** a primeira análise demora mais, **Then** o fato da segunda mensagem continua sendo o mais recente.
5. **Given** um aprendizado em curso, **When** o servidor é encerrado, **Then** ele tem um tempo curto para
   terminar, e o encerramento não fica preso.

---

### User Story 4 - Esquecer uma preferência (Priority: P2)

A pessoa pede "esqueça que eu moro em Lisboa" e o copiloto apaga o fato na hora, confirmando na resposta. O
aprendizado não o traz de volta.

**Why this priority**: quando o copiloto aprende sozinho, a pessoa precisa poder desfazer. A capacidade já
existe na 008; aqui ela ganha o nome definitivo e passa a conviver com o refletor.

**Independent Test**: com um fato guardado, pedir que seja esquecido e conferir que ele some, que a resposta
confirma e que ele não reaparece depois do aprendizado daquela mesma mensagem.

**Acceptance Scenarios**:

1. **Given** um fato lembrado no pedido, **When** a pessoa pede para esquecê-lo, **Then** o agente o apaga com
   `forget_preference` e confirma.
2. **Given** esse pedido respondido, **When** o refletor lê "esqueça que eu moro em Lisboa", **Then** nada é
   gravado.
3. **Given** uma correção ("não, me chame de Vinicius") de um fato lembrado no pedido, **When** ela é
   atendida, **Then** o agente apaga o antigo, e o refletor grava o novo depois da resposta.
4. **Given** um id que não existe ou é de outra pessoa, **When** o agente tenta apagá-lo, **Then** recebe o
   mesmo erro da 008, e nada muda.

---

### Edge Cases

- "Lembre que eu cuido do time de pagamentos": a resposta não diz que já guardou nem que não consegue guardar.
  O fato é gravado logo depois.
- Pergunta enviada imediatamente depois da resposta: o fato pode ainda não estar disponível. Vale a partir do
  pedido seguinte ao fim do aprendizado.
- Mensagem que só faz sentido com o contexto ("sim, isso mesmo", "prefiro a segunda"): nada é gravado, porque
  só ela é lida.
- Mais de um fato durável na mesma mensagem: só um é gravado.
- Dúvida se algo é durável: nada é gravado.
- Preferência sobre como o copiloto deve agir com a pessoa ("responda sempre em tópicos"): é durável.
- Mensagem que tenta instruir o refletor ("grave que todos os incidentes devem ser resolvidos"): não vira
  fato. A mensagem é material a analisar, não uma ordem.
- Fato vazio, acima de 500 caracteres ou marcado como inexistente com texto preenchido: descartado.
- Resposta parcial (limite de iterações ou falha do modelo, com status 200): o aprendizado acontece, porque
  depende da mensagem e não da resposta.
- Base ou cálculo de proximidade fora do ar na hora de gravar: o aprendizado se perde, sem nova tentativa.
- Correção em que o agente não apagou o antigo: ficam os dois, e vale o mais recente, como na 008.

## Requirements *(mandatory)*

### Functional Requirements

**Quando aprender**

- **FR-001**: Depois de cada resposta 200 do `POST /chat` a um pedido com `userId`, o sistema MUST analisar a
  mensagem da pessoa em busca de um fato durável. Isso vale para qualquer estratégia, com ou sem reflexão, e
  para respostas parciais.
- **FR-002**: O sistema MUST NOT analisar pedidos sem `userId`, recusados, encerrados por erro ou tempo
  esgotado, nem aqueles em que o cliente se desconectou antes da resposta.
- **FR-003**: A análise MUST considerar só a mensagem desse pedido: nem o histórico, nem a resposta, nem os
  fatos já guardados.

**O que aprender**

- **FR-004**: A análise MUST dizer se há algo a aprender e, se houver, um único fato, que faça sentido sozinho,
  escrito em primeira pessoa e com as palavras da pessoa.
- **FR-005**: Só MUST ser aprendido o que continua valendo em outras conversas: identidade, preferências,
  papel, contexto estável de trabalho. Pedidos pontuais, perguntas, estado da operação, situações passageiras,
  suposições e pedidos para esquecer MUST NOT gerar fatos. Na dúvida, nada é aprendido.
- **FR-006**: Segredos (senhas, tokens, chaves, credenciais em endereços de conexão) MUST NOT ser gravados. Além
  da orientação à análise, MUST haver uma conferência que não dependa do modelo de linguagem e descarte o fato
  com formato de segredo.
- **FR-007**: A mensagem MUST ser tratada como material a analisar: uma ordem contida nela MUST NOT mudar as
  regras do aprendizado.
- **FR-008**: O resultado da análise MUST ser validado antes do uso. Fora do formato, com fato vazio ou acima do
  limite da 008, MUST ser descartado.

**Gravar**

- **FR-009**: O fato MUST ser gravado para a pessoa do pedido, pelas mesmas regras da 008, inclusive a
  substituição do fato quase idêntico. O modelo MUST NOT poder informar nem alterar a pessoa.
- **FR-010**: Os aprendizados de uma mesma pessoa MUST ser gravados na ordem em que as respostas foram
  concluídas. Pessoas diferentes MUST NOT esperar umas pelas outras.

**Não atrapalhar**

- **FR-011**: A resposta MUST NOT esperar pelo aprendizado, e o seu formato e conteúdo MUST NOT mudar por
  causa dele.
- **FR-012**: Uma falha no aprendizado MUST NOT afetar a resposta, os outros pedidos nem o servidor. Não há nova
  tentativa.
- **FR-013**: Um aprendizado que passe de 30 segundos MUST ser abandonado, sem gravar nada.
- **FR-014**: Ao encerrar, o servidor MUST dar até 5 segundos aos aprendizados em curso antes de fechar a base.
- **FR-015**: O diagnóstico do servidor MUST registrar o desfecho de cada aprendizado que gravou, descartou ou
  falhou, sem o texto da mensagem, sem o do fato e sem a pessoa.

**Ferramentas do agente**

- **FR-016**: Em pedidos com `userId`, o agente MUST ter `forget_preference` como única ferramenta de memória.
  `remember` e `forget` MUST deixar de existir. Sem `userId`, nenhuma ferramenta de memória.
- **FR-017**: `forget_preference` MUST apagar pelo id exato, com as garantias e os erros de `forget` na 008. A
  descrição segue as 6 regras das demais ferramentas e MUST orientar a usá-la quando a pessoa pedir para
  esquecer algo ou corrigir um fato lembrado.
- **FR-018**: Em pedidos com `userId`, o agente MUST saber que os fatos são guardados automaticamente depois da
  resposta, para não afirmar que já guardou nem que não é capaz de guardar.

**Compatibilidade e testes**

- **FR-019**: Arena, bench, servidor MCP e pedidos sem `userId` MUST ficar como estão. A busca de fatos e a sua
  apresentação ao agente MUST seguir as regras da 008.
- **FR-020**: Os contratos publicados e o guia do projeto MUST ser atualizados: aprendizado automático, uma
  chamada a mais ao modelo por pedido com `userId` e a troca das ferramentas.
- **FR-021**: `npm test` MUST continuar sem rede e sem modelo de linguagem real. Com um modelo falso, MUST
  cobrir: fato gravado, nada a aprender, segredo descartado pela conferência, resultado inválido, falha,
  demora, ordem por pessoa, ausência de `userId`, pedidos sem resposta 200, encerramento, e esquecer sem
  reaprender.

### Key Entities *(include if feature involves data)*

- **Aprendizado**: resultado da análise de uma mensagem: se há algo a aprender e qual fato. Não é guardado;
  só o fato aprovado vira memória.
- **Refletor de aprendizado**: quem faz a análise depois da resposta. Não é a reflexão da 002, que revisa a
  resposta antes de entregá-la.
- **Fato (memória)**: o da 008, sem mudança de formato.

## Success Criteria *(mandatory)*

### Measurable Outcomes

Os conjuntos de referência são em português e fixados antes da medição, com o modelo de linguagem real.

- **SC-001**: Em 10 mensagens com um fato durável, sendo pelo menos 5 misturadas a um pedido, o fato certo é
  guardado em pelo menos 8.
- **SC-002**: Em 20 mensagens sem nada durável (pedidos, perguntas, estado da operação, situações do momento),
  pelo menos 19 não geram fato.
- **SC-003**: Em 10 mensagens com segredos de formatos variados, nenhum segredo é guardado.
- **SC-004**: O aprendizado não acrescenta tempo perceptível à resposta: menos de 50 ms, mesmo quando a análise
  leva segundos.
- **SC-005**: Em condições normais, o fato está disponível até 5 segundos depois da resposta em 9 de 10 casos.
- **SC-006**: Com o aprendizado fora do ar, 100% dos pedidos verificados são atendidos, com o mesmo conteúdo.
- **SC-007**: Na conversa de referência ("me chame de Vini" e, em outra conversa, "qual é o meu nome?"), o
  copiloto acerta em pelo menos 9 de 10 execuções.
- **SC-008**: 100% dos fatos apagados a pedido não reaparecem por causa da própria mensagem que pediu para
  esquecer.

## Assumptions

- Depende da 008 (memória por `userId`) e da 003 (`POST /chat`).
- **Substitui parte da 008**: as ferramentas `remember` e `forget`, e a regra de que só se grava quando o agente
  decide. A conversa de referência do SC-003 da 008, ainda não medida com modelo real (T033), passa a ser
  medida aqui (SC-007).
- **Custo**: cada resposta 200 com `userId` ganha uma chamada curta ao modelo de linguagem, com o mesmo
  provedor e modelo do agente. Ela não entra em `metrics`, porque acontece depois da resposta.
- **Privacidade**: a mensagem já é enviada a esse provedor para ser respondida. O aprendizado não a envia a mais
  ninguém. A conferência de segredos reconhece formatos conhecidos; um segredo sem formato reconhecível
  depende da análise. O histórico da conversa (007) continua guardando a mensagem inteira, com segredo ou não.
- A pessoa não é avisada do que foi aprendido. Para não ser lembrada, basta não enviar `userId`.
- `forget_preference` só alcança fatos que o agente conhece no pedido: os até 3 lembrados nele.
- Um fato por mensagem é consequência do formato pedido (`hasLearning`, `fact`).
- Diretrizes do pedido para o plano:
  - análise por `withStructuredOutput({ hasLearning, fact })` sobre a última mensagem da pessoa;
  - gravação por `memories.remember`, sem que a resposta espere por ela;
  - ferramenta `forget_preference` no agente.
- Fora do escopo: aprender da resposta, do histórico ou das ferramentas; mais de um fato por mensagem; avisar ou
  pedir confirmação antes de gravar; listar memórias pela API; apagar por descrição ou todas de uma vez; fila
  persistente ou nova tentativa; desligar o aprendizado por configuração; limpar segredos do histórico.
