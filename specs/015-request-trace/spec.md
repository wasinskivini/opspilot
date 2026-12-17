# Feature Specification: Registro de pedidos com trace e logs estruturados

**Feature Branch**: `015-request-trace`

**Created**: 2026-12-15

**Status**: Draft

**Input**: User description: "Trace persistido + logs JSON: /chat: requestId no corpo e no header X-Request-Id; SQLite: requests (métricas) e trace_events (node, payloads); src/obs/logger.ts: 1 linha JSON por evento, só metadados; GET /requests/:id registro + trace ordenado."

## Clarifications

### Session 2026-12-15

O usuário respondeu "sim" à proposta de seguir com as opções recomendadas:

- Q: As linhas de diagnóstico que já existem viram JSON? → A: Sim, no servidor. Os comandos de linha continuam em texto.
- Q: O esboço enviado na implementação grava no nó da resposta, com `userId`, `seq` e o evento inteiro em `payload`. O que vale? →
  A: Do esboço, entram o `userId` no registro, o nome `seq` (a partir de 0) e o evento inteiro no `payload`. A gravação continua no
  servidor, porque o nó da resposta não roda quando o pedido falha (User Story 2), e numa transação só (FR-008).
- Q: O registro guarda a mensagem da pessoa? → A: Sim, em todo pedido registrado. Ela nunca aparece no log.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Reabrir um pedido depois que ele terminou (Priority: P1)

O plantonista recebeu uma resposta estranha do copiloto, ou quer explicar na revisão do incidente por que um alerta foi
tratado de certa forma. Cada resposta traz um identificador do pedido. Com ele, qualquer pessoa da equipe consulta, horas ou
dias depois, o que o copiloto fez: as etapas na ordem, as ferramentas chamadas com argumentos e resultados, e as métricas.

**Why this priority**: É o valor central. Hoje o trace só existe na resposta: quem não a guardou perde a explicação, e não há
como investigar um pedido depois.

**Independent Test**: Mandar uma pergunta, guardar só o identificador, reiniciar o servidor e consultar o pedido. O trace e as
métricas são os mesmos da resposta.

**Acceptance Scenarios**:

1. **Given** uma pergunta respondida com sucesso, **When** a resposta chega, **Then** ela traz o identificador do pedido no
   corpo e no cabeçalho `X-Request-Id`, com o mesmo valor.
2. **Given** o identificador de um pedido respondido, **When** alguém o consulta, **Then** recebe o registro do pedido e o trace
   completo, com os mesmos eventos, a mesma ordem e os mesmos conteúdos da resposta original.
3. **Given** um pedido registrado, **When** o servidor é reiniciado, **Then** a consulta continua devolvendo o mesmo registro.
4. **Given** um identificador que não existe, **When** alguém o consulta, **Then** recebe um erro claro de pedido não
   encontrado.

---

### User Story 2 - Investigar um pedido que falhou (Priority: P1)

Um pedido terminou em erro: nenhum modelo respondeu, o prazo acabou ou houve um erro interno. A resposta de erro também traz o
identificador. A consulta mostra como o pedido terminou, quanto durou e o que já tinha sido feito até a falha.

**Why this priority**: São os pedidos que mais precisam de explicação, e hoje não deixam nada além de uma linha solta no log.
Uma ferramenta pode ter aberto um incidente antes da falha.

**Independent Test**: Provocar a falha de todos os modelos depois de uma ferramenta executada. O erro traz o identificador, e a
consulta mostra o desfecho e os eventos até a falha, inclusive a ferramenta.

**Acceptance Scenarios**:

1. **Given** um pedido que termina em 503, 504 ou 500, **When** a resposta de erro chega, **Then** ela traz o identificador no
   corpo e no cabeçalho.
2. **Given** um pedido que ficou sem modelo depois de executar uma ferramenta, **When** alguém o consulta, **Then** vê o código
   do erro, a duração e os eventos até a falha, com a chamada e o resultado da ferramenta.
3. **Given** um pedido que falhou, **When** ele é registrado, **Then** a conversa continua sem a troca, como hoje.
4. **Given** um cliente que desconecta antes da resposta, **When** o pedido é interrompido, **Then** o registro diz que o
   cliente saiu, com o que havia sido feito até ali.

---

### User Story 3 - Acompanhar o servidor pelos logs (Priority: P2)

Quem opera o copiloto acompanha os logs e quer filtrá-los por pedido, etapa ou tipo de evento com ferramentas comuns. Cada
acontecimento vira uma linha JSON com o identificador do pedido, sem nenhum texto de conversa, de modelo ou de ferramenta.

**Why this priority**: Os logs levam ao identificador, e o identificador leva ao registro completo. Depende da US1 para ter
para onde apontar, mas já é útil sozinha.

**Independent Test**: Fazer alguns pedidos com um texto marcado na mensagem, na resposta do modelo e no resultado da ferramenta.
Toda linha é um JSON válido, dá para reconstruir a sequência de um pedido filtrando pelo identificador, e o texto marcado não
aparece.

