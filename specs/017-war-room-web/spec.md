# Feature Specification: War room: a tela do plantão

**Feature Branch**: `017-war-room-web`

**Created**: 2026-12-16

**Status**: Implementada; falta a conversa com o modelo real (T043)

**Input**: User description: "War room web/ (Vite+react+TS) com as instructions de design: chat -> /chat, com \"ver raciocínio\" abrindo o trace tipado. 202 vira cartão aprovar/negar; engrenagem com URL da API; base /opspilot/; CORS"

## Clarifications

### Session 2026-12-16

- Q: A API nunca responde 202 hoje. A pausa do agente, o 202 e o recebimento da decisão entram nesta feature? → A: Não. Esta
  feature entrega a tela, o cartão e o contrato do 202; o lado servidor fica para a feature de aprovação, uma das seguintes.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Conversar com o copiloto pela tela (Priority: P1)

O plantonista abre a war room no navegador, escreve o que precisa ("o que está disparando?") e recebe a resposta do copiloto.
Continua a conversa sem repetir o contexto e começa outra quando muda de assunto. Enquanto espera, vê que o pedido está em
andamento; se algo falha, entende o que falhou e o que fazer.

**Why this priority**: É o produto mínimo. Hoje o copiloto só atende por chamadas HTTP feitas à mão, o que não serve a quem está
no meio de um incidente.

**Independent Test**: Com a API no ar e a tela numa origem permitida, mandar uma pergunta, ler a resposta, mandar outra que
dependa da primeira e conferir que o copiloto manteve o contexto.

**Acceptance Scenarios**:

1. **Given** a tela recém-aberta, **When** ela carrega, **Then** explica o que dá para pedir e oferece de 2 a 3 exemplos
   clicáveis.
2. **Given** uma pergunta escrita, **When** o plantonista a envia, **Then** ela aparece na conversa na hora, com a indicação de
   andamento e o tempo decorrido, e a resposta entra no lugar quando chega.
3. **Given** uma conversa com resposta, **When** ele manda outra mensagem, **Then** ela continua a mesma conversa no servidor.
4. **Given** uma conversa em curso, **When** ele escolhe começar outra, **Then** a tela volta ao estado inicial e a próxima
   mensagem não leva nada da anterior.
5. **Given** um pedido que falhou, **When** o erro aparece, **Then** a tela diz o que falhou e o próximo passo, preserva o texto
   enviado e não reenvia nada sozinha.
6. **Given** uma resposta parcial, **When** ela é exibida, **Then** vem marcada como parcial.

---

### User Story 2 - Aprovar ou negar uma ação do copiloto (Priority: P1)

O copiloto quer fazer algo que muda o estado da operação, como abrir um incidente. Em vez de uma resposta, a API devolve um
pedido de aprovação (202), e a conversa mostra um cartão com o que será feito, em termos legíveis, e duas ações: aprovar e negar.
Nada acontece até o plantonista decidir.

**Why this priority**: Abrir ou resolver um incidente aciona pessoas e não se desfaz. A decisão precisa ser de quem está de
plantão, tomada com os dados à vista.

**Entrega**: Esta feature entrega o cartão e o contrato. A API só passa a devolver 202 na feature seguinte; até lá, o cartão é
exercitado com uma API falsa.

**Independent Test**: Com uma API falsa que devolve 202 para "abra um incidente para o checkout-api", conferir o cartão, aprovar e ver
o resultado. Repetir negando e conferir que a tela informa que nada foi executado.

**Acceptance Scenarios**:

1. **Given** uma resposta 202, **When** ela chega, **Then** a conversa mostra um cartão com a ação em linguagem clara e todos os
   dados dela (por exemplo: abrir incidente, serviço, severidade e título).
2. **Given** um cartão pendente, **When** o plantonista aprova, **Then** a tela envia uma única decisão, mostra o andamento e, ao
   fim, a resposta do copiloto; o cartão passa a registrar "aprovada" e a hora.
3. **Given** um cartão pendente, **When** ele nega, **Then** a ação não é executada, e o cartão passa a registrar "negada" e a
   hora.
4. **Given** uma decisão em envio, **When** ele aciona os botões de novo, **Then** nenhuma segunda decisão é enviada.
5. **Given** uma aprovação cuja continuação exige outra ação, **When** chega outro 202, **Then** aparece um novo cartão, abaixo do
   primeiro já decidido.
