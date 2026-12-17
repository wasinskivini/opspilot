# Feature Specification: Conversa persistente no `POST /chat`

**Feature Branch**: `007-persistent-conversation`

**Created**: 2026-12-11

**Status**: Draft

**Input**: User description: "Conversa persistente: - ConversationStore (append/lastMessages/create) + tabela messages como no SqliteOpsStore - /chat: conversationId opcional, devolvido na resposta - 12 últimas mensagens no prompt via composição; métrica historyMessages - testes \":memory:\" + fake"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Continuar a conversa com o copiloto (Priority: P1)

O plantonista pergunta algo ao OpsPilot e recebe, junto com a resposta, o identificador da conversa.
Ao enviar a próxima mensagem com esse identificador, o copiloto entende referências ao que já foi
dito ("resolve ele", "e o segundo alerta?", "qual é o runbook desse serviço?"), sem que o
plantonista repita o contexto.

**Why this priority**: é o motivo da feature. Hoje cada pedido é independente, e o plantonista
precisa repetir ids, serviços e decisões a cada mensagem, no meio de um incidente.

**Independent Test**: com uma estratégia falsa e determinística, enviar uma mensagem sem
identificador, reenviar outra com o identificador recebido e conferir que a segunda execução
recebeu a pergunta e a resposta anteriores, na ordem, junto com a mensagem nova.

**Acceptance Scenarios**:

1. **Given** o servidor no ar, **When** o cliente envia uma mensagem sem `conversationId`, **Then**
   a resposta 200 traz um `conversationId` novo e a execução não recebeu histórico.
2. **Given** uma conversa com uma troca (pergunta e resposta), **When** o cliente envia uma
   mensagem com o `conversationId` dela, **Then** a execução recebe as 2 mensagens anteriores, em
   ordem cronológica e com a autoria de cada uma, e a resposta traz o mesmo `conversationId`.
3. **Given** uma conversa em que o copiloto abriu o `INC-001`, **When** o plantonista envia
   "resolve ele", **Then** o copiloto resolve o `INC-001`, sem abrir outro incidente.
4. **Given** duas conversas, **When** o cliente envia uma mensagem em uma delas, **Then** a execução
   recebe só as mensagens dessa conversa.
5. **Given** uma conversa existente, **When** o cliente a continua com outra estratégia ou com
   `reflect: true`, **Then** o histórico chega do mesmo jeito à estratégia escolhida e à reflexão.

---

### User Story 2 - Retomar a conversa depois de um reinício (Priority: P1)

O servidor é reiniciado durante o plantão (atualização, queda, troca de máquina de trabalho) e o
plantonista continua a conversa de onde parou, com o mesmo identificador.

**Why this priority**: é o "persistente" do pedido. Uma conversa que some com o processo falha
justamente quando o ambiente está instável.

**Independent Test**: gravar uma conversa numa base em arquivo temporário, fechar, reabrir a mesma
base e conferir que as mensagens voltam iguais e na mesma ordem.

**Acceptance Scenarios**:

1. **Given** uma conversa gravada na base padrão, **When** o servidor reinicia e o cliente envia uma
   mensagem com o mesmo `conversationId`, **Then** a execução recebe o histórico anterior ao
   reinício.
2. **Given** uma base criada antes desta feature, com incidentes gravados, **When** o servidor novo
   a abre, **Then** ela passa a aceitar conversas e nenhum dado existente é perdido ou alterado.
3. **Given** o servidor iniciado com a base em memória, **When** ele é encerrado, **Then** as
   conversas são descartadas com o resto da base.

---

### User Story 3 - Histórico limitado e visível (Priority: P2)

Uma conversa pode durar o plantão inteiro sem que cada pergunta fique mais cara e mais lenta: só as
12 mensagens mais recentes acompanham a pergunta nova. Quem consome a API vê, nas métricas da
resposta, quantas mensagens de histórico foram usadas.

**Why this priority**: o limite protege custo e latência, e a métrica explica por que o copiloto
"esqueceu" algo antigo. A conversa já tem valor sem isso, por isso vem depois.

