# Feature Specification: Resiliência do modelo: nova tentativa e modelo de reserva

**Feature Branch**: `014-model-fallback`

**Created**: 2026-12-15

**Status**: Draft

**Input**: User description: "Resilência de modelo: .env: OPENROUTER_MODEL_FALLBACK; fábrica model.ts: withRetry no primário; withFallbacks([reserva]); Trace: evento \"fallback\"; metrics.modelUsed. Caso nada funcione, 503"

## Clarifications

### Session 2026-12-15

- Q: Quando os dois modelos falham depois de alguma ferramenta já ter sido executada (por exemplo, um incidente aberto), o
  pedido dá 503 ou 200 com a resposta parcial? → A: 503 sempre, com a lista das ferramentas executadas no corpo do erro.
- Q: Depois que o principal falha numa chamada, as chamadas seguintes do mesmo pedido tentam o principal de novo? → A: Não: vão
  direto para a reserva até o fim do pedido. O pedido seguinte volta a começar pelo principal.
- Q: O esboço enviado na implementação usa `withRetry({ stopAfterAttempt: 2 })` nos dois modelos e `withFallbacks`. O que vale?
  → A: O mecanismo do plano (a troca no `fetch`), porque o esboço, testado, não funciona com as estratégias (research R1). Do
  esboço, vale a nova tentativa também na reserva: até 2 tentativas em cada modelo.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - O pedido continua quando o modelo principal cai (Priority: P1)

O modelo principal do copiloto fica indisponível no meio do plantão: o provedor responde com erro, recusa por limite de taxa
ou não responde. Com um modelo de reserva configurado, o copiloto tenta de novo o principal uma vez e, se ele continuar
falhando, passa a chamada para a reserva, que atende também o resto do pedido. O plantonista recebe a resposta normalmente, e
o trace registra a troca.

**Why this priority**: É o valor central. Hoje, quando o provedor do modelo cai, o pedido termina com uma resposta parcial
("a execução falhou") e o plantonista fica sem o copiloto justamente quando costuma haver mais pressão. No teste da 013 com o
provedor fora do ar, as repetições automáticas consumiram todo o prazo do roteador sem nunca tentar outro modelo.

**Independent Test**: Com um provedor falso em que o modelo principal sempre falha e a reserva responde, mandar uma pergunta.
A resposta é 200, vem da reserva, o trace traz um evento de troca e as métricas dizem qual modelo respondeu.

**Acceptance Scenarios**:

1. **Given** o principal falhando em toda chamada e a reserva respondendo, **When** o plantonista manda uma pergunta, **Then**
   a resposta é 200, com o texto produzido pela reserva, e o trace traz um único evento de troca, na primeira chamada que
   falhou; as chamadas seguintes vão direto para a reserva, sem novas tentativas no principal.
2. **Given** a mesma situação, **When** o pedido termina, **Then** as métricas informam que a resposta veio do modelo de
   reserva.
3. **Given** o principal falhando a partir do roteador, **When** o pedido termina, **Then** a rota é a escolhida pela reserva,
   e não a rota padrão de falha do roteador, e a estratégia também roda na reserva.
4. **Given** um pedido que trocou para a reserva, **When** o pedido seguinte chega, **Then** ele começa de novo pelo principal.

---

### User Story 2 - Uma falha passageira se resolve sem trocar de modelo (Priority: P1)

O principal falha uma vez (um erro momentâneo do provedor) e responde na tentativa seguinte. O copiloto repete a chamada uma
vez, sem acionar a reserva, e o pedido segue como se nada tivesse acontecido.

**Why this priority**: Falhas passageiras são as mais comuns. Ir direto para a reserva trocaria de modelo sem necessidade,
com respostas de qualidade diferente e um segundo provedor para acompanhar.

**Independent Test**: Provedor falso em que o principal falha só na primeira tentativa. A resposta vem do principal, o trace
não traz evento de troca e as métricas informam o principal.

**Acceptance Scenarios**:

1. **Given** o principal falhando uma vez e respondendo na nova tentativa, **When** o pedido termina, **Then** a resposta vem
   do principal, sem evento de troca e sem nenhuma chamada à reserva.
2. **Given** o principal saudável, **When** qualquer pedido é feito, **Then** o número de chamadas, os textos enviados e o
   trace são os mesmos de antes desta feature, e só as métricas ganham o modelo usado.

---

### User Story 3 - Quando nada responde, o plantonista sabe na hora (Priority: P1)

