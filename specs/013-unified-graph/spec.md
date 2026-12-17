# Feature Specification: Grafo unificado com roteador de estratégia

**Feature Branch**: `013-unified-graph`

**Created**: 2026-12-15

**Status**: Draft

**Input**: User description: "Grafo unificado: production-graph.ts: nós contexto, roteador, as 3 estratégias como nós e resposta. Roteador: withStructuredOutput (route, reason); tabela no prompt; evento \"route\" e campo node em todo evento de trace. /chat: strategy opcional (se vier, é o override no trace)"

## Clarifications

### Session 2026-12-15

- Q: Quais são as 3 estratégias que viram etapas do fluxo? → A: `react`, `plan-and-execute` e `reflection`, que é o `react`
  com a camada de reflexão (002). Nenhuma estratégia nova; a opção `reflect: true` continua valendo sobre as outras duas.
- Q: O esboço do grafo enviado na implementação usa os nós `contexto`, `roteador`, `planExecute`, `reflect` e `resposta`, em
  `src/graph/production-Graph.ts`, com o roteador lendo só a mensagem. O que vale? → A: os nós `contexto`, `roteador` e
  `resposta`, em português; as rotas e o campo `strategy` continuam `react`, `plan-and-execute` e `reflection`; o arquivo é
  `src/graph/production-graph.ts`; o roteador recebe o contexto montado.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - O copiloto escolhe como raciocinar (Priority: P1)

O plantonista manda uma mensagem sem dizer qual estratégia usar. O copiloto decide sozinho o caminho mais adequado: uma
consulta simples ("quais alertas estão disparando?") vai pelo caminho direto, com ferramentas; um pedido com várias etapas
("abra um incidente para cada alerta crítico e me diga o runbook de cada um") vai pelo caminho que planeja antes de agir. A
resposta mostra qual caminho foi escolhido e por quê, em uma frase.

**Why this priority**: É o valor central. Hoje o plantonista precisa conhecer as estratégias e escolher uma, ou fica com o
padrão, mesmo quando outra serviria melhor. Durante um incidente, ninguém deveria pensar nisso.

**Independent Test**: Mandar uma consulta simples e um pedido de várias etapas, sem estratégia, com um modelo falso que
decide o caminho. Cada resposta traz um evento de rota com o caminho e o motivo, e os eventos seguintes vêm do caminho
escolhido.

**Acceptance Scenarios**:

1. **Given** uma mensagem sem estratégia, **When** o pedido termina, **Then** o trace começa (depois do resumo, quando há) com
   um evento de rota que traz o caminho escolhido e o motivo, e a resposta vem desse caminho.
2. **Given** um roteador que escolhe o caminho que planeja, **When** o pedido termina, **Then** os eventos de plano e de
   execução aparecem no trace, e o campo da resposta que informa a estratégia usada traz esse caminho.
3. **Given** uma conversa em andamento, **When** a mensagem nova é uma continuação ("resolva ele"), **Then** o roteador decide
   vendo o mesmo contexto que a estratégia vai receber (resumo, mensagens recentes, fatos e mensagem atual).

---

### User Story 2 - Forçar uma estratégia quando for preciso (Priority: P1)

Quem já sabe qual estratégia quer (para comparar, depurar ou repetir um teste) continua podendo mandá-la no pedido. Nesse
caso, o roteador não é consultado: a escolha do cliente vale, e o trace registra que a rota veio de fora.

**Why this priority**: Mantém compatíveis os clientes atuais, a arena de comparação e os roteiros de teste, e evita gastar
uma chamada ao modelo quando a escolha já foi feita.

**Independent Test**: Mandar o mesmo pedido com uma estratégia definida. O trace traz o evento de rota marcado como escolha do
cliente, nenhuma chamada é feita ao roteador e a contagem de chamadas é a mesma de antes desta feature.

**Acceptance Scenarios**:

1. **Given** um pedido com estratégia válida, **When** ele termina, **Then** o evento de rota traz essa estratégia, a
   indicação de que foi escolha do cliente, e nenhuma chamada ao modelo foi feita para rotear.
2. **Given** um pedido com estratégia que não existe, **When** ele chega, **Then** a resposta é o mesmo erro de hoje, com a
   lista das válidas, e nada roda.
3. **Given** um pedido com a opção de reflexão ligada, com ou sem estratégia, **When** ele termina, **Then** a resposta passou
   pela reflexão, como hoje.

---

### User Story 3 - Saber de onde veio cada passo (Priority: P2)

Quem lê o trace de uma resposta vê, em cada evento, qual etapa do fluxo o produziu: montagem do contexto, roteador, a
estratégia escolhida ou a resposta final. Isso torna possível entender uma resposta ruim sem ler o código: se a rota foi
errada, se o plano foi ruim ou se a resposta final distorceu o que as ferramentas devolveram.

**Why this priority**: Diagnóstico. Sem isso, o evento de rota fica solto e não dá para separar o que cada etapa fez.

