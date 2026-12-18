# Feature Specification: Modo equipe (supervisor e papéis sobre um quadro compartilhado)

**Feature Branch**: `020-team-mode`

**Created**: 2026-12-18

**Status**: Draft

**Input**: User description: "Modo equipe em src/team/: supervisor com withStructuredOutput({ next, brief }) sobre um blackboard no estado. Papéis: analista (só leitura, não propõe), planejador (sem tools), executor (incidentes, sem bypass). Evento \"handoff\" no trace, renderizado no \"ver raciocínio\". Rota \"team\", teto 8 e implemente com o protocolo agent to agent do google"

## Clarifications

### Session 2026-12-18

- Q: O que "implementar com o protocolo agent to agent (A2A) do Google" significa nesta feature? → A: fica para uma feature
  própria, depois desta. A 020 entrega a equipe no mesmo processo, sobre o quadro no estado do grafo, sem A2A.
- Q: O que "sem bypass" proíbe ao executor? → A: contornar o plano. O executor só executa ações escritas no quadro pelo
  planejador; uma ação fora do plano é recusada, sem chegar ao store, e volta ao supervisor.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Uma equipe investiga, planeja e age (Priority: P1)

O plantonista manda um pedido que exige entender a situação antes de agir ("o checkout está instável, veja o que está
acontecendo e abra o que for preciso"). Em vez de um agente só, que investiga e age ao mesmo tempo, o copiloto trabalha como
uma equipe: um supervisor decide, a cada passo, quem trabalha a seguir e com que instrução; o analista levanta os fatos
(alertas, incidentes, runbooks, status dos provedores) sem mudar nada; o planejador transforma os fatos num plano de ações,
sem consultar nem executar nada; o executor realiza as ações do plano sobre incidentes. Todos leem e escrevem num quadro
compartilhado, e o plantonista recebe uma resposta única no fim.

**Why this priority**: É o valor da feature. Separar quem olha, quem decide e quem age reduz ações precipitadas: nenhum
incidente é aberto ou resolvido sem que alguém tenha levantado os fatos e alguém tenha planejado, e cada papel só tem as
ferramentas da sua função.

**Independent Test**: Um pedido com a rota `team` e um modelo falso que faz o supervisor chamar analista, planejador e
executor, nessa ordem, e encerrar. O incidente esperado existe no store, a resposta é 200, e o trace mostra cada passagem.

**Acceptance Scenarios**:

1. **Given** um pedido roteado para `team`, **When** ele termina, **Then** a resposta foi produzida a partir do quadro, e o
   store reflete só as ações que o executor fez.
2. **Given** o analista em ação, **When** ele trabalha, **Then** só usa ferramentas de consulta e escreve no quadro fatos, sem
   propor ações.
3. **Given** o planejador em ação, **When** ele trabalha, **Then** não usa nenhuma ferramenta e escreve no quadro um plano a
   partir dos fatos.
4. **Given** o executor em ação, **When** ele trabalha, **Then** só usa as ferramentas de incidentes, só para as ações do
   plano, e escreve no quadro o resultado de cada uma.

---

### User Story 2 - Ver quem trabalhou e por quê no "ver raciocínio" (Priority: P1)

Quem abre o "ver raciocínio" de uma resposta da equipe vê cada passagem: para quem o supervisor passou a vez e a instrução que
deu, seguida do que esse papel fez (consultas, plano, ações). Assim dá para saber se uma ação ruim veio de um fato errado, de
um plano ruim ou de uma execução que fugiu do plano.

**Why this priority**: Sem isso, o trace vira uma sequência de eventos sem dono, e o modo equipe fica impossível de auditar
justamente quando ele mexe em incidentes.

**Independent Test**: A resposta do User Story 1 aberta na war room. Cada passagem aparece como um item próprio, com o papel
de destino e a instrução, legível sem abrir os dados brutos; os testes de acessibilidade da tela continuam passando.

**Acceptance Scenarios**:

1. **Given** uma resposta da rota `team`, **When** o trace é lido, **Then** há um evento `handoff` por decisão do supervisor,
   com o papel escolhido e a instrução, antes dos eventos desse papel.
2. **Given** a war room aberta numa resposta da equipe, **When** o plantonista abre "ver raciocínio", **Then** cada `handoff`
   aparece com rótulo próprio, e não como evento desconhecido.
3. **Given** um servidor anterior a esta feature, **When** a war room mostra uma resposta, **Then** nada muda na tela.

---

### User Story 3 - O roteador manda para a equipe quando faz sentido (Priority: P2)

Sem estratégia no pedido, o roteador (013) passa a ter a rota `team` na tabela e a escolhe para pedidos que pedem investigar
e depois agir. Quem quiser forçar a equipe manda `strategy: "team"`, como as outras rotas.

**Why this priority**: Sem a rota, a equipe só existiria para quem a pede explicitamente; com ela, entra no fluxo normal do
plantão. Depende do User Story 1.

**Independent Test**: Mensagens de referência para a rota `team` no conjunto do roteador, e um pedido com
`strategy: "team"` que não chama o roteador.

**Acceptance Scenarios**:

1. **Given** um pedido com `strategy: "team"`, **When** ele termina, **Then** o evento `route` traz `team` com origem
   `client`, e o campo `strategy` da resposta é `team`.
2. **Given** um pedido sem estratégia que pede investigação seguida de ação, **When** o roteador decide, **Then** ele pode
   escolher `team`, e a tabela do roteador traz a rota com quando usá-la.

---

### User Story 4 - A equipe nunca roda sem fim (Priority: P2)

A equipe tem um teto de 8 passagens por pedido. Se o supervisor não encerrar até lá, o pedido termina com a resposta parcial
do que está no quadro, como as outras estratégias fazem no limite de iterações.

**Why this priority**: Um supervisor que fica passando a vez em círculo gasta cota e tempo sem fim. O teto torna o custo
previsível.

**Independent Test**: Um modelo falso cujo supervisor nunca encerra. O pedido termina depois de 8 passagens, com resposta 200
parcial, `stoppedBy` de limite, e o trace com exatamente 8 eventos `handoff`.

**Acceptance Scenarios**:

1. **Given** um supervisor que nunca encerra, **When** a 8ª passagem termina, **Then** nenhuma outra começa, e a resposta é a
   parcial, montada do quadro.
2. **Given** um supervisor que devolve um papel que não existe ou uma decisão fora do formato, **When** isso acontece,
   **Then** a equipe encerra com a resposta parcial e o tipo da falha no trace, sem derrubar o pedido.

---

### Edge Cases

- O supervisor encerra na primeira decisão, sem chamar ninguém: a resposta sai do quadro vazio e diz que nada foi feito.
- O supervisor chama o executor antes de haver plano no quadro: o executor não age e registra no quadro que não há plano; o
  supervisor decide de novo.
- O executor tenta uma ação que não está no plano (outro serviço, outro incidente, outra ação): ela é recusada sem chegar
  ao store, a recusa vai para o quadro e para o trace, e o supervisor decide de novo.
- Uma ferramenta falha (serviço inexistente, incidente já resolvido): o erro vai para o quadro como resultado, e o supervisor
  decide o próximo passo; continua sendo o 200 parcial de hoje quando o pedido termina assim.
- O modelo principal cai no meio da equipe: a troca para a reserva (014) vale para o resto da equipe, e sem nenhum modelo o
  pedido dá o 503 de hoje, com os nomes das ferramentas já executadas.
- O prazo do pedido vence ou o cliente sai no meio de uma passagem: nenhuma passagem nova começa e nenhuma ação nova é
  executada, como nas outras rotas.
- `reflect: true` com a rota `team`: a resposta final da equipe passa pela reflexão, como nas outras rotas.
- Arena, benches e servidor MCP: não conhecem a equipe e não mudam.

## Requirements *(mandatory)*

### Functional Requirements

**Equipe**

- **FR-001**: O modo equipe MUST ser uma rota do `/chat` chamada `team`, ao lado de `react`, `plan-and-execute` e
  `reflection`, escolhível pelo roteador e pelo cliente.
- **FR-002**: A equipe MUST ter um supervisor e três papéis: analista, planejador e executor. A cada passo, o supervisor MUST
  decidir, numa resposta estruturada com exatamente dois campos, o próximo (um dos três papéis ou o encerramento) e a
  instrução (`brief`) para ele.
- **FR-003**: Supervisor e papéis MUST trabalhar sobre um quadro compartilhado, que guarda o pedido, os fatos levantados, o
  plano, os resultados das ações e as passagens já feitas. Cada papel MUST receber o quadro e a instrução do supervisor, e
  MUST escrever só na sua parte do quadro.
- **FR-004**: O quadro MUST existir só durante o pedido: nada dele é gravado além do que o trace e a conversa já guardam.

**Papéis**

- **FR-005**: O analista MUST ter só ferramentas de consulta (alertas, serviços, incidentes, runbooks e status dos
  provedores) e MUST escrever no quadro só fatos, sem propor ações.
- **FR-006**: O planejador MUST NOT ter ferramentas. Ele MUST escrever no quadro um plano de ações a partir dos fatos.
- **FR-007**: O executor MUST ter só as ferramentas de incidentes (abrir e resolver) e MUST executar apenas ações escritas
  no plano do quadro. Uma ação fora do plano MUST ser recusada antes de chegar ao store, registrada no quadro e no trace como
  recusa, e devolvida ao supervisor. Sem plano no quadro, o executor MUST NOT agir.
- **FR-007a**: A conferência com o plano MUST ser feita pela equipe, fora do modelo: a instrução ao executor não basta.
- **FR-008**: Todos os papéis MUST seguir as regras de operação do agente (nomes exatos, ids nunca inventados, ordem por
  urgência, Markdown simples na resposta final).

**Limites e falhas**

- **FR-009**: A equipe MUST fazer no máximo 8 passagens por pedido. Na 8ª, MUST encerrar com a resposta parcial montada do
  quadro e a indicação de limite, como as outras estratégias.
- **FR-010**: Uma decisão do supervisor fora do formato, com um papel inexistente ou uma falha na chamada MUST encerrar a
  equipe com a resposta parcial, sem derrubar o pedido; o tipo da falha vai para o trace e o log, sem textos.
- **FR-011**: A equipe MUST respeitar o sinal do pedido (prazo e cliente que sai), a troca de modelo (014) e a contagem de
  chamadas e de tokens (010) como as outras rotas: toda chamada do supervisor e dos papéis conta em `metrics`, e todo texto
  que eles enviam ao modelo cai numa fonte de `metrics.contextBreakdown`.

**Trace e tela**

- **FR-012**: Cada decisão do supervisor MUST gerar um evento `handoff` no trace, com o papel de destino (ou o encerramento),
  a instrução e o número da passagem, antes dos eventos produzidos por esse papel. O `node` desses eventos e dos eventos dos
  papéis MUST ser `team`.
- **FR-013**: O `handoff` MUST entrar no contrato do trace da war room e MUST aparecer no "ver raciocínio" com rótulo e
  conteúdo próprios, em texto, como os demais eventos conhecidos.
- **FR-014**: O registro do pedido (015) e as estatísticas (016) MUST tratar a rota `team` como qualquer outra: o trace
  inteiro é guardado, e `/stats` a mostra na divisão por rota.

**Roteador**

- **FR-015**: A tabela do roteador MUST trazer a rota `team` com quando usá-la, e o conjunto de referência do roteador MUST
  ganhar mensagens que esperam `team`.

**Convivência**

- **FR-016**: As rotas existentes, a arena, os benches, o servidor MCP e o aprendizado (009) MUST NOT mudar de comportamento.

### Key Entities

- **Supervisor**: decide, a cada passo, o próximo papel (ou o encerramento) e a instrução para ele, olhando o quadro.
- **Papel**: analista, planejador ou executor; cada um com um conjunto fixo de ferramentas e a parte do quadro em que escreve.
- **Quadro (blackboard)**: o estado compartilhado da equipe durante um pedido: pedido, fatos, plano, resultados das ações e
  passagens.
- **Passagem (handoff)**: uma decisão do supervisor: número, papel de destino (ou encerramento) e instrução.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Em 100% dos casos de teste, o analista e o planejador não mudam nada no store, e toda ação do executor ausente
  do plano é recusada sem mudar o store, inclusive quando o modelo falso a pede explicitamente.
- **SC-002**: Nenhuma execução da equipe passa de 8 passagens, inclusive com um supervisor que nunca encerra.
- **SC-003**: 100% das respostas da rota `team` têm um evento `handoff` por passagem, e todos aparecem com rótulo próprio no
  "ver raciocínio", sem nenhum como evento desconhecido.
- **SC-004**: Em 100% das falhas simuladas do supervisor (erro, formato inválido, papel inexistente), o pedido termina com
  resposta 200 parcial.
- **SC-005**: No conjunto de referência do roteador, ampliado com as mensagens de `team`, a taxa de acerto continua em pelo
  menos 80%, medida com o modelo real e com a cota informada antes.
- **SC-006**: Os testes existentes do servidor e da tela continuam passando, e `npm run typecheck` fica verde.

## Assumptions

- "Teto 8" é o número máximo de passagens (decisões do supervisor que chamam um papel) por pedido, contado separadamente do
  limite de iterações de cada papel.
- Cada papel trabalha internamente como um agente com ferramentas (ou, no caso do planejador, sem elas), com um limite
  próprio de 4 iterações por passagem, para o pior caso caber na cota (plan, research R4); o teto de 8 vale para a equipe
  inteira.
- A resposta final ao plantonista é escrita a partir do quadro quando o supervisor encerra, com as regras de formatação do
  agente (019).
- O modo equipe executa as ações sem pedir aprovação, como as outras rotas, até a feature de aprovação; quando ela chegar,
  as ações do executor passam pelo mesmo cartão.
- A arena e os benches de estratégia não ganham a equipe nesta feature.
- O código da equipe fica em `src/team/`, na camada do agente, como pedido.
- Fora do escopo: o protocolo Agent2Agent (A2A). Fica para uma feature própria, provavelmente expondo o ops-pilot a agentes
  de fora, com as decisões de segurança dela (a API não tem autenticação e o executor abre incidentes).