**Independent Test**: enviar 8 mensagens na mesma conversa com a estratégia falsa e conferir a
métrica em cada resposta e as mensagens que a última execução recebeu.

**Acceptance Scenarios**:

1. **Given** uma conversa nova, **When** o cliente envia 8 mensagens em sequência, **Then**
   `metrics.historyMessages` vale 0, 2, 4, 6, 8, 10, 12 e 12.
2. **Given** uma conversa com 14 mensagens gravadas, **When** o cliente envia a próxima, **Then** a
   execução recebe as 12 mais recentes, da mais antiga para a mais nova, e as 2 primeiras ficam fora.
3. **Given** a conversa do cenário anterior, **When** a base é consultada, **Then** todas as
   mensagens continuam gravadas: o limite vale para o que o modelo recebe, não para o que se guarda.

---

### User Story 4 - Erros claros e histórico coerente (Priority: P2)

Se o cliente envia um identificador que não existe, recebe um erro que diz isso, em vez de o copiloto
começar em silêncio uma conversa sem contexto. Um pedido que falha não deixa uma pergunta sem
resposta no histórico.

**Why this priority**: perder o contexto em silêncio é pior que um erro, porque o plantonista segue
achando que o copiloto sabe do que ele fala.

**Independent Test**: enviar identificadores desconhecidos e inválidos e provocar tempo esgotado com
a estratégia falsa, conferindo status, código do erro, ausência de execução e mensagens gravadas.

**Acceptance Scenarios**:

1. **Given** um `conversationId` bem formado que não existe, **When** o cliente envia o pedido,
   **Then** recebe 404 com o código `CONVERSATION_NOT_FOUND` e o identificador recebido, e nada é
   executado nem gravado.
2. **Given** um `conversationId` vazio, só com espaços, `null` ou que não é texto, **When** o cliente
   envia o pedido, **Then** recebe 400 apontando o campo `conversationId`.
3. **Given** uma conversa existente, **When** um pedido nela termina em 504 ou 500, **Then** a
   conversa fica como estava antes do pedido e pode ser continuada.
4. **Given** uma execução que termina com resposta parcial (200, `stoppedBy` igual a
   `iteration-limit` ou `error`), **When** a resposta é enviada, **Then** a pergunta e a resposta
   parcial ficam no histórico, porque foi isso que o plantonista viu.

---

### Edge Cases

- `conversationId` ausente: sempre começa uma conversa nova. O servidor não tenta adivinhar a última.
- `conversationId` inventado pelo cliente: 404. Só o servidor cria identificadores.
- Estratégia desconhecida e conversa inexistente no mesmo pedido: 422, porque a estratégia é
  verificada antes da conversa.
- Primeiro pedido que falha (504, 500 ou cliente desconectado): nenhum identificador é devolvido e
  nenhuma conversa fica gravada.
- Tempo esgotado depois de uma ação já gravada (ex.: incidente aberto): a ação permanece, mas a troca
  não entra no histórico. O copiloto descobre o incidente consultando a base.
- Falha ao gravar a troca depois de uma execução concluída: 500. O cliente nunca recebe um
  `conversationId` que não reflita a resposta enviada.
- Dois pedidos simultâneos na mesma conversa: cada um usa o histórico que existia quando começou. As
  trocas são gravadas inteiras, na ordem em que terminam, sem se misturar.
- Histórico com pedidos de ação já atendidos ("abra um incidente…"): é contexto. O copiloto não
  repete a ação ao responder à mensagem nova.
- Histórico desatualizado (ex.: o incidente citado foi resolvido pelo servidor MCP, ou a base voltou
  ao seed): para o estado atual, valem as ferramentas, não o que foi dito antes.
- Pergunta sobre a própria conversa ("qual foi o primeiro alerta que você citou?") com
  `reflect: true`: o crítico também vê o histórico e não reprova a resposta por falta de observação.
- Histórico longo mais mensagem nova acima de 4.000 caracteres: o limite de tamanho do pedido vale só
  para a mensagem nova.

## Requirements *(mandatory)*

