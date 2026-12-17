# Feature Specification: Endpoint HTTP de Chat (`POST /chat`)

**Feature Branch**: `003-chat-http-endpoint`

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description: "POST /chat em src/http/server.ts (ou padrao express) : body { message, strategy?, reflect? } validado com zod;  default react. 200 { answer, trace, metrics }; 400 body invalido  (issues e zod); 422  estrategia desconhecida; timeout  180s  -> 504. Registry em src/agents/index.ts (nome -> estrategia; reflect aplica withReflection). Teste de integração  com estrategia fake deterministica, sem rede"

## Clarifications

### Session 2026-12-01

- Q: Quando a execução termina por limite de iterações ou por erro do modelo (resposta parcial),
  qual status e quais campos o cliente recebe? → A: 200 sempre que a estratégia termina. O corpo
  traz `answer`, `trace` e `metrics`, mais `stoppedBy` (sempre), `error` (quando houver) e
  `reflection` (quando `reflect: true`). O cliente identifica a resposta parcial por `stoppedBy`.
- Q: Depois do 504, a execução é interrompida ou segue em segundo plano? → A: É interrompida:
  depois do limite, nenhuma nova chamada ao modelo nem nova ação nas ferramentas. O que já foi
  gravado fica. As estratégias e a reflexão passam a aceitar um sinal de interrupção.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Perguntar ao copiloto por HTTP (Priority: P1)

O engenheiro de plantão, ou uma ferramenta dele (um chat, um bot, um script), envia uma pergunta
em linguagem natural ao OpsPilot por HTTP e recebe a resposta do agente junto com o trace do
raciocínio e as métricas da execução. Sem dizer nada, a pergunta é respondida pela estratégia
ReAct. Opcionalmente, o cliente escolhe outra estratégia pelo nome e pede que a resposta passe
pela camada de reflexão.

**Why this priority**: É o motivo da feature. Hoje o agente só é acessível pela arena, na linha de
comando. Uma interface HTTP permite que qualquer cliente use o copiloto durante o plantão.

**Independent Test**: subir o servidor com uma estratégia falsa e determinística no catálogo,
enviar `{ "message": "Quais alertas estão disparando agora?" }` e conferir que a resposta tem
status 200 com resposta, trace e métricas iguais às que a estratégia produziu.

**Acceptance Scenarios**:

1. **Given** o servidor no ar, **When** o cliente envia `{ "message": "Quais alertas estão
   disparando agora?" }` sem estratégia, **Then** a resposta tem status 200, a pergunta foi
   executada pela estratégia `react` e o corpo traz a resposta, o trace e as métricas (chamadas
   ao modelo e latência).
2. **Given** o servidor no ar, **When** o cliente envia `{ "message": "...", "strategy":
   "plan-and-execute" }`, **Then** a pergunta é executada pela plan-and-execute e o trace traz os
   eventos dela (plano, passos, revisões).
3. **Given** o servidor no ar, **When** o cliente envia `{ "message": "...", "reflect": true }`,
   **Then** a estratégia escolhida (ou a padrão) roda envolvida pela camada de reflexão da
   feature 002, e o trace traz as críticas da reflexão.
4. **Given** uma execução que termina por limite de iterações ou por erro do modelo, **When** a
   resposta é enviada, **Then** o status é 200, `answer` traz a resposta parcial e `stoppedBy`
   diz o motivo da parada (`iteration-limit` ou `error`, este com a mensagem em `error`).
5. **Given** qualquer execução concluída, **When** a resposta é enviada, **Then** o corpo segue
   o contrato publicado, sem campos fora dele.

---

### User Story 2 - Erros claros e baratos para pedidos inválidos (Priority: P2)

Quando o cliente envia um pedido malformado ou pede uma estratégia que não existe, recebe na hora
um erro que diz exatamente o que corrigir, e nenhuma chamada ao modelo é feita.

**Why this priority**: Clientes automatizados (bots, scripts) precisam distinguir "corrija o
pedido" de "a estratégia não existe" para reagir certo. Rejeitar antes de chamar o modelo evita
custo e latência à toa.