O principal e a reserva falham. Em vez de uma resposta parcial com cara de resposta, o pedido termina com um erro claro de
serviço indisponível, que diz que nenhum modelo respondeu. Nada é gravado na conversa.

**Why this priority**: Um plantonista sob pressão precisa distinguir "o copiloto respondeu" de "o copiloto está fora". Um erro
explícito permite tentar de novo ou seguir sem o copiloto, sem confiar numa resposta incompleta.

**Independent Test**: Provedor falso em que os dois modelos falham. A resposta é 503 com o código de indisponibilidade, a
conversa não ganha mensagens e nenhum aprendizado é disparado.

**Acceptance Scenarios**:

1. **Given** os dois modelos falhando, **When** o plantonista manda uma pergunta, **Then** a resposta é 503, com um código de
   erro próprio, uma mensagem que diz que nenhum modelo respondeu e os modelos tentados, sem textos da conversa.
2. **Given** a mesma situação numa conversa em andamento, **When** o pedido termina, **Then** a conversa continua exatamente
   como estava, e o próximo pedido pode continuá-la normalmente.
3. **Given** os dois modelos falhando depois de uma ferramenta ter sido executada (por exemplo, um incidente aberto), **When**
   o pedido termina, **Then** a resposta também é 503, e o corpo do erro lista as ferramentas executadas, na ordem, para o
   plantonista saber o que já foi feito. A conversa não guarda a troca; o que a ferramenta fez (o incidente aberto) continua
   valendo.

---

### User Story 4 - Saber qual modelo respondeu e por que trocou (Priority: P2)

Quem analisa um pedido depois (o plantonista, quem mantém o copiloto) vê em cada resposta qual modelo a produziu e, quando
houve troca, em que etapa ela aconteceu e o tipo da falha do principal.

**Why this priority**: Respostas da reserva podem ter qualidade diferente. Sem essa informação, uma resposta estranha não teria
explicação, e uma queda frequente do principal passaria despercebida.

**Independent Test**: Um pedido em que o principal responde ao roteador e falha a partir da chamada da estratégia. O evento de
troca traz a etapa da estratégia, os dois modelos, o tipo da falha e o número de tentativas no principal; as métricas trazem o
modelo da resposta.

**Acceptance Scenarios**:

1. **Given** uma troca de modelo, **When** o pedido termina, **Then** o evento de troca traz a etapa do fluxo em que aconteceu,
   o modelo de origem, o de destino, o tipo da falha e as tentativas feitas no principal, sem nenhum texto do modelo ou da
   conversa.
2. **Given** qualquer resposta 200, **When** o cliente lê as métricas, **Then** encontra o identificador do modelo que produziu
   a resposta final.
3. **Given** uma troca de modelo, **When** o servidor registra o ocorrido, **Then** o stderr traz uma linha com a etapa e o tipo
   da falha, sem textos.

---

### User Story 5 - Configurar a reserva (Priority: P2)

Quem opera o copiloto escolhe o modelo de reserva numa variável de ambiente, ao lado do modelo principal. Sem ela, o copiloto
funciona como hoje, só com a nova tentativa no principal.

**Why this priority**: A reserva precisa ser escolhida por quem conhece o custo e a disponibilidade dos modelos; um valor
errado precisa aparecer na subida, e não no meio de um incidente.

**Independent Test**: Subir o servidor com a reserva válida, vazia, inválida e igual ao principal. Os dois primeiros sobem; os
dois últimos recusam a subida com uma mensagem que nomeia a variável.

**Acceptance Scenarios**:

1. **Given** a reserva vazia ou ausente, **When** o servidor sobe, **Then** ele funciona sem reserva: o principal tem uma nova
   tentativa e, se falhar de novo, o pedido dá 503.
2. **Given** um valor fora do formato de identificador de modelo, **When** o servidor sobe, **Then** a subida é recusada com uma
   mensagem que nomeia a variável e o formato esperado.
3. **Given** a reserva igual ao principal, **When** o servidor sobe, **Then** a subida é recusada: uma reserva igual não
   protege de nada.

---

### Edge Cases

- **Saída inválida não é queda**: o modelo responde, mas fora do formato pedido (por exemplo, uma rota que não existe). Isso
  não dispara nova tentativa nem troca de modelo: segue o tratamento que cada etapa já tem (rota padrão do roteador, resumo
  adiado, resposta parcial da estratégia).
- **Prazo esgotado numa tentativa**: o principal não responde dentro do prazo de uma chamada. A chamada vai direto para a
  reserva, sem repetir o principal, para que um principal travado não consuma o prazo do pedido duas vezes.