6. **Given** uma decisão recusada pela API, por já ter sido tomada ou não existir mais, **Then** o cartão informa isso e deixa de
   oferecer as ações.
7. **Given** a conexão perdida depois do envio da decisão, **Then** a tela não a reenvia e diz o que se sabe: ao aprovar, que a ação
   pode ter sido executada; ao negar, que a negativa não foi confirmada, e que nada é executado sem aprovação.

---

### User Story 3 - Ver o raciocínio (Priority: P2)

Antes de confiar numa resposta, o plantonista aciona "ver raciocínio" e vê as etapas do pedido na ordem: a rota escolhida e o
motivo, o plano, as ferramentas consultadas, o que devolveram, as críticas e a troca de modelo, se houve. Cada tipo de etapa tem
apresentação própria, e não um bloco de JSON.

**Why this priority**: É o que permite conferir a resposta e entender uma falha. O chat já tem valor sem isso.

**Independent Test**: Exibir um trace com um evento de cada tipo e conferir que todos aparecem, na ordem, com rótulo e conteúdo
próprios.

**Acceptance Scenarios**:

1. **Given** uma resposta, **When** ela aparece, **Then** o raciocínio está recolhido, com a ação "ver raciocínio".
2. **Given** o raciocínio aberto, **Then** cada evento mostra o tipo, a etapa que o produziu e os dados próprios do tipo, na ordem
   em que ocorreram.
3. **Given** uma ferramenta que falhou, **Then** o evento se distingue de um resultado normal, e não só pela cor.
4. **Given** um pedido que falhou e tem registro, **When** o plantonista aciona "ver raciocínio" no erro, **Then** a tela busca o
   registro do pedido e mostra o que chegou a ser feito.
5. **Given** um evento de tipo que a tela não conhece, **Then** ele aparece de forma genérica, e os demais continuam visíveis.

---

### User Story 4 - Apontar a tela para a API certa (Priority: P2)

Pela engrenagem, o plantonista informa a URL da API que vai usar, na própria máquina ou em outro endereço. A escolha fica guardada
no navegador.

**Why this priority**: A tela é publicada separada da API, e cada pessoa pode usar a sua. Com o endereço padrão, o chat já
funciona na máquina local.

**Independent Test**: Trocar a URL, recarregar a página e conferir que a mensagem seguinte vai para o novo endereço.

**Acceptance Scenarios**:

1. **Given** a engrenagem aberta, **Then** o campo mostra a URL em uso e permite voltar à padrão.
2. **Given** uma URL válida, **When** é salva, **Then** vale na hora e continua valendo depois de recarregar.
3. **Given** um texto que não é uma URL HTTP ou HTTPS, **When** ele tenta salvar, **Then** o erro aparece junto ao campo, e a URL
   anterior continua valendo.
4. **Given** uma conversa aberta, **When** a URL muda, **Then** a tela avisa antes de salvar que começará outra conversa, porque a
   atual só existe no servidor anterior.
5. **Given** a API fora do ar ou recusando a origem, **When** um pedido falha sem resposta, **Then** o erro cita a URL usada e dá
   acesso à engrenagem.

---

### User Story 5 - Permitir a tela na API (Priority: P2)

Quem opera a API define de quais origens o navegador pode usá-la. A war room funciona nas origens permitidas; qualquer outro site
aberto no mesmo navegador continua sem acesso.

**Why this priority**: Sem isso, o navegador bloqueia a tela. E a API não tem autenticação: liberar todas as origens deixaria
qualquer site visitado pelo plantonista abrir incidentes e ler conversas.

**Independent Test**: Chamar a API com uma origem permitida, com uma não permitida e sem origem, e comparar.

**Acceptance Scenarios**:

1. **Given** uma origem permitida, **When** a tela chama a API, **Then** lê a resposta, inclusive as de erro.
2. **Given** uma origem não permitida, **Then** o navegador não envia mensagens ao chat nem lê resposta alguma.
3. **Given** um cliente que não é navegador, **Then** nada muda no que ele recebe hoje.
4. **Given** uma configuração de origens inválida, **When** o servidor sobe, **Then** ele recusa a subida e diz qual item da lista
   está errado, sem exibir o valor.

### Edge Cases