**Acceptance Scenarios**:

1. **Given** um pedido respondido, **When** se filtram os logs pelo identificador, **Then** aparecem o início, uma linha por
   evento do trace, na ordem, e o fim, com o desfecho e a duração.
2. **Given** qualquer pedido, **When** se leem os logs, **Then** eles trazem só metadados: identificadores, etapa, tipo do
   evento, nome da ferramenta, tipo do erro, contagens, tamanhos e tempos.
3. **Given** um aprendizado que roda depois da resposta, **When** ele termina ou falha, **Then** a linha dele traz o
   identificador do pedido que o originou.

---

### User Story 4 - O registro nunca atrapalha o plantonista (Priority: P2)

Se o registro não puder ser gravado, o plantonista recebe a resposta do mesmo jeito, e quem opera vê o problema no log.

**Why this priority**: O registro serve à investigação. Perder um registro é ruim; perder a resposta no meio de um incidente é
pior.

**Independent Test**: Fazer a gravação falhar e mandar uma pergunta. A resposta é a mesma de sempre, e o log traz uma linha com
o tipo da falha.

**Acceptance Scenarios**:

1. **Given** uma falha ao gravar o registro, **When** o pedido termina, **Then** o status e o corpo são os que sairiam sem a
   falha, e o log a registra com o identificador, sem textos.
2. **Given** uma falha na gravação no meio do trace, **When** alguém consulta o pedido, **Then** recebe "não encontrado", e
   nunca um registro com parte dos eventos.

---

### Edge Cases

- **Pedido recusado antes de executar** (corpo inválido ou grande demais, estratégia desconhecida, conversa inexistente): a
  resposta traz o identificador e o log traz o desfecho, mas não há registro para consultar, porque nada foi executado.
- **Corpo que nem é JSON**: a resposta 400 também traz o identificador.
- **Cliente que envia o próprio `X-Request-Id`**: o valor é ignorado. O servidor sempre cria o identificador, para que um
  cliente não sobrescreva nem confunda o registro de outro pedido.
- **Pedidos simultâneos**: os eventos e as linhas de log de um nunca aparecem no outro.
- **Prazo esgotado no meio da estratégia**: o registro traz os eventos até a interrupção. Uma ferramenta interrompida aparece
  como chamada sem resultado: ela pode ter tido efeito.
- **Resposta parcial** (limite de iterações ou erro de ferramenta, com 200): registrada como qualquer resposta, com o motivo da
  parada.
- **Conteúdos grandes**: o resultado de uma ferramenta é guardado inteiro, como saiu na resposta. No log vai só o tamanho.
- **Aprendizado depois da resposta**: não altera o registro, que já está fechado. Só o log o menciona.
- **Servidor encerrado no meio de um pedido**: esse pedido pode ficar sem registro. O log traz o início sem o fim.
- **Servidor MCP, arena e medições**: não passam pelo `/chat`; não geram registro nem mudam a saída.

## Requirements *(mandatory)*

### Functional Requirements

**Identificação**

- **FR-001**: Toda resposta do `/chat`, de sucesso ou de erro, MUST trazer o identificador do pedido no corpo (`requestId`) e no
  cabeçalho `X-Request-Id`, com o mesmo valor.
- **FR-002**: O identificador MUST ser criado pelo servidor, único por pedido e impossível de deduzir a partir de outro. Um
  valor enviado pelo cliente MUST ser ignorado.

**Registro**

- **FR-003**: O sistema MUST guardar um registro de todo pedido cuja execução começou, qualquer que seja o desfecho: resposta
  completa, resposta parcial, nenhum modelo, prazo esgotado, erro interno ou cliente que saiu.
- **FR-004**: O registro MUST trazer o identificador, a hora de início, a duração total, o desfecho (status e, se houver, código
  do erro), o motivo da parada, a conversa, a pessoa, quando informada, a rota e as métricas que a resposta traz hoje. O que não existia quando o pedido terminou fica ausente,
  e não zerado.
- **FR-005**: O registro MUST trazer a mensagem da pessoa, também nos pedidos que falham: a conversa não a guarda nesses casos, e
  sem ela o registro não diz o que foi perguntado.
- **FR-006**: O sistema MUST guardar todos os eventos do trace do pedido com a posição, a etapa (`node`), o tipo e o conteúdo
  completo, iguais aos da resposta.
- **FR-007**: Num pedido que termina em erro, o sistema MUST guardar os eventos produzidos até ali pelas etapas concluídas e,
  quando a estratégia tiver entregado o seu trace, também os dela.
- **FR-008**: O registro e os seus eventos MUST ser guardados juntos: ou tudo, ou nada.
- **FR-009**: O registro MUST estar disponível para consulta quando a resposta chega ao cliente, e MUST sobreviver a reinícios
  do servidor.
- **FR-010**: Uma falha ao guardar o registro MUST NOT mudar o status nem o corpo da resposta. Ela MUST aparecer no log só pelo
  tipo, com o identificador.
