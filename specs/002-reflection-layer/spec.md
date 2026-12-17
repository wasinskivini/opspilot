# Feature Specification: Camada de Reflexão (Reflection)

**Feature Branch**: `002-reflection-layer`

**Created**: 2026-11-27

**Status**: Draft

**Input**: User description: "Camada Reflection: withReflection( strategy, opts) decora qualquer ReasoningStrategy: executa a base; um critico ( mesmo modelo, saida estruturada { approved, feedback )) avalida a respota contra as observaçoes do trace; se reprovar, regenera com o feedback no contexto; para em approved ou maxReflections (default 2). Evento \"critique\" no trace; metricas somam as chamadas extras.Arena: reflect:react e reflec:plan-and-execute"

## Clarifications

### Session 2026-11-27

- Q: Quando o crítico reprova, o que significa "regenerar com o feedback no contexto"? → A: Só a
  resposta. Uma chamada ao modelo com a pergunta, as observações já coletadas pela base e o
  feedback. As ferramentas não rodam de novo, então nenhuma ação (como abrir um incidente) se
  repete, e cada regeneração custa 1 chamada.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Resposta conferida antes de chegar ao plantonista (Priority: P1)

O engenheiro de plantão faz uma pergunta e recebe uma resposta que um crítico conferiu contra os
dados que as ferramentas realmente devolveram. Se a resposta afirma algo que esses dados não
sustentam (um alerta que não existe, uma contagem errada, uma ação que não aconteceu), o crítico
a reprova e explica o que está errado. Uma nova resposta é então gerada levando essa explicação
em conta, e passa de novo pelo crítico.

**Why this priority**: É o valor central da camada. Durante um incidente, uma resposta inventada
ou incompleta leva a uma ação errada; conferir a resposta contra os dados antes de entregá-la
reduz esse risco.

**Independent Test**: rodar a ReAct com reflexão na pergunta de referência e conferir no trace a
resposta, o evento de crítica com o veredito e, se houver reprovação, a nova resposta. As
métricas incluem as chamadas do crítico.

**Acceptance Scenarios**:

1. **Given** uma resposta da base coerente com as observações, **When** a reflexão roda,
   **Then** o crítico aprova na primeira avaliação, a resposta final é a da base, o trace mostra
   uma crítica de aprovação e as métricas somam exatamente 1 chamada ao modelo além das da base.
2. **Given** uma resposta da base que cita um alerta ausente das observações, **When** o crítico
   avalia, **Then** ele reprova com um feedback que aponta o problema, uma nova resposta é gerada
   com esse feedback no contexto e essa nova resposta é avaliada de novo.
3. **Given** um crítico que reprova todas as respostas, **When** o número de regenerações chega
   ao máximo (padrão: 2), **Then** a execução para com a última resposta gerada, marcada como não
   aprovada, sem novas chamadas ao modelo.
4. **Given** qualquer execução com reflexão, **When** ela termina, **Then** as métricas somam as
   chamadas da base, do crítico e das regenerações, e a latência cobre a execução inteira.

---

### User Story 2 - Reflexão sobre qualquer estratégia (Priority: P2)

A mesma camada envolve qualquer estratégia de raciocínio (ReAct, plan-and-execute ou outra que
vier a existir) sem que a estratégia precise mudar. A estratégia envolvida continua se comportando
como antes; a reflexão só acrescenta a avaliação e, se preciso, a regeneração.

**Why this priority**: Permite medir o efeito da reflexão em cada forma de raciocínio e reaproveitar
a camada em estratégias futuras sem custo de integração.

**Independent Test**: rodar a plan-and-execute com reflexão e conferir que o trace mantém os
eventos da plan-and-execute (inclusive as críticas do revisor de passos) e acrescenta as críticas
da reflexão, distinguíveis das primeiras.

**Acceptance Scenarios**:

1. **Given** a plan-and-execute com reflexão, **When** ela roda, **Then** o trace da base é
   preservado e as críticas da reflexão são distinguíveis das críticas do revisor de passos.
2. **Given** uma base que termina por limite de iterações ou por erro, **When** a reflexão roda,
   **Then** o resultado da base é devolvido sem avaliação nem regeneração, e sem chamadas extras.
3. **Given** uma nova estratégia registrada, **When** ela é envolvida pela camada, **Then** a
   reflexão funciona sem nenhuma mudança no código da estratégia.

---

### User Story 3 - Comparar com e sem reflexão na arena (Priority: P3)

O engenheiro roda na arena a mesma pergunta com e sem reflexão e compara custo (chamadas e
latência) e resultado (aprovada ou não, quantas regenerações).