**Independent Test**: enviar corpos inválidos e uma estratégia desconhecida ao servidor de teste
e conferir os status (400 e 422), os detalhes de cada erro e que a estratégia falsa não foi
executada nenhuma vez.

**Acceptance Scenarios**:

1. **Given** um corpo sem `message`, **When** o cliente envia o pedido, **Then** a resposta tem
   status 400 e lista o problema apontando o campo `message`.
2. **Given** `message` vazia ou só com espaços, `reflect` que não é booleano, `strategy` que não
   é texto ou um campo desconhecido, **When** o cliente envia o pedido, **Then** a resposta tem
   status 400 e lista cada problema com o campo e a mensagem.
3. **Given** um corpo que não é JSON válido, **When** o cliente envia o pedido, **Then** a
   resposta tem status 400 no mesmo formato de erro dos demais casos.
4. **Given** `{ "message": "...", "strategy": "foo" }`, **When** o cliente envia o pedido,
   **Then** a resposta tem status 422, repete o nome recebido e lista as estratégias válidas.
5. **Given** qualquer pedido rejeitado com 400 ou 422, **When** a rejeição acontece, **Then**
   nenhuma estratégia foi executada, nenhuma chamada ao modelo foi feita e a base de dados não
   mudou.

---

### User Story 3 - Limite de tempo por pedido (Priority: P2)

Uma pergunta que demora demais (modelo lento, muitas iterações) não deixa o cliente esperando
sem fim: depois de 180 segundos o cliente recebe um erro de tempo esgotado, e o servidor
continua atendendo os demais pedidos.

**Why this priority**: Durante um incidente, uma resposta que nunca chega é pior que um erro
claro. O limite também protege o servidor de pedidos presos.

**Independent Test**: subir o servidor de teste com um limite de tempo reduzido e uma estratégia
falsa que não termina dentro dele, e conferir o status 504, o corpo do erro e que o próximo
pedido é atendido normalmente.

**Acceptance Scenarios**:

1. **Given** uma execução que passa do limite de tempo, **When** o limite é atingido, **Then** o
   cliente recebe status 504 com um erro que informa o limite em segundos.
2. **Given** uma execução que terminou em 504, **When** o cliente envia um novo pedido, **Then**
   o servidor atende normalmente.
3. **Given** uma execução que passou do limite, **When** o 504 é enviado, **Then** a execução é
   interrompida: nenhuma nova chamada ao modelo nem nova ação nas ferramentas começa depois do
   limite, e o que já foi gravado na base continua gravado.

---

### User Story 4 - Catálogo único de estratégias (Priority: P3)

As estratégias disponíveis ficam num catálogo único, consultado pelo nome. A reflexão é uma opção
aplicável a qualquer estratégia do catálogo, não uma estratégia à parte. A arena e o `POST /chat`
usam o mesmo catálogo, então uma estratégia nova aparece nos dois sem duplicar cadastro.

**Why this priority**: Evita que a arena e o HTTP divirjam sobre quais estratégias existem.
Depende das histórias anteriores para ter efeito visível.

**Independent Test**: registrar uma estratégia falsa só no catálogo e conferir que ela pode ser
pedida pelo nome no `POST /chat`, com e sem reflexão, sem mudar a camada HTTP. Rodar os testes da
arena e conferir que continuam passando.

**Acceptance Scenarios**:

1. **Given** uma estratégia nova registrada no catálogo, **When** o cliente a pede pelo nome,
   **Then** ela é executada, sem nenhuma mudança na camada HTTP.
2. **Given** a mesma estratégia nova, **When** o cliente a pede com `reflect: true`, **Then** ela
   roda envolvida pela reflexão, sem nenhuma mudança na estratégia.
3. **Given** a arena, **When** ela roda depois desta feature, **Then** aceita os mesmos nomes de
   antes (`react`, `plan-and-execute`, `reflect:react`, `reflect:plan-and-execute`) e se comporta
   como antes.

---

### Edge Cases

- `message` só com espaços: inválida (400), como se estivesse ausente.
- `message` acima do tamanho máximo (4.000 caracteres): inválida (400).
- `strategy` vazia ou `null`: inválida (400). Um campo opcional pode ser omitido, mas não enviado
  vazio ou nulo.