- **FR-011**: Guardar o registro de um pedido que falhou MUST NOT alterar a conversa: as garantias de hoje (nada gravado na
  conversa em 503, 504 e 500) continuam valendo.
- **FR-012**: Pedidos recusados antes de executar MUST NOT gerar registro.

**Consulta**

- **FR-013**: `GET /requests/:id` MUST devolver o registro e o trace, com os eventos na ordem em que aconteceram.
- **FR-014**: A consulta de um identificador inexistente ou malformado MUST devolver 404 com um código de erro próprio, no
  formato de erro de hoje, sem distinguir os dois casos.
- **FR-015**: A consulta MUST ser só de leitura: não executa nada, não chama o modelo e não altera o registro.

**Logs**

- **FR-016**: O servidor MUST escrever uma linha JSON por acontecimento: o início do pedido, cada evento do trace, na ordem, e o
  fim, com o desfecho e a duração. Toda linha MUST trazer hora, nível, nome do acontecimento e, dentro de um pedido, o
  identificador.
- **FR-017**: As linhas MUST trazer só metadados. Texto da conversa, do modelo, do provedor, argumentos e resultados de
  ferramentas, fatos guardados, identificador da pessoa e mensagens de erro MUST NOT aparecer. Para um conteúdo, a linha pode
  trazer o tamanho.
- **FR-018**: As linhas de diagnóstico que o servidor já escreve em texto (roteador, resumo, memória, aprendizado, troca de
  modelo, erro interno) MUST passar para o mesmo formato JSON, com o identificador do pedido.
- **FR-019**: Um erro interno MUST ser registrado no log com o tipo do erro e o ponto do código, sem a mensagem do erro, que
  pode repetir conteúdo.
- **FR-020**: Uma falha ao escrever o log MUST NOT derrubar o pedido.

**O que não muda**

- **FR-021**: Fora o identificador, as respostas do `/chat` MUST ser as de hoje: mesmos campos, mesmo trace, mesmas métricas,
  mesmas chamadas ao modelo e mesmos textos enviados.
- **FR-022**: O servidor MCP, a arena, o seed e os comandos de medição MUST NOT mudar de saída.

### Key Entities

- **Pedido**: uma execução do `/chat`: identificador, início, duração, desfecho, conversa, rota e métricas. Pertence a no máximo
  uma conversa; um pedido que falhou no começo de uma conversa nova não tem nenhuma.
- **Evento do trace**: um passo do pedido: posição, etapa, tipo e conteúdo. Pertence a um pedido e não existe sem ele.
- **Linha de log**: um acontecimento do servidor, só com metadados; aponta para o pedido pelo identificador.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Em 100% dos pedidos de teste respondidos, a consulta pelo identificador devolve o mesmo trace e as mesmas métricas
  da resposta, inclusive depois de reiniciar o servidor.
- **SC-002**: Em 100% dos pedidos de teste que falham depois de começar (nenhum modelo, prazo, erro interno, cliente que saiu),
  a consulta mostra o desfecho e os eventos até a falha.
- **SC-003**: Com só o identificador, uma pessoa descobre quais ferramentas um pedido executou, com que argumentos e resultados,
  em uma única consulta.
- **SC-004**: 100% das linhas de log de pedidos são JSON válido, e nenhuma contém um texto marcado posto na mensagem, na
  resposta do modelo, nos argumentos e resultados de ferramentas ou no erro do provedor.
- **SC-005**: Filtrando os logs por um identificador, a sequência de eventos é a mesma do registro em 100% dos casos de teste,
  também com pedidos simultâneos.
- **SC-006**: Registrar um pedido acrescenta no máximo 50 ms ao tempo da resposta, num pedido com 50 eventos.
- **SC-007**: Com a gravação do registro falhando, 100% das respostas de teste são iguais às de sem falha.

## Assumptions

- **Acesso**: a consulta não tem autenticação, como o `/chat`. O servidor escuta só na própria máquina por padrão, e o
  identificador não pode ser deduzido. Quem abrir o servidor para a rede expõe os conteúdos a quem tiver um identificador.
- **Conteúdos do trace**: são guardados como saíram na resposta, sem mascarar. A conversa já é guardada assim na mesma base.
- **Retenção**: os registros não expiram, como as conversas. Limpeza automática fica fora do escopo.
- **Pessoa**: o `userId` informado no pedido entra no registro, e nunca no log. Ele é declarado pelo cliente, sem autenticação.
- **Seed**: apagar e recriar o cenário preserva os registros, como já faz com conversas e memórias.
- **Pedidos anteriores**: só há registro de pedidos feitos depois desta feature.
- **Logs**: saem no stderr, como os de hoje. A linha de subida do servidor e os erros de configuração e de uso, que são para quem
  está no terminal, continuam em texto.
- **Fora do escopo**: listar ou buscar pedidos, painel, exportar para outra ferramenta, nível de log configurável, gravar em
  arquivo e registro do andamento de um pedido que ainda não terminou.