**Why this priority**: Mostra se o ganho de confiabilidade compensa o custo extra. Depende das
histórias anteriores.

**Independent Test**: `npm run arena -- --strategies react,reflect:react "Quais alertas estão
disparando agora?"` mostra as duas seções e um resumo comparativo com aprovação e regenerações.

**Acceptance Scenarios**:

1. **Given** `--strategies reflect:react,reflect:plan-and-execute`, **When** a arena roda,
   **Then** as duas partem do mesmo estado inicial dos dados e o resumo mostra, para cada uma,
   chamadas, latência, motivo de parada, se a resposta foi aprovada e quantas regenerações
   ocorreram.
2. **Given** uma estratégia desconhecida como `reflect:foo`, **When** a arena é chamada,
   **Then** ela falha antes de qualquer chamada ao modelo, listando as estratégias válidas.
3. **Given** a arena sem `--strategies`, **When** ela roda, **Then** todas as estratégias
   registradas rodam, agora quatro.

---

### Edge Cases

- Pergunta que não exige ferramentas (ex.: "olá"): o crítico avalia a resposta só contra a
  pergunta. Sem afirmações sobre dados, não há o que contradizer, e a resposta deve ser aprovada.
- Base que termina por limite de iterações ou por erro: não há avaliação nem regeneração (a
  resposta parcial já é montada de forma determinística). O resultado volta como veio da base.
- Falha do provedor do modelo durante a crítica ou a regeneração: a execução encerra como erro,
  preservando trace, métricas (a chamada que falhou conta) e a última resposta gerada. Na arena,
  as demais estratégias continuam.
- Veredito do crítico em formato inválido (sem a indicação de aprovação): é tratado como falha da
  chamada, nunca como aprovação.