- `strategy` com maiúsculas diferentes (ex.: `React`): os nomes são exatos, então é desconhecida
  (422).
- `strategy: "reflect:react"`: não é um nome do catálogo (422). A mensagem indica que a reflexão
  se pede com `reflect: true`.
- `reflect` ausente: equivale a `false`.
- Campo desconhecido no corpo (ex.: `stratgy` digitado errado): inválido (400), para que um erro de
  digitação não caia silenciosamente na estratégia padrão.
- Corpo acima do limite de tamanho do servidor: rejeitado antes da validação, no mesmo formato de
  erro, sem executar nada.
- Execução que termina por limite de iterações ou por erro do modelo (a estratégia nunca lança;
  devolve uma resposta parcial): 200, com o motivo em `stoppedBy` (FR-006).
- Tempo esgotado no meio de uma ação (ex.: abrindo um incidente): a ação em curso termina ou
  falha por conta própria. A interrupção impede só as próximas chamadas e ações; não desfaz nada.
- Tempo esgotado durante a reflexão: a interrupção vale também para o crítico e a regeneração.
- Cliente que desconecta antes da resposta: a execução é interrompida do mesmo jeito que no tempo
  esgotado, já que ninguém vai receber o resultado.
- Falha inesperada (defeito, base de dados indisponível no meio do pedido): status 500 com uma
  mensagem genérica, sem detalhes internos, pilha de chamadas ou segredos. O servidor continua no
  ar.
- Base de dados ou configuração do modelo ausentes na inicialização: o servidor não sobe e diz o
  que falta (nome da variável, nunca o valor; ou "rode npm run seed"), como a arena.
- Pedidos simultâneos: são atendidos em paralelo, sobre a mesma base. Diferente da arena, o
  servidor não restaura a base entre pedidos: incidentes abertos ou resolvidos por um pedido ficam
  gravados.
- Pergunta que pede uma ação (ex.: "abra um incidente para o checkout-api"): a ação é executada
  de verdade na base configurada, como na arena.

## Requirements *(mandatory)*

### Functional Requirements

**Endpoint e pedido**

- **FR-001**: O sistema MUST expor `POST /chat`, que recebe um corpo JSON com `message` (texto
  obrigatório, não vazio depois de remover espaços, até 4.000 caracteres), `strategy` (texto
  opcional, não vazio) e `reflect` (booleano opcional). Campos fora desses MUST ser rejeitados.
- **FR-002**: Sem `strategy`, o sistema MUST usar `react`.
- **FR-003**: Com `reflect: true`, o sistema MUST executar a estratégia escolhida envolvida pela
  camada de reflexão da feature 002, com os padrões dela (até 2 regenerações). Sem `reflect`, ou
  com `false`, a estratégia roda sem reflexão.
- **FR-004**: Cada execução MUST usar o limite de iterações padrão das estratégias (10). O cliente
  não o altera.

**Resposta de sucesso**

- **FR-005**: Quando a estratégia termina, o sistema MUST responder 200 com `answer`, `trace`,
  `metrics` (chamadas ao modelo e latência) e `stoppedBy` (`answer`, `iteration-limit` ou
  `error`), mais `error` quando a execução falhou e `reflection` (aprovada e número de
  regenerações) quando `reflect: true`. Os formatos são os do resultado de execução das features
  001 e 002.
- **FR-006**: Quando a estratégia termina por limite de iterações ou por erro do modelo, o sistema
  MUST responder 200 com a resposta parcial, como no FR-005. O motivo da parada fica em
  `stoppedBy`, não no status.
- **FR-007**: Todo corpo de resposta, de sucesso ou de erro, MUST ser validado contra o contrato
  publicado antes de ser enviado. Um resultado fora do contrato MUST virar erro 500, nunca uma
  resposta malformada.

**Erros**

- **FR-008**: Corpo inválido (campo ausente, tipo errado, valor fora das regras, campo
  desconhecido ou JSON malformado) MUST receber 400 com a lista de problemas, cada um com o
  caminho do campo e a mensagem.