- Mensagem vazia ou só com espaços: não é enviada. Acima de 4000 caracteres: a tela avisa antes do envio.
- Espera longa: a API pode levar até 180 s. A tela continua utilizável para leitura e só impede um segundo envio.
- Conversa que o servidor não conhece mais: a tela oferece começar outra com a mesma mensagem.
- Nenhum modelo disponível com ferramentas já executadas: a tela lista o que foi executado antes de a pessoa decidir repetir.
- Resposta 2xx fora do formato esperado (outra API na URL, por exemplo): vira um erro claro, e não uma tela quebrada.
- Tela em HTTPS e API em HTTP fora da máquina local: o navegador bloqueia. A engrenagem avisa ao salvar.
- Navegador sem armazenamento disponível: a URL vale até fechar a página, e a tela avisa.
- Cartão pendente: o envio de mensagens espera a decisão. Começar outra conversa continua possível e não aprova nada.
- Resposta ou resultado de ferramenta com HTML ou script: aparece como texto, sem ser interpretado.
- Resultado de ferramenta muito longo: não empurra a resposta para fora da tela.

## Requirements *(mandatory)*

### Functional Requirements

**Conversa**

- **FR-001**: O plantonista MUST poder enviar uma mensagem e ler a resposta do copiloto, com toda a conversa visível na ordem.
- **FR-002**: As mensagens seguintes MUST continuar a mesma conversa no servidor, até a pessoa começar outra.
- **FR-003**: Durante a espera, a tela MUST mostrar o andamento e o tempo decorrido e MUST impedir um segundo envio.
- **FR-004**: A tela MUST NOT reenviar mensagem nem decisão por conta própria, em nenhuma falha.
- **FR-005**: Cada erro da API MUST ter mensagem e próximo passo próprios, escolhidos pelo código do erro, conforme a tabela de
  erros das instruções de design. O texto enviado MUST ser preservado, e o identificador do pedido, quando houver, MUST poder ser
  copiado.
- **FR-006**: Uma resposta interrompida por limite ou erro MUST aparecer marcada como parcial.
- **FR-007**: Todo texto vindo da API MUST ser exibido como texto, sem interpretar HTML.

**Aprovação**

- **FR-008**: Uma resposta 202 MUST virar um cartão na conversa, com a ação, todos os seus dados e as opções aprovar e negar.
- **FR-009**: Nenhuma decisão MUST ser enviada sem um acionamento explícito. Fechar, recarregar ou começar outra conversa não
  aprova nada, e o cartão não recebe foco já posicionado em "aprovar".
- **FR-010**: Cada cartão MUST enviar no máximo uma decisão e, depois dela, MUST registrar qual foi e quando.
- **FR-011**: O 202 MUST trazer o identificador da aprovação, a ação e os seus dados, e a decisão MUST ser enviada citando esse
  identificador. O formato MUST ficar num contrato versionado nesta feature.
- **FR-012**: Esta feature MUST NOT mudar a execução do agente no servidor: a pausa, o envio do 202 e o recebimento da decisão
  ficam para a feature seguinte, que segue o contrato do FR-011. O cartão MUST ser verificado contra uma API falsa que siga o
  mesmo contrato.

**Raciocínio**

- **FR-013**: Cada resposta MUST oferecer "ver raciocínio", recolhido por padrão.
- **FR-014**: Os nove tipos de evento de hoje (resumo do histórico, rota, troca de modelo, pensamento, ação, observação, plano,
  crítica e resposta) MUST ter apresentação própria, com os dados de cada um e a etapa que o produziu.
- **FR-015**: Um tipo desconhecido MUST aparecer de forma genérica, sem esconder os demais.
- **FR-016**: Num erro com registro no servidor, "ver raciocínio" MUST buscar esse registro e mostrar o trace parcial.

**Configuração e publicação**

- **FR-017**: A engrenagem MUST permitir ver, trocar e restaurar a URL da API. A URL MUST ser validada antes de salvar e guardada
  no navegador.
- **FR-018**: Trocar a URL MUST começar outra conversa, com aviso prévio se houver uma aberta.
- **FR-019**: A tela MUST funcionar publicada sob o caminho `/opspilot/`, inclusive ao recarregar, sem depender de estar na raiz.

**Origens permitidas na API**

- **FR-020**: A API MUST aceitar chamadas do navegador só das origens de uma lista configurável. Sem configuração, só a origem
  local de desenvolvimento da tela é aceita. Liberar todas as origens MUST NOT ser possível.
- **FR-021**: A permissão MUST valer para todas as rotas da API, inclusive nas respostas de erro, para que a da decisão de
  aprovação já nasça coberta.