**Independent Test**: Um pedido com resumo, rota, uso de ferramentas e reflexão. Todo evento do trace tem a etapa
preenchida, e a ordem das etapas segue o fluxo.

**Acceptance Scenarios**:

1. **Given** qualquer resposta 200 do `/chat`, **When** o trace é lido, **Then** todo evento traz a etapa que o produziu, sem
   exceção.
2. **Given** um pedido que refaz o resumo, **When** o trace é lido, **Then** o evento de resumo vem da etapa de contexto, antes
   do evento de rota.

---

### User Story 4 - Uma falha do roteador não derruba o pedido (Priority: P2)

Se o roteador falhar, demorar demais ou devolver uma rota que não existe, o pedido segue pela estratégia padrão. O plantonista
recebe a resposta normalmente, e o trace mostra que a rota foi a padrão por falha do roteador.

**Why this priority**: O roteador é uma chamada a mais ao modelo, com os mesmos riscos de qualquer outra. Ele não pode virar
um ponto único de falha do copiloto.

**Independent Test**: Um modelo falso que falha, demora ou devolve uma rota inválida na chamada do roteador. A resposta é
200, vem da estratégia padrão, e o evento de rota diz que a escolha foi a padrão por falha, com o tipo da falha.

**Acceptance Scenarios**:

1. **Given** um roteador que falha ou passa do prazo, **When** o pedido termina, **Then** a resposta veio da estratégia
   padrão, e o evento de rota indica a falha, sem textos do modelo nem da conversa.
2. **Given** um roteador que devolve uma rota fora da lista, **When** o pedido termina, **Then** vale a estratégia padrão, como
   numa falha.

---

### Edge Cases

- Pedido sem mensagens anteriores, sem resumo e sem `userId`: o roteador decide só com a mensagem atual.
- Pedido que vence o prazo total enquanto o roteador decide: o mesmo erro de prazo de hoje, e nada é gravado.
- Cliente que se desconecta durante o roteamento: nenhuma estratégia começa.
- Rota escolhida, mas a estratégia termina pelo limite de iterações ou por erro: a resposta parcial de hoje, com o evento de
  rota no trace.
- Estratégia definida pelo cliente com maiúsculas diferentes (`React`): continua inválida, como hoje.
- Estratégia em branco: continua sendo um corpo inválido, como hoje. Só a ausência do campo aciona o roteador.
- A opção de reflexão ligada: vale para o caminho escolhido, seja pelo roteador, seja pelo cliente. Na rota `reflection`, que
  já reflete, ela não muda nada: a resposta passa pelo crítico uma vez só.
- O cliente pode forçar `reflection` como estratégia, do mesmo jeito que `react` e `plan-and-execute`.
- Arena, bench e servidor MCP: não passam pelo grafo de produção e não mudam.
- Uma estratégia nova registrada no catálogo: entra na tabela do roteador e vira uma rota possível, sem mudar o fluxo.

## Requirements *(mandatory)*

### Functional Requirements

**Fluxo**

- **FR-001**: Todo pedido do `/chat` MUST passar por um fluxo único, com as etapas, nesta ordem: contexto, roteador, uma
  estratégia e resposta.
- **FR-002**: A etapa de contexto MUST fazer o que o `/chat` já faz antes de executar: carregar a conversa, refazer o resumo
  quando for a hora, lembrar os fatos da pessoa e montar o contexto com os tetos (012). Nada disso muda de comportamento.
- **FR-003**: Cada estratégia disponível MUST ser uma etapa própria do fluxo e uma rota possível: `react`, `plan-and-execute`
  e `reflection`. A rota `reflection` MUST ser o `react` com a camada de reflexão (002), sem estratégia nova.
- **FR-003a**: Com a rota `reflection`, a opção `reflect: true` MUST NOT aplicar a reflexão uma segunda vez.
- **FR-004**: A etapa de resposta MUST produzir a resposta final e o resultado do pedido com os mesmos campos de hoje, mais o
  que esta feature acrescenta. A troca só é gravada depois de uma execução concluída dentro do prazo, como hoje.

**Roteador**

- **FR-005**: Sem estratégia no pedido, o roteador MUST escolher uma rota entre as estratégias disponíveis e dar o motivo em
  uma frase, numa resposta estruturada com exatamente esses dois campos.
- **FR-006**: As instruções do roteador MUST trazer uma tabela com cada rota possível e quando usá-la. A tabela MUST ser
  montada a partir das estratégias disponíveis, para que uma estratégia nova entre nela sem mudar o roteador.
- **FR-007**: O roteador MUST ver o mesmo contexto que a estratégia vai receber, já cortado pelos tetos.
- **FR-008**: Uma falha, um tempo acima do prazo do roteador ou uma rota fora da lista MUST levar à estratégia padrão
  (`react`), sem derrubar o pedido. O motivo vai para o stderr pelo tipo do erro, sem textos.
- **FR-009**: A chamada do roteador MUST contar em `metrics.llmCalls` e em `metrics.promptTokens`, e o texto que ela envia
  MUST cair numa fonte de `metrics.contextBreakdown`.