### Functional Requirements

**Conversa no pedido e na resposta**

- **FR-001**: O `POST /chat` MUST aceitar `conversationId` opcional (texto não vazio depois de
  remover espaços). Os demais campos e suas regras MUST ficar como estão.
- **FR-002**: Sem `conversationId`, o sistema MUST começar uma conversa nova com um identificador
  único, gerado pelo servidor e impraticável de adivinhar.
- **FR-003**: Toda resposta 200 MUST trazer o `conversationId` da conversa, nova ou continuada.
- **FR-004**: `conversationId` fora das regras do FR-001 MUST receber 400 (`INVALID_BODY`), com o
  problema no campo `conversationId`.
- **FR-005**: `conversationId` válido que não corresponde a uma conversa gravada MUST receber 404 com
  o código `CONVERSATION_NOT_FOUND`, distinto do código de rota inexistente, e o identificador
  recebido.
- **FR-006**: Pedidos rejeitados (400, 404, 413, 422) MUST NOT executar estratégia, chamar o modelo,
  criar conversa ou gravar mensagem.

**Histórico na execução**

- **FR-007**: Ao continuar uma conversa, a execução MUST receber as 12 mensagens mais recentes dela
  (ou todas, se houver menos), da mais antiga para a mais nova, com a autoria de cada uma. A mensagem
  nova não conta entre as 12.
- **FR-008**: O histórico MUST chegar igualmente a qualquer estratégia do catálogo e à reflexão
  (crítico e regeneração), sem mudança nas estratégias. Uma estratégia nova no catálogo MUST receber
  histórico sem código próprio para isso.
- **FR-009**: O histórico MUST estar separado da mensagem nova e identificado como contexto: o agente
  atende só à mensagem nova, não repete ações de pedidos anteriores e confirma pelas ferramentas o
  estado atual de alertas e incidentes.
- **FR-010**: Sem histórico, a entrada da execução MUST ser idêntica à de hoje (só a mensagem).
- **FR-011**: As métricas da resposta MUST trazer `historyMessages`: quantas mensagens de histórico a
  execução recebeu, um inteiro de 0 a 12.
- **FR-012**: O trace MUST trazer só os eventos da execução atual, sem o histórico.

**Gravação**

- **FR-013**: Quando a execução termina (200, inclusive resposta parcial), o sistema MUST gravar a
  mensagem do usuário e a resposta enviada, nessa ordem, antes de responder. As duas são gravadas
  juntas ou nenhuma é.
- **FR-014**: Um pedido que termina em 504 ou 500, ou cuja execução é interrompida porque o cliente
  desconectou, MUST NOT gravar mensagens nem deixar uma conversa nova gravada.
- **FR-015**: Cada mensagem MUST guardar a conversa, a autoria (usuário ou assistente, e só essas), o
  texto e a data. A ordem de gravação MUST ser preservada mesmo com datas iguais.
- **FR-016**: As conversas MUST ficar na mesma base de dados das operações e sobreviver ao reinício do
  servidor. Com a base em memória, são descartadas no encerramento.
- **FR-017**: Uma base criada antes desta feature MUST passar a aceitar conversas ao ser aberta, sem
  intervenção manual e sem perder dados.
- **FR-018**: Restaurar os dados de operação (seed, restauração da arena entre estratégias) MUST NOT
  apagar conversas.

**Compatibilidade**

- **FR-019**: A arena, o bench e o servidor MCP MUST manter o comportamento e a saída atuais: não
  criam nem leem conversas.
- **FR-020**: O contrato publicado do `POST /chat` e o guia do projeto MUST ser atualizados com o
  campo novo, a métrica e o erro 404, substituindo a garantia de "pedidos sem histórico".

**Testes**

- **FR-021**: MUST existir testes automatizados, sem rede, sem modelo real e sem tocar a base de
  desenvolvimento, cobrindo: criar conversa, gravar e ler as últimas mensagens (ordem, limite,
  isolamento entre conversas, autoria inválida recusada pela base); reabertura da base; base anterior
  à feature; e, por pedidos HTTP reais com uma estratégia falsa, conversa nova, continuação, limite
  de 12, métrica, histórico com reflexão, 400, 404, resposta parcial gravada e nada gravado em 504 e
  500.