- **Erro que não passa com nova tentativa** (chave recusada, modelo inexistente no provedor, pedido recusado): o principal não
  é repetido, e a chamada vai para a reserva.
- **Roteador**: as tentativas e a troca acontecem dentro do prazo do roteador (10 s). Se o prazo acabar antes de alguma
  resposta, vale a rota padrão de falha do roteador (013), e a estratégia tenta de novo com a própria resiliência.
- **Resumo do histórico**: se os dois modelos falharem no resumo, ele é adiado como hoje (011), e o pedido segue. O 503 só
  acontece quando a etapa que produz a resposta fica sem modelo.
- **Aprendizado depois da resposta**: se os dois modelos falharem, nada é guardado, e só o stderr registra (009). A resposta
  já saiu e não muda.
- **Cliente que desconecta ou prazo total do pedido**: nenhuma nova tentativa começa depois disso. O resultado é o de hoje:
  504 no prazo total, nada escrito quando o cliente saiu.
- **Principal que volta no meio do pedido**: depois da troca, o pedido não volta ao principal, mesmo que ele se recupere; só o
  pedido seguinte começa por ele de novo. Assim, uma queda custa as tentativas no principal uma vez por pedido, e não uma vez
  por chamada.
- **Sem reserva configurada**: depois que o principal esgota as tentativas numa chamada, o pedido não tenta mais nenhuma
  chamada ao modelo. Uma falha no resumo só adia o resumo (011); na etapa que produz a resposta, é 503.
- **Cota**: cada nova tentativa e cada chamada à reserva é um pedido ao provedor e pode contar na cota diária.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: O sistema MUST aceitar um modelo de reserva opcional, configurado ao lado do modelo principal, no mesmo formato
  de identificador. Vazio ou ausente quer dizer sem reserva.
- **FR-002**: O sistema MUST recusar a subida, com uma mensagem que nomeia a variável, quando a reserva estiver fora do formato
  ou for igual ao modelo principal.
- **FR-003**: Para cada chamada ao modelo, o sistema MUST fazer no máximo 2 tentativas no principal quando a falha for
  passageira (indisponibilidade do provedor, limite de taxa ou erro de rede), com uma espera curta entre elas, de no máximo
  1 s.
- **FR-004**: Esgotadas as tentativas no principal, ou diante de uma falha que não é passageira, o sistema MUST tentar a
  reserva, quando houver, com a mesma regra do principal: no máximo 2 tentativas por chamada, a segunda só depois de uma falha
  passageira.
- **FR-004a**: Depois da primeira troca num pedido, todas as chamadas seguintes do mesmo pedido (resumo, roteador, estratégia,
  crítica) MUST ir direto para a reserva, sem tentar o principal. Cada pedido novo começa pelo principal. O aprendizado, que
  roda depois da resposta, é independente e também começa pelo principal.
- **FR-005**: O prazo esgotado numa tentativa do principal MUST levar direto à reserva, sem nova tentativa no principal.
- **FR-006**: O sistema MUST NOT fazer outras repetições além das de FR-003 e FR-004: nenhuma repetição automática escondida
  pode somar tentativas.
- **FR-007**: Uma resposta do modelo fora do formato pedido MUST NOT disparar nova tentativa nem troca de modelo.
- **FR-008**: A troca para a reserva MUST gerar um evento de troca no trace do `/chat`, uma vez por pedido, na etapa em que
  aconteceu, com o modelo de origem, o de destino, o tipo da falha e as tentativas feitas no principal, sem textos do modelo ou
  da conversa.
- **FR-009**: Toda resposta 200 do `/chat` MUST trazer nas métricas o identificador do modelo que produziu a resposta final.
- **FR-010**: Quando a etapa que produz a resposta ficar sem modelo (principal e reserva falharam, ou o principal falhou sem
  reserva configurada), o `/chat` MUST responder 503 com um código de erro próprio, uma mensagem dizendo que nenhum modelo
  respondeu, os modelos tentados e a lista, na ordem, dos nomes das ferramentas executadas no pedido (vazia se nenhuma rodou),
  sem argumentos, resultados nem textos da conversa. Vale também quando alguma ferramenta já foi executada.
- **FR-011**: Um pedido que termina em 503 MUST NOT gravar a troca na conversa nem disparar o aprendizado.
- **FR-012**: As falhas de modelo no resumo do histórico e no aprendizado MUST seguir o tratamento que essas etapas já têm, sem
  virar 503.
