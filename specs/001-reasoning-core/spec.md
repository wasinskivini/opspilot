# Feature Specification: Núcleo de Raciocínio do OpsPilot

**Feature Branch**: `001-reasoning-core`

**Created**: 2026-11-25

**Status**: Draft

**Input**: User description: "Nucleo de raciocinio OpsPilot: interface comum ReasoningStrategy: name + run(input) -> (answer, trace, metrics). trace = eventos tipados (thought | action | observation | plan | critique | answer; action carrega (tool, args)). metrics (llmCalls, latencyMs). Fábrica única em src/agents/model.ts lendo OPENROUTER_API_KEY e OPENROUTER_MODEL (baseUrl do OpenRouter), temperature 0. Ferramentas mock em src/agents/tools.ts sobre um store in-memory pré-populado (seed primário: 5 serviços, 6 alertas variados - 3 firing, 3 resolved; crie um script para rodar o seed e execute-o ao final): list_alerts(status), open_incident(title, service, severity), resolve_incident(id). Schemas zod, banco MySQL utilizando Sequelize. Estratégia ReAct em src/agents/react.ts usando o agente ReAct pré-construído do LangGraph com essas tools, capturando o trace completo. Estratégia plan-and-execute em src/agents/plan-and-execute.ts como grafo: planner (saída estruturada: lista de passos), executor (um passo por vez com as tools), replanner (revisa o restante após cada passo; encerra quando não resta nada). Máximo 8 passos. Toda estratégia respeita limite de iterações e conta chamadas de LLM. Arena mínima em src/arena.ts: roda 1+ estratégias sobre o mesmo input e imprime traces e métricas (flags --strategies e --max-iterations). Testes: store e formatação de trace (determinísticos, sem rede)."

## Clarifications

### Session 2026-11-25

- Q: As ferramentas operam sobre o store in-memory ou sobre o MySQL/Sequelize? → A: Ambos. Um
  contrato de armazenamento com duas implementações: em memória (padrão da arena e dos testes) e
  MySQL (persistente, populado pelo comando de seed).

### Session 2026-12-01

- Q: O agente pode consultar os nomes dos serviços? → A: Sim. A ferramenta `list_services`
  devolve os nomes exatos, e o erro `SERVICE_NOT_FOUND` lista os serviços existentes. As duas
  estratégias recebem regras comuns: nome exato, não trocar serviço inexistente por outro,
  executar tudo o que for possível antes de responder e a convenção sev1–sev4. Motivo: no bench
  c2, o agente chutava nomes e esgotava as iterações antes de resolver o `INC-001`.

### Session 2026-11-26

- Q: Qual base usar enquanto o MySQL não está configurado? → A: Por enquanto, um arquivo JSON. O
  seed fica em `data/seed.json`, e `npm run seed` grava a base `data/db.json`. As ferramentas
  leem o que já existe e gravam itens novos (incidentes) nesse arquivo. É a base padrão da arena.
  A memória continua existindo para testes e comparações descartáveis; o MySQL fica adiado.
- Q: Como o revisor do plan-and-execute decide? → A: Após cada passo ele escolhe **seguir**
  (mantém os passos restantes), **ajustar** (troca os passos restantes) ou **encerrar** (responde).
  O estado do grafo segue a referência do usuário: `input`, `plan`, `done` (pares passo/resultado)
  e `answer`.

## User Scenarios & Testing *(mandatory)*

Atores: **engenheiro do OpsPilot**, que avalia e compara estratégias de raciocínio, e **operador de
plantão**, cuja pergunta em linguagem natural é a entrada das estratégias.

### User Story 1 - Responder a uma pergunta de plantão com ReAct e ver o raciocínio completo (Priority: P1)

O engenheiro faz uma pergunta de plantão (ex.: "Quais alertas estão disparando agora?") e roda a
estratégia ReAct. Recebe a resposta final, o trace completo (cada pensamento, cada ferramenta
chamada com seus argumentos, cada resultado) e as métricas da execução (chamadas ao modelo e
latência).

**Why this priority**: é a menor fatia que prova o núcleo inteiro: o contrato comum, as
ferramentas sobre os dados do seed, uma estratégia funcionando e a visibilidade do raciocínio.