- **FR-009**: `strategy` bem formada mas ausente do catálogo MUST receber 422 com o nome recebido
  e a lista das estratégias válidas.
- **FR-010**: Pedidos rejeitados com 400 ou 422 MUST NOT executar estratégia, chamar o modelo ou
  alterar a base de dados.
- **FR-011**: Uma execução que passar de 180 segundos, contando a reflexão quando houver, MUST
  receber 504 com o limite em segundos no corpo. Depois do limite, a execução MUST ser
  interrompida: nenhuma nova chamada ao modelo nem nova ação nas ferramentas começa, inclusive na
  reflexão. O que já foi gravado na base permanece. Um cliente que desconecta antes da resposta
  MUST provocar a mesma interrupção.
- **FR-012**: As estratégias e a camada de reflexão MUST aceitar um sinal de interrupção opcional.
  Sem o sinal, o comportamento das features 001 e 002 (arena, bench, testes) MUST ficar igual.
- **FR-013**: Falhas inesperadas MUST receber 500 com uma mensagem genérica, sem pilha de
  chamadas, detalhes internos ou segredos.
- **FR-014**: Todas as respostas de erro MUST seguir um formato único com um código legível por
  máquina (ex.: `INVALID_BODY`, `UNKNOWN_STRATEGY`, `TIMEOUT`, `INTERNAL`), uma mensagem em
  português e os detalhes do caso (problemas do corpo, estratégias válidas, limite de tempo).
- **FR-015**: Depois de qualquer erro (400, 413, 422, 500, 504), o servidor MUST continuar
  atendendo novos pedidos.

**Catálogo de estratégias**

- **FR-016**: MUST existir um catálogo único que associa nome a estratégia, com `react` e
  `plan-and-execute`. A reflexão MUST ser uma opção aplicável a qualquer estratégia do catálogo.
- **FR-017**: Os nomes do catálogo MUST ser exatos (diferenciam maiúsculas). Um nome com prefixo
  `reflect:` MUST receber 422 com a indicação de usar `reflect: true`.
- **FR-018**: Registrar uma estratégia no catálogo MUST torná-la disponível no `POST /chat`, com e
  sem reflexão, sem mudança na camada HTTP.
- **FR-019**: A arena MUST passar a usar o mesmo catálogo, mantendo os nomes que aceita hoje
  (inclusive `reflect:react` e `reflect:plan-and-execute`), a saída e os códigos de saída.

**Servidor**

- **FR-020**: Ao iniciar, o servidor MUST validar a configuração do modelo e o acesso à base de
  dados antes de aceitar pedidos. Se algo faltar, MUST NOT subir e MUST dizer o que falta, sem
  mostrar valores de segredos.
- **FR-021**: O limite de tempo e o catálogo MUST poder ser substituídos na criação do servidor,
  para que os testes usem um limite curto e uma estratégia falsa. Em produção, o limite é 180
  segundos e o catálogo é o real.

**Testes**

- **FR-022**: MUST existir testes de integração que enviam pedidos HTTP reais a um servidor
  iniciado pelo próprio teste, com uma estratégia falsa e determinística no catálogo, sem rede
  externa e sem modelo real. Eles MUST cobrir: 200 com a estratégia padrão, 200 com estratégia
  escolhida, reflexão aplicada, 200 com resposta parcial (`stoppedBy` igual a `iteration-limit`
  e a `error`), 400 (sem `message`, tipos errados, campo desconhecido, JSON malformado), 422,
  504 com limite reduzido e interrupção da estratégia falsa, 500 por falha inesperada,
  conformidade dos corpos com o contrato e que nenhuma execução acontece nos casos 400 e 422.
  Testes unitários MUST cobrir a interrupção de cada estratégia e da reflexão com o modelo
  roteirizado, sem rede.

### Key Entities *(include if feature involves data)*

- **Pedido de chat**: a pergunta (`message`), a estratégia escolhida (opcional, padrão `react`) e
  se a resposta passa pela reflexão (opcional, padrão não).
- **Resposta de chat**: resposta, trace, métricas e motivo da parada da execução, mais o erro
  (quando houver) e o resultado da reflexão (quando pedida), nos formatos das features 001 e 002.