- **FR-013**: Depois de o cliente desconectar ou de o prazo total do pedido acabar, nenhuma nova tentativa MUST começar.
- **FR-014**: Cada troca de modelo MUST gerar uma linha no stderr com a etapa e o tipo da falha, sem textos; o 503 também.
- **FR-015**: Com o principal saudável, o número de chamadas, os textos enviados e o trace MUST ser os mesmos de antes desta
  feature; só as métricas ganham o modelo usado.
- **FR-016**: A contagem de chamadas das métricas MUST continuar contando uma chamada por etapa que obteve resposta; as
  tentativas extras aparecem no evento de troca.
- **FR-017**: A arena e os comandos de medição MUST usar só o modelo principal, sem reserva, para que os resultados digam
  respeito ao modelo configurado.

### Key Entities

- **Configuração de modelos**: o modelo principal (já existente) e o de reserva, opcional; os dois no formato
  `provedor/modelo`.
- **Evento de troca**: registro no trace de que uma chamada passou do principal para a reserva: etapa, modelo de origem, modelo
  de destino, tipo da falha e tentativas no principal.
- **Modelo usado**: identificador do modelo que produziu a resposta final, nas métricas de toda resposta 200.
- **Erro de indisponibilidade**: resposta 503 do `/chat` com código próprio, mensagem, os modelos tentados e os nomes das
  ferramentas executadas no pedido.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Com o principal fora do ar e a reserva disponível, 100% dos pedidos de teste respondem 200, com o evento de troca
  e o modelo de reserva nas métricas.
- **SC-002**: Com uma falha passageira única no principal, 100% dos pedidos de teste respondem pelo principal, sem chamada à
  reserva.
- **SC-003**: Com os dois modelos falhando rápido (erro imediato do provedor), o 503 sai em até 5 s, e nenhuma mensagem é
  gravada. Com uma ferramenta executada antes da falha, o corpo do 503 a lista em 100% dos casos de teste.
- **SC-007**: Com o principal fora do ar, cada pedido faz no máximo 2 tentativas no principal, qualquer que seja o número de
  chamadas ao modelo do pedido.
- **SC-004**: Com o principal saudável, os pedidos de referência têm o mesmo número de chamadas, os mesmos textos enviados e o
  mesmo trace de antes da feature.
- **SC-005**: Com o principal fora do ar, o roteador chega a uma rota escolhida pela reserva dentro do seu prazo de 10 s em
  100% dos pedidos de teste com falha imediata do principal.
- **SC-006**: Nenhum evento de troca, linha de stderr ou corpo de 503 contém texto do modelo ou da conversa.

## Assumptions

- O modelo de reserva usa o mesmo provedor (OpenRouter) e a mesma chave do principal. Uma chave recusada derruba os dois; esse
  caso termina em 503.
- "Falha passageira" é indisponibilidade do provedor (erros 5xx), limite de taxa (429) e erro de rede. Chave recusada, modelo
  inexistente e pedido recusado não são repetidos no principal, mas a reserva é tentada, porque um modelo principal retirado
  do provedor é justamente o caso em que ela ajuda.
- O prazo de cada chamada ao modelo continua o de hoje (60 s). Com FR-005, o pior caso de uma chamada é o prazo do principal
  mais o da reserva, dentro do prazo total do `/chat` (180 s).
- A reserva segue a mesma regra de tentativas do principal (clarificação de 2026-12-15). Uma chamada faz, no pior caso, 4
  pedidos ao provedor.
- O servidor MCP não usa modelo e não muda. A arena e os benches medem o modelo principal (FR-017); a nova tentativa no
  principal também vale para eles.
- O resumo e o aprendizado usam o mesmo modelo resiliente do servidor. Uma troca no resumo aparece no trace (etapa do
  contexto); uma troca no aprendizado, só no stderr, porque ele roda depois da resposta.
- O 503 substitui a resposta parcial de hoje para a falha do modelo (`stoppedBy: "error"` por falha do provedor), mesmo com
  ferramentas executadas (clarificação de 2026-12-15). Outras respostas parciais (limite de iterações) não mudam.
- A lista de ferramentas do 503 traz só os nomes: os argumentos e os resultados podem repetir textos da conversa. O efeito de
  cada ferramenta (o incidente aberto, o alerta resolvido) pode ser consultado pelas próprias ferramentas de leitura.
- Sem novos testes com custo além dos já previstos no fluxo: a verificação com o modelo real fica para tarefas que pedem a
  confirmação do usuário.