**Independent Test**: com a base populada pelo seed, rodar apenas a ReAct com a pergunta de
referência e conferir resposta, trace e métricas.

**Acceptance Scenarios**:

1. **Given** a base com o seed primário (3 alertas disparando, 3 resolvidos), **When** o
   engenheiro pergunta "quais alertas estão disparando?", **Then** a resposta cita exatamente os 3
   alertas disparando e o trace contém uma ação `list_alerts` com status "firing" seguida da
   observação com o resultado.
2. **Given** a mesma base, **When** pede para abrir um incidente para o serviço do alerta
   disparando mais grave, **Then** um incidente é criado para esse serviço com a severidade
   informada, e o trace mostra a ação `open_incident` com título, serviço e severidade.
3. **Given** qualquer execução concluída, **When** o resultado é retornado, **Then** as métricas
   informam o número de chamadas ao modelo (≥ 1) e a latência total em milissegundos.

---

### User Story 2 - Resolver pedidos de vários passos com plan-and-execute (Priority: P2)

O engenheiro roda a estratégia plan-and-execute. Ela primeiro produz um plano (lista de passos),
executa um passo por vez usando as ferramentas e, depois de cada passo, revisa o que falta. A
execução termina quando não resta passo algum.

**Why this priority**: é a segunda estratégia, que dá sentido à comparação. Depende do contrato e
das ferramentas da US1.

**Independent Test**: rodar apenas plan-and-execute com um pedido de vários passos e conferir a
sequência plano → ação/observação → revisão → resposta.

**Acceptance Scenarios**:

1. **Given** a base com o seed, **When** o pedido é "liste os alertas disparando e abra um
   incidente para cada serviço afetado", **Then** o trace começa com um evento de plano listando
   os passos, mostra ação e observação para cada passo executado, registra um evento de crítica
   (revisão) após cada passo e termina com a resposta.
2. **Given** um plano que proponha mais de 8 passos, **When** a execução avança, **Then** no
   máximo 8 passos são executados no total, e a resposta indica que o limite foi atingido.
3. **Given** que a revisão conclui que não resta nada a fazer, **When** o passo atual termina,
   **Then** a execução encerra com a resposta, sem passos adicionais.

---

### User Story 3 - Comparar estratégias lado a lado na arena (Priority: P3)

O engenheiro roda a arena escolhendo uma ou mais estratégias e um limite de iterações. Todas
recebem a mesma pergunta, partindo do mesmo estado inicial dos dados. Para cada uma, a arena
imprime o trace legível e as métricas, e no fim um resumo comparativo.

**Why this priority**: é a ferramenta de avaliação. Agrega valor depois que as duas estratégias
existem.

**Independent Test**: rodar a arena com as duas estratégias e um limite baixo e conferir a saída
de cada uma e o resumo.

**Acceptance Scenarios**:

1. **Given** as duas estratégias selecionadas, **When** a arena roda com uma pergunta, **Then**
   cada estratégia parte do mesmo estado inicial dos dados (ações de uma não afetam a outra), e a
   saída mostra trace e métricas de cada uma, além de um resumo comparando chamadas ao modelo e
   latência.
2. **Given** um limite de 3 iterações, **When** a arena roda, **Then** nenhuma estratégia passa de
   3 iterações, e as que atingirem o limite aparecem marcadas como "interrompida por limite".
3. **Given** o nome de uma estratégia inexistente, **When** a arena é chamada, **Then** ela falha
   antes de qualquer chamada ao modelo, com mensagem listando as estratégias válidas.
4. **Given** nenhuma estratégia informada, **When** a arena roda, **Then** todas as estratégias
   disponíveis são executadas.

---

### User Story 4 - Popular a base persistente com o seed primário (Priority: P2)

O engenheiro roda um comando de seed que deixa a base persistente no estado inicial conhecido: 5
serviços e 6 alertas (3 disparando, 3 resolvidos), sem incidentes. A base em memória já nasce
nesse mesmo estado, sem precisar do comando.

**Why this priority**: as ferramentas, a arena e os testes dependem de dados conhecidos e
reproduzíveis.