- **FR-022**: A verificação prévia que o navegador faz MUST NOT contar como pedido no log, no registro nem nas estatísticas.
- **FR-023**: Uma origem inválida na configuração MUST impedir a subida do servidor, com a indicação do item errado.

**Design**

- **FR-024**: A tela MUST seguir `.github/instructions/design.instructions.md`: hierarquia, escala de espaçamento, quatro estados
  por região, temas claro e escuro e WCAG 2.2 AA.

### Key Entities

- **Conversa**: a troca em curso na tela, com o identificador dado pelo servidor e as mensagens na ordem.
- **Mensagem**: um texto da pessoa ou do copiloto. A do copiloto tem o identificador do pedido, o trace e a indicação de parcial.
- **Evento do trace**: uma etapa do raciocínio, com tipo, etapa que a produziu e dados próprios do tipo.
- **Pedido de aprovação**: uma ação proposta pelo copiloto, com identificador, dados, a decisão enviada e a situação (pendente,
  em envio, aprovada, negada, não mais disponível ou sem confirmação).
- **Configuração da tela**: a URL da API, guardada no navegador de cada pessoa.
- **Origens permitidas**: a lista, do lado da API, dos endereços de onde a tela pode chamá-la.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Com a API local no ar, a primeira pergunta é feita sem configurar nada, e uma pessoa que nunca usou a tela a faz em
  menos de 30 segundos.
- **SC-002**: Em todos os testes de aprovação, inclusive com clique duplo, perda de conexão e recarga, a tela envia no máximo uma
  decisão por cartão e nenhuma sem acionamento explícito.
- **SC-003**: 100% dos tipos de evento do trace, mais um tipo inventado, aparecem no raciocínio.
- **SC-004**: 100% das situações da tabela de erros das instruções de design mostram mensagem própria e próximo passo, sem perder
  o texto enviado.
- **SC-005**: O fluxo completo (perguntar, abrir o raciocínio, decidir um cartão e trocar a URL) é feito só com o teclado, e a
  verificação automática de acessibilidade não acusa violação AA em nenhum dos temas.
- **SC-006**: Nada se perde nem exige rolagem horizontal da página a 320px de largura ou com zoom de 200%.
- **SC-007**: Nenhuma chamada de navegador vinda de origem não permitida chega a executar o copiloto, e os clientes atuais recebem
  as mesmas respostas de antes.
- **SC-008**: Aberta ou recarregada sob `/opspilot/`, a tela carrega sem nenhum recurso ausente.

## Assumptions

- **Restrições dadas no pedido**: a tela fica em `web/`, com Vite, React e TypeScript, e é publicada sob `/opspilot/`.
- **Escopo da tela**: só o chat e o que está acima. A API não expõe alertas nem incidentes por HTTP, então não há painel deles.
  `/stats` fica para outra feature.
- **Até a feature seguinte**, o agente continua abrindo e resolvendo incidentes sem pedir aprovação, também pela tela. O
  "ver raciocínio" mostra o que foi executado.
- **Aprovação**: as ações que mudam a operação hoje são abrir e resolver incidente. Quem decide é a pessoa que está na conversa.
- **Sem autenticação**, como a API hoje. A lista de origens protege contra outros sites no navegador, não contra quem alcança a
  API diretamente.
- **Limite conhecido das origens**: um site malicioso que aponte o próprio domínio para a máquina do plantonista não consegue usar o
  chat, mas ainda lê as estatísticas, e o registro de um pedido se souber o identificador. Já é assim hoje, e a correção fica para
  outra feature.
- **Sem `userId`**: a tela não identifica a pessoa, então a memória entre conversas não é usada.
- **Rota do agente**: quem escolhe é o roteador. A tela não oferece estratégia nem reflexão.
- **Recarregar a página** limpa a conversa da tela: a API não tem consulta de conversas. Cancelar um pedido em andamento também
  fica fora.
- **Texto das respostas**: exibido com as quebras de linha preservadas, sem formatação de Markdown. *Revisto pela 019*
  (`specs/019-formatted-answer/`): a resposta do copiloto passa a ser formatada; a mensagem de quem pergunta continua literal.
- **URL padrão**: o endereço local padrão da API (`http://127.0.0.1:3000`).
- **Publicação**: a feature entrega a tela pronta para ser servida sob `/opspilot/`. Escolher a hospedagem e publicar ficam fora.
- **Dependências**: `POST /chat` (003 e deltas), `GET /requests/:id` (015) e as instruções de design.