- Reprovação sem feedback: a regeneração usa um feedback padrão ("revise a resposta contra as
  observações").
- Máximo de regenerações igual a 0: a resposta da base é avaliada uma vez e o veredito fica
  registrado, sem regeneração.
- Máximo de regenerações inválido (negativo ou não inteiro): erro de configuração antes de
  executar.
- Regeneração que produz a mesma resposta reprovada: não há tratamento especial; o ciclo é
  limitado pelo máximo de regenerações.
- Feedback que pede dados que a base não coletou (ex.: "liste também os incidentes"): como a
  regeneração não chama ferramentas, a nova resposta só pode usar as observações existentes e
  deve dizer o que não foi possível verificar.

## Requirements *(mandatory)*

### Functional Requirements

**Camada**

- **FR-001**: MUST existir uma camada de reflexão que envolve qualquer estratégia de raciocínio e
  devolve uma estratégia com o mesmo contrato (nome, operação única, resposta + trace + métricas),
  sem alterar a estratégia envolvida.
- **FR-002**: O nome da estratégia refletida MUST ser `reflect:<nome da base>` (ex.:
  `reflect:react`).
- **FR-003**: A estratégia refletida MUST primeiro executar a estratégia base com a pergunta
  original.

**Crítico**

- **FR-004**: Quando a base termina com resposta, um crítico MUST avaliar essa resposta contra a
  pergunta e as observações registradas no trace (resultados e erros das ferramentas), devolvendo
  um veredito estruturado: aprovada (sim ou não) e feedback.
- **FR-005**: O crítico MUST usar o mesmo modelo de linguagem das estratégias, criado pelo ponto
  único de criação e em modo determinístico.
- **FR-006**: O crítico MUST reprovar quando a resposta (a) afirma fatos (ids, contagens, status,
  serviços, severidades) que as observações não sustentam ou contradizem, (b) diz ter feito ações
  que não aparecem nas observações, ou (c) não responde ao que foi pedido. O feedback MUST dizer
  o que corrigir.
- **FR-007**: Veredito em formato inválido MUST ser tratado como falha da chamada, nunca como
  aprovação. Reprovação sem feedback MUST usar um feedback padrão.

**Regeneração e parada**

- **FR-008**: Se o crítico reprovar, uma nova resposta MUST ser gerada numa única chamada ao
  modelo, a partir da pergunta, das observações já coletadas pela base, da resposta reprovada e
  do feedback. A regeneração MUST NOT executar ferramentas nem reexecutar a estratégia base, para
  que nenhuma ação se repita. Cada nova resposta MUST ser avaliada de novo pelo crítico, contra as
  mesmas observações.
- **FR-009**: O ciclo MUST parar quando o crítico aprovar ou quando o número de regenerações
  atingir o máximo configurado (padrão: 2; inteiro ≥ 0; com 0, a resposta só é avaliada). A
  resposta final é a última gerada.
- **FR-010**: Se a base terminar por limite de iterações ou por erro, a camada MUST devolver o
  resultado da base sem avaliar nem regenerar.
- **FR-011**: Falha do modelo durante a crítica ou a regeneração MUST encerrar a execução como
  erro, sem quebrar, preservando trace, métricas e a última resposta gerada.

**Trace, métricas e resultado**

- **FR-012**: O trace MUST conter, em ordem: a execução da base, um evento de crítica logo após
  cada resposta avaliada (com o veredito e o feedback) e cada resposta regenerada. As críticas
  da reflexão MUST ser distinguíveis das críticas do revisor de passos do plan-and-execute.
- **FR-013**: As métricas MUST somar todas as chamadas ao modelo (base, crítico e regenerações,
  inclusive as que falharem), e a latência MUST cobrir a execução inteira.
- **FR-014**: O resultado MUST indicar se a resposta final foi aprovada e quantas regenerações
  ocorreram.

**Arena**

- **FR-015**: A arena MUST oferecer `reflect:react` e `reflect:plan-and-execute` em
  `--strategies`, com as mesmas regras das demais estratégias: mesmo estado inicial dos dados,
  isolamento de falhas e validação das opções antes de qualquer chamada ao modelo. Sem
  `--strategies`, todas as quatro rodam.
- **FR-016**: O resumo da arena MUST mostrar, por estratégia, se a resposta foi aprovada e
  quantas regenerações ocorreram (vazio para estratégias sem reflexão).
- **FR-017**: `--max-iterations` MUST valer para a execução da estratégia base; a avaliação e a
  regeneração não contam como iterações da base.

**Testes**

- **FR-018**: MUST existir testes automatizados determinísticos, sem rede e sem modelo real,
  cobrindo: aprovação na primeira avaliação, reprovação seguida de aprovação, esgotamento do
  máximo de regenerações, base com limite ou erro (sem reflexão), falha do crítico, veredito
  inválido, soma das métricas e ordem do trace.

### Key Entities *(include if feature involves data)*

- **Veredito**: resultado de uma avaliação do crítico: aprovada (sim ou não) e feedback.
- **Reflexão**: um ciclo de avaliação seguido, se a resposta for reprovada, de regeneração.
- **Resultado refletido**: o resultado de execução da feature 001 (resposta, trace, métricas,
  motivo de parada) acrescido de: resposta final aprovada (sim ou não) e número de regenerações.
- **Estratégia refletida**: estratégia de raciocínio com nome `reflect:<base>` que envolve uma
  estratégia base.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Zero execuções refletidas passam do máximo de regenerações configurado. No pior
  caso, uma execução refletida faz as chamadas da base mais `2 × máximo + 1` (com o padrão 2: a
  base mais 5).
- **SC-002**: Em 100% das execuções verificadas, o número de chamadas ao modelo informado é igual
  à soma das chamadas da base, das avaliações e das regenerações.
- **SC-007**: Nenhuma ação das ferramentas (ex.: abrir ou resolver incidente) é repetida por causa
  da reflexão: os dados gravados por uma execução refletida são os mesmos gravados pela base.
- **SC-003**: Quando a resposta da base é aprovada na primeira avaliação, o custo extra é de
  exatamente 1 chamada ao modelo.
- **SC-004**: Na pergunta de referência "quais alertas estão disparando?" sobre o seed, a resposta
  final de cada estratégia refletida cita exatamente os 3 alertas disparando em pelo menos 9 de 10
  execuções, e é aprovada pelo crítico em pelo menos 9 de 10.
- **SC-005**: Com um único comando, o engenheiro compara uma estratégia com e sem reflexão e vê,
  para cada uma, chamadas, latência, motivo de parada, aprovação e regenerações.
- **SC-006**: Os testes automatizados continuam rodando sem rede em menos de 5 segundos.

## Assumptions

- Depende da feature 001 (`001-reasoning-core`): contrato das estratégias, ponto único de criação
  do modelo, ferramentas, bases de dados e arena.
- O máximo de regenerações padrão é 2. A arena usa o padrão; uma opção de linha de comando para
  mudá-lo fica fora do escopo.
- O crítico vê a pergunta, a resposta avaliada e as observações das ferramentas (resultados e
  erros). Os pensamentos intermediários da estratégia não entram na avaliação.
- Sem `--strategies`, a arena roda as quatro estratégias, o que aumenta o custo de uma execução
  padrão. Para comparar só algumas, o engenheiro usa `--strategies`.
- Na arena, cada estratégia refletida parte do mesmo estado inicial dos dados que as demais.
- Respostas, críticas e feedback em português, como no restante do OpsPilot.
- Fora do escopo: mudar as estratégias base; usar um modelo diferente para o crítico; memória de
  reflexões entre execuções.