**Independent Test**: rodar o seed duas vezes seguidas e conferir as contagens.

**Acceptance Scenarios**:

1. **Given** uma base vazia, **When** o seed roda, **Then** existem exatamente 5 serviços e 6
   alertas, 3 com status "firing" e 3 com status "resolved".
2. **Given** uma base já populada e alterada (ex.: com incidentes abertos), **When** o seed roda
   de novo, **Then** a base volta ao estado inicial, sem duplicar registros.

---

### Edge Cases

- Configuração do modelo ausente ou inválida (chave ou identificador do modelo): a execução falha
  antes de qualquer chamada, com mensagem que nomeia a variável sem exibir o valor.
- O modelo chama uma ferramenta com argumentos inválidos (ex.: severidade fora da lista): a
  ferramenta rejeita, o erro de validação entra no trace como observação e a estratégia pode
  corrigir. Não há quebra.
- `resolve_incident` com id inexistente ou incidente já resolvido: erro de domínio devolvido como
  observação.
- `open_incident` para um serviço que não existe: erro de domínio devolvido como observação.
- Limite de iterações atingido: a estratégia encerra com resposta parcial marcada como
  "interrompida por limite". Trace e métricas são preservados.
- Falha ou timeout do provedor do modelo: a estratégia encerra com o erro registrado no trace. A
  chamada que falhou conta nas métricas. Na arena, as demais estratégias continuam.
- Pergunta que não exige ferramentas (ex.: "olá"): a estratégia responde direto. O trace não tem
  ações (na plan-and-execute, o plano pode ter zero passos).
- Base persistente inacessível (banco fora do ar ou credenciais erradas) no seed ou na arena com
  a base persistente: falha antes de qualquer chamada ao modelo, com mensagem clara e sem exibir
  credenciais.

## Requirements *(mandatory)*

### Functional Requirements

**Contrato comum**

- **FR-001**: Toda estratégia de raciocínio MUST expor um nome e uma operação única que recebe a
  pergunta e devolve: resposta final, trace e métricas.
- **FR-002**: O trace MUST ser uma sequência ordenada de eventos tipados, de exatamente seis
  tipos: pensamento (thought), ação (action), observação (observation), plano (plan), crítica
  (critique) e resposta (answer). Toda ação MUST carregar o nome da ferramenta e os argumentos;
  toda observação MUST carregar o resultado ou o erro; todo plano MUST carregar a lista de passos.
- **FR-003**: As métricas MUST incluir o número de chamadas ao modelo e a latência total da
  execução em milissegundos.
- **FR-004**: Toda estratégia MUST respeitar um limite configurável de iterações. Ao atingi-lo,
  MUST encerrar com resposta parcial marcada como interrompida por limite, preservando trace e
  métricas.
- **FR-005**: Toda estratégia MUST contar todas as chamadas ao modelo feitas na execução,
  inclusive as de planejamento e revisão e as que falharem.

**Modelo de linguagem**

- **FR-006**: MUST existir um único ponto de criação do modelo de linguagem, configurado pela
  chave de acesso e pelo identificador do modelo do provedor, em modo determinístico
  (temperatura 0). Todas as estratégias MUST usar esse ponto único.
- **FR-007**: Configuração ausente ou inválida MUST falhar antes de qualquer execução, com
  mensagem que nomeia a variável sem exibir o valor.

**Ferramentas**

- **FR-008**: `list_alerts(status)` MUST devolver os alertas filtrados por status ("firing" ou
  "resolved"); sem status, devolve todos.
- **FR-009**: `open_incident(title, service, severity)` MUST criar um incidente aberto para um
  serviço existente, com severidade de um conjunto fechado, e devolver o incidente criado com seu
  identificador.
- **FR-010**: `resolve_incident(id)` MUST marcar como resolvido um incidente aberto. Id inexistente
  ou incidente já resolvido MUST gerar erro de domínio.
- **FR-011**: Entradas e saídas de todas as ferramentas MUST ser validadas contra esquemas.
  Entrada inválida vinda do modelo MUST virar erro de validação devolvido como observação, nunca
  uma quebra da execução.