- **Sinal de interrupção**: aviso, enviado a uma execução em andamento, de que ela deve parar antes
  da próxima chamada ao modelo ou ação nas ferramentas.
- **Erro HTTP**: código legível por máquina, mensagem e detalhes do caso (problemas do corpo,
  estratégias válidas ou limite de tempo).
- **Catálogo de estratégias**: associação nome → estratégia, compartilhada por HTTP e arena. A
  reflexão é uma opção aplicada sobre qualquer item, não um item.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% dos pedidos inválidos (400) e com estratégia desconhecida (422) são rejeitados
  sem nenhuma execução de estratégia e sem nenhuma chamada ao modelo.
- **SC-002**: Pedidos rejeitados (400 e 422) recebem resposta em menos de 1 segundo.
- **SC-003**: Nenhum cliente espera mais de 181 segundos por uma resposta (180 de limite mais 1
  de margem).
- **SC-004**: Depois de qualquer erro, 100% dos pedidos seguintes válidos são atendidos.
- **SC-005**: Para a mesma estratégia, a resposta, o trace, as métricas, o motivo da parada e o
  resultado da reflexão recebidos por HTTP são idênticos aos que a estratégia produziu em 100% dos
  casos verificados.
- **SC-006**: Na pergunta de referência "Quais alertas estão disparando agora?" sobre o seed,
  enviada sem estratégia, a resposta cita exatamente os 3 alertas disparando em pelo menos 9 de
  10 execuções, o mesmo patamar da arena.
- **SC-007**: Disponibilizar uma estratégia nova no HTTP e na arena exige mudar só o catálogo.
- **SC-008**: Os testes automatizados continuam rodando sem rede em menos de 5 segundos.
- **SC-009**: Em 100% dos tempos esgotados verificados, nenhuma chamada ao modelo nem ação nas
  ferramentas começa depois do limite.
- **SC-010**: Em 100% das respostas 200, o cliente identifica uma resposta parcial só pelo motivo
  da parada, sem ler o texto da resposta.

## Assumptions

- Depende das features 001 (`001-reasoning-core`: contrato das estratégias, ferramentas, bases,
  arena) e 002 (`002-reflection-layer`: camada de reflexão).
- Público: o engenheiro de plantão e as ferramentas dele, numa rede de confiança. Autenticação,
  autorização, limite de taxa e CORS ficam fora do escopo, como já previsto na feature 001.
- Cada pedido é independente: não há histórico de conversa entre pedidos. Um chat com memória
  fica fora do escopo.
- Sem streaming: a resposta chega inteira, no fim da execução.
- A base de dados do servidor segue o mesmo padrão da arena (arquivo JSON criado pelo
  `npm run seed`), com as mesmas opções (JSON, memória, MySQL) escolhidas na inicialização.
- Gravações simultâneas na base ficam a cargo da base escolhida. Com o arquivo JSON, dois pedidos
  que gravam ao mesmo tempo podem disputar o arquivo; serializar gravações fica fora do escopo.
- Porta padrão 3000, configurável por variável de ambiente.
- Um único comando sobe o servidor (`npm run dev`, cujo ponto de entrada hoje está vazio).
- Corpo maior que o limite padrão do servidor recebe 413, no formato único de erro.
- Rotas e métodos fora de `POST /chat` (ex.: `GET /chat`) seguem o comportamento padrão do
  servidor (404), no formato único de erro.
- Validação na fronteira e erros de domínio como classes seguem a constituição (III e IV):
  estratégia desconhecida e tempo esgotado viram status HTTP só na borda.
- Mensagens de erro, respostas e trace em português, como no restante do OpsPilot.
- A interrupção é cooperativa: a execução para no próximo ponto de verificação (antes de uma
  chamada ao modelo ou de uma ação). Uma chamada já em curso pode terminar; o resultado dela é
  descartado.
- Fora do escopo: mudar o comportamento das estratégias ou da reflexão (exceto aceitar o sinal de
  interrupção e usar o catálogo), interface gráfica, endpoint de saúde, escolher o limite de
  iterações ou o número de regenerações pelo pedido, desfazer ações já gravadas quando o tempo
  esgota.