### Key Entities *(include if feature involves data)*

- **Conversa**: sequência de mensagens entre o plantonista e o copiloto, com um identificador gerado
  pelo servidor. Existe a partir da primeira troca concluída.
- **Mensagem**: um texto da conversa, com autoria (usuário ou assistente), data e posição. Pertence a
  uma única conversa e não muda depois de gravada.
- **Troca**: a mensagem do usuário e a resposta do copiloto a ela, gravadas juntas.
- **Histórico da execução**: as mensagens mais recentes da conversa (até 12) que acompanham a
  mensagem nova. Sua quantidade aparece na métrica `historyMessages`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Na conversa de referência sobre o seed ("Abra um incidente sev2 para o checkout-api" e
  depois "Agora resolva ele"), o copiloto resolve o incidente recém-aberto, sem abrir outro, em pelo
  menos 9 de 10 execuções.
- **SC-002**: 100% das respostas 200 trazem um identificador que o pedido seguinte consegue usar,
  inclusive depois de reiniciar o servidor.
- **SC-003**: Em 100% dos casos verificados, a quantidade de histórico informada é igual à recebida
  pela execução e nunca passa de 12, qualquer que seja o tamanho da conversa.
- **SC-004**: Em 100% dos casos verificados, nenhuma mensagem de uma conversa aparece em outra.
- **SC-005**: Clientes que não enviam o identificador continuam funcionando sem nenhuma mudança: a
  resposta só ganha informações novas.
- **SC-006**: 100% dos pedidos com conversa inexistente são rejeitados em menos de 1 segundo, sem
  nenhuma chamada ao modelo.
- **SC-007**: Depois de um pedido que falha (504 ou 500), 100% das conversas verificadas ficam iguais
  ao que eram e aceitam a próxima mensagem.
- **SC-008**: Ler e gravar a conversa acrescenta menos de 100 ms por pedido, mesmo numa conversa com
  1.000 mensagens.

## Assumptions

- Depende das features 002 (reflexão), 003 (`POST /chat`) e 004 (base SQLite). Substitui a suposição
  da 003 de que cada pedido é independente.
- As 12 mensagens são as já gravadas, sem contar a nova: 12 mensagens = 6 trocas.
- O histórico guarda só o texto da pergunta e da resposta final. Trace, observações das ferramentas,
  estratégia usada e métricas não são gravados nem reenviados ao modelo.
- As mensagens do histórico vão inteiras, sem corte nem resumo. O tamanho é contido pelo limite de 12.
- O seed não apaga conversas: ele cuida dos dados de operação. Como reinicia a numeração dos
  incidentes, uma conversa antiga pode citar um `INC-NNN` que passou a ser outro; por isso o estado
  atual sempre vem das ferramentas (FR-009).
- Público e segurança como na 003: rede de confiança, sem autenticação. Quem tem o identificador pode
  continuar a conversa. As mensagens ficam em texto claro na base local, que o git ignora.
- As conversas ficam guardadas por tempo indeterminado.
- Diretrizes do pedido para o plano:
  - um contrato `ConversationStore` com `create`, `append` e `lastMessages`, na camada Store, separado
    do contrato de operações;
  - uma tabela `messages` com as mesmas regras do `SqliteOpsStore` (autoria restrita por `CHECK`,
    instruções preparadas, conferência da estrutura na abertura);
  - o histórico entra no prompt por composição em volta da estratégia já resolvida, com ou sem
    reflexão, e não por mudança dentro de cada estratégia;
  - testes do store em `:memory:` e testes HTTP com a estratégia falsa.
- Fora do escopo: listar, ler, renomear ou apagar conversas pela API; resumir mensagens antigas;
  expirar conversas; configurar o limite de 12 por pedido ou por variável de ambiente; conversa na
  arena, no bench ou no servidor MCP; streaming; interface gráfica.