- **FR-012**: Erros de domínio (serviço desconhecido, incidente inexistente, incidente já
  resolvido) MUST ser tipados e devolvidos à estratégia como observação.

**Dados e seed**

- **FR-013**: O seed primário MUST conter 5 serviços e 6 alertas variados (serviços e severidades
  diferentes), sendo 3 "firing" e 3 "resolved", e nenhum incidente.
- **FR-014**: As ferramentas MUST operar sobre um contrato de armazenamento com três
  implementações intercambiáveis: (a) arquivo JSON, populado pelo comando de seed, que é a base
  padrão da arena e guarda entre execuções o que as ferramentas gravam; (b) em memória, que já
  nasce com o seed primário e é usada nos testes; (c) MySQL, populado pelo comando de seed
  (adiado). Para as mesmas operações, todas MUST ter o mesmo comportamento observável (mesmos
  resultados e mesmos erros de domínio).
- **FR-015**: MUST existir um comando de seed que leva a base persistente (JSON por padrão, ou
  MySQL) ao estado inicial do FR-013. Rodá-lo de novo MUST restaurar esse estado sem duplicar
  registros.

**Estratégia ReAct**

- **FR-016**: A estratégia ReAct MUST alternar raciocínio e uso de ferramentas até produzir a
  resposta, registrando no trace cada pensamento, cada ação (ferramenta + argumentos) e cada
  observação.

**Estratégia plan-and-execute**

- **FR-017**: O planejador MUST produzir um plano estruturado: uma lista de passos.
- **FR-018**: O executor MUST executar um passo por vez, usando as ferramentas.
- **FR-019**: Após cada passo, o revisor MUST decidir entre **seguir** (manter os passos
  restantes), **ajustar** (alterar, remover ou adicionar passos) e **encerrar** (responder), e
  registrar um evento de crítica com a decisão. A execução MUST encerrar quando o revisor
  encerrar ou quando não restar nenhum passo.
- **FR-020**: No máximo 8 passos MUST ser executados no total, somando todos os replanejamentos,
  ou menos se o limite de iterações configurado for menor.

**Arena**

- **FR-021**: A arena MUST rodar uma ou mais estratégias sobre a mesma pergunta, com as opções
  `--strategies` (lista separada por vírgula; padrão: todas), `--max-iterations` (inteiro
  positivo; padrão: 10) e `--store` (`json`, `memory` ou `mysql`; padrão: `json`).
- **FR-022**: Cada estratégia na arena MUST partir do mesmo estado inicial dos dados: no JSON, o
  conteúdo que o arquivo tinha no início da arena (o que a última estratégia gravar permanece);
  na memória, uma base nova por estratégia; no MySQL, a base restaurada pelo seed antes de cada
  estratégia.
- **FR-023**: A arena MUST imprimir, por estratégia, o trace legível (uma linha por evento, com o
  tipo; nas ações, a ferramenta e os argumentos) e as métricas, e terminar com um resumo
  comparativo.
- **FR-024**: Opções inválidas (estratégia desconhecida, limite não positivo) MUST gerar erro
  antes de qualquer chamada ao modelo, listando os valores válidos.
- **FR-025**: A falha de uma estratégia MUST NOT impedir as demais de rodar. A falha aparece na
  seção daquela estratégia.

**Testes**

- **FR-026**: MUST existir testes automatizados determinísticos, sem rede, sem modelo e sem banco
  externo, cobrindo: o store em memória (conteúdo do seed, filtros, abrir e resolver incidente,
  erros de domínio) e a formatação do trace.

### Key Entities *(include if feature involves data)*

- **Serviço**: um componente de produção monitorado (nome único). Alertas e incidentes pertencem
  a um serviço.
- **Alerta**: sinal de problema em um serviço: identificador, serviço, título, severidade, status
  ("firing" ou "resolved") e momento de disparo.
- **Incidente**: resposta operacional aberta para um serviço: identificador, título, serviço,
  severidade, status ("open" ou "resolved"), momentos de abertura e resolução.
- **Evento de trace**: um passo do raciocínio, de um dos seis tipos do FR-002, com o conteúdo do
  tipo (ação: ferramenta e argumentos; observação: resultado ou erro; plano: lista de passos).