**Override**

- **FR-010**: O campo de estratégia do `/chat` MUST continuar opcional. Ausente, o roteador decide. Presente, MUST valer a
  estratégia pedida, sem chamada ao roteador, e o evento de rota MUST registrar que foi escolha do cliente.
- **FR-011**: Uma estratégia pedida que não existe MUST continuar sendo recusada como hoje, antes de qualquer execução.
- **FR-012**: A opção de reflexão MUST continuar valendo sobre o caminho escolhido, venha ele do roteador ou do cliente.

**Trace**

- **FR-013**: Todo pedido concluído MUST ter, no trace, exatamente um evento `route`, com a rota, o motivo e a origem da
  escolha: roteador, cliente ou padrão por falha. Ele vem depois do evento de resumo, quando há, e antes de qualquer evento da
  estratégia.
- **FR-014**: Todo evento do trace do `/chat` MUST trazer o campo `node`, com a etapa que o produziu: contexto, roteador, a
  estratégia (pelo nome) ou resposta.
- **FR-015**: Na falha do roteador, o evento `route` MUST trazer o tipo da falha, e nunca o texto do erro nem trechos da
  conversa.
- **FR-016**: O campo da resposta que informa a estratégia usada MUST trazer a rota efetiva.

**Convivência**

- **FR-017**: Arena, bench, servidor MCP, aprendizado (009) e as próprias estratégias MUST NOT mudar de comportamento. As
  estratégias continuam sem saber do roteador, do contexto e do trace por etapas.
- **FR-018**: Com a estratégia definida no pedido, o número de chamadas ao modelo e o texto enviado às estratégias MUST ser
  os mesmos de antes desta feature.

### Key Entities

- **Rota**: a estratégia escolhida para um pedido (`react`, `plan-and-execute` ou `reflection`), o motivo em uma frase e a origem da escolha (roteador, cliente ou padrão por
  falha), com o tipo da falha quando houver.
- **Etapa (node)**: a parte do fluxo que produziu um evento do trace: contexto, roteador, uma das estratégias ou resposta.
- **Tabela de rotas**: para cada estratégia disponível, quando usá-la. Faz parte das instruções do roteador.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% dos pedidos concluídos do `/chat` têm exatamente um evento de rota, e todo evento do trace tem a etapa
  preenchida.
- **SC-002**: Com estratégia no pedido, nenhuma chamada a mais ao modelo: a contagem é igual à de antes desta feature em
  100% dos casos de teste.
- **SC-003**: Sem estratégia, o roteamento custa no máximo 1 chamada a mais ao modelo por pedido.
- **SC-004**: Em 100% das falhas simuladas do roteador (erro, prazo, rota inválida), o pedido termina com resposta 200 pela
  estratégia padrão.
- **SC-005**: Num conjunto de referência de pelo menos 10 mensagens com a rota esperada anotada, o roteador escolhe a rota
  esperada em pelo menos 8, medido com o modelo real e com a cota informada antes.
- **SC-006**: Os testes existentes do `/chat`, da arena, do bench e do servidor MCP continuam passando, com ajustes apenas
  para o campo de etapa e o evento de rota.

## Assumptions

- **Diretrizes para o plano**, vindas do pedido: o grafo em `production-graph.ts`; o roteador com saída estruturada
  (`withStructuredOutput`) de dois campos, `route` e `reason`; a tabela de rotas no prompt do roteador.
- **O roteador vê o contexto montado**: "contexto" vem antes de "roteador" no pedido, e uma continuação ("resolva ele") só
  pode ser roteada com o histórico.
- **Override sem roteador**: com estratégia no pedido, o roteador não é chamado. Isso economiza cota e mantém os resultados de
  hoje para quem já escolhe.
- **Estratégia padrão na falha**: `react`, a padrão de hoje.
- **Quando usar cada rota** (ponto de partida da tabela, a ajustar no plano): `react` para consultas e ações simples;
  `plan-and-execute` para pedidos com várias etapas ou vários itens; `reflection` quando a resposta precisa ser conferida
  antes de chegar ao plantonista, como em pedidos que abrem ou resolvem incidentes. A rota `reflection` custa pelo menos 1
  chamada a mais que o `react`.
- **Arena**: continua com as suas quatro opções; `reflect:react` já é o mesmo que a rota `reflection`.
- **Prazo do roteador**: curto e próprio, dentro do prazo total do pedido; o valor fica para o plano.
- **Custo**: sem estratégia no pedido, cada mensagem passa a custar 1 chamada a mais ao modelo. Com a cota gratuita de 50 por
  dia, isso reduz o número de mensagens possíveis por dia. A medição de SC-005 gasta pelo menos 10 chamadas e só roda com
  confirmação.
- **Fora do escopo**: roteamento na arena e no bench, aprender com rotas passadas, escolher mais de uma estratégia por
  pedido, roteamento por regras sem modelo e mudança nas próprias estratégias.