- **Resultado de execução**: resposta final, trace, métricas e indicação de interrupção por
  limite.
- **Métricas**: número de chamadas ao modelo e latência total em milissegundos.
- **Estratégia**: forma de raciocinar com nome único (ex.: "react", "plan-and-execute").

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Na pergunta de referência "quais alertas estão disparando?" sobre o seed, cada
  estratégia acerta exatamente os 3 alertas disparando em pelo menos 9 de 10 execuções.
- **SC-002**: 100% das ferramentas chamadas numa execução aparecem no trace com nome e
  argumentos, e 100% das execuções concluídas terminam com um evento de resposta.
- **SC-003**: Zero execuções ultrapassam o limite de iterações configurado, e zero execuções da
  plan-and-execute passam de 8 passos.
- **SC-004**: O número de chamadas ao modelo informado nas métricas confere com o número real de
  chamadas em 100% das execuções verificadas.
- **SC-005**: Os testes automatizados rodam sem acesso à rede em menos de 5 segundos e passam em
  100% das repetições.
- **SC-006**: Com um único comando, o engenheiro compara duas estratégias na mesma pergunta e vê,
  para cada uma, resposta, trace e métricas.
- **SC-007**: Rodar o seed duas vezes seguidas resulta, na base persistente, em exatamente 5
  serviços e 6 alertas (3 disparando e 3 resolvidos).
- **SC-008**: A mesma sequência de operações nas duas bases (em memória e persistente) produz os
  mesmos resultados e os mesmos erros em 100% dos casos verificados.

## Assumptions

- O público desta feature é o engenheiro do OpsPilot. A arena é uma ferramenta de linha de
  comando. API HTTP, autenticação e integrações reais de monitoramento ficam fora do escopo.
- A entrada é uma pergunta em linguagem natural (pt-BR).
- Conjuntos fechados: severidade `critical | high | medium | low`; status de alerta
  `firing | resolved`; status de incidente `open | resolved`.
- "Ferramentas mock" significa ferramentas que agem sobre dados locais do OpsPilot, não sobre
  sistemas reais de alerta.
- Iteração = um ciclo de decisão do modelo. Na ReAct, uma decisão seguida das ferramentas
  chamadas; na plan-and-execute, um passo executado. O padrão da arena é 10.
- Atingir o limite gera resposta parcial marcada, não erro.
- Identificadores de incidente são sequenciais e previsíveis, para testes reproduzíveis.
- O evento de crítica é emitido pelo revisor da plan-and-execute. A ReAct não usa esse tipo.
- Seed de referência: serviços `checkout-api`, `payments`, `auth`, `search`, `notifications`;
  alertas com severidades variadas, cada um vinculado a um serviço do seed.
- Pelo fluxo da constituição (nenhum código antes de spec aprovada), o script de seed é criado e
  executado na fase `/speckit-implement`, não nesta.

**Decisões técnicas já definidas pelo usuário (insumo para o `/speckit-plan`)**:

- Contrato `ReasoningStrategy` com `name` e `run(input) → { answer, trace, metrics }`;
  métricas `llmCalls` e `latencyMs`.
- Fábrica única do modelo em `src/agents/model.ts`, lendo `OPENROUTER_API_KEY` e
  `OPENROUTER_MODEL`, com a base URL do OpenRouter e temperatura 0.
- Ferramentas em `src/agents/tools.ts`, com esquemas zod.
- ReAct em `src/agents/react.ts`, usando o agente ReAct pré-construído do LangGraph.
- Plan-and-execute em `src/agents/plan-and-execute.ts`, como grafo LangGraph
  (planner → executor → replanner).
- Arena em `src/arena.ts` (`npm run arena`).
- Store com duas implementações: em memória e MySQL via Sequelize (driver `mysql2`), conforme a
  constituição.
- O MySQL não está instalado na máquina; o Docker está disponível. O MySQL local roda em
  container. A conexão vem de variáveis `DB_*` novas no `.env.example` (valores nunca
  versionados).
- Script de seed exposto como `npm run seed`, criado e executado no `/speckit-implement`.
