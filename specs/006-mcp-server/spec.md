# Feature Specification: Servidor MCP do OpsPilot

**Feature Branch**: `006-mcp-server`

**Created**: 2026-12-09

**Status**: Draft

**Input**: User description: "MCP server do OpsPilot: src/mcp/server.ts com @modelcontextprotocol/sdk, transport stdio, expondo list_alerts, open_incident e resolve_incident - reutilizando o mesmo OpsStore e os mesmos schemas zod das tools existentes (uma única fonte de verdade). Nome do server: opspilot. Script npm: mcp = \"tsx src/mcp/server.ts\" (se precisar de env, alterar o script e carregar elas antes). REGRA CRÍTICA: nenhum console.log no server - no stdio o stdout é o canal do protocolo; diagnóstico vai para o stderr. Test: sobe o server e valida o list de tools"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Operar alertas e incidentes a partir de outro cliente de IA (Priority: P1)

O plantonista já usa um assistente de IA no editor ou no terminal (Claude Code, Claude Desktop ou
outro cliente compatível com MCP). Ele registra o OpsPilot como servidor MCP chamado `opspilot` e,
sem abrir o chat HTTP do copiloto, pergunta ao próprio assistente "o que está disparando?", "abre um
incidente sev2 para o checkout-api" ou "encerra o INC-001". O assistente descobre as três ferramentas
do OpsPilot (`list_alerts`, `open_incident`, `resolve_incident`) e as usa sobre a mesma base de dados
do copiloto.

**Why this priority**: é o motivo da feature. Hoje as operações do plantão só estão disponíveis pelo
agente do próprio OpsPilot (servidor HTTP, arena, bench). Expor as ferramentas por um protocolo
padrão permite que qualquer assistente compatível opere a base sem reimplementar nada.

**Independent Test**: subir o servidor como um cliente MCP faria (processo filho falando pela
entrada e saída padrão), pedir a lista de ferramentas e chamar cada uma sobre uma base descartável
com o seed, conferindo o resultado.

**Acceptance Scenarios**:

1. **Given** o servidor foi iniciado por um cliente MCP, **When** o cliente faz o handshake,
   **Then** o servidor se identifica com o nome `opspilot` e a versão do projeto.
2. **Given** o handshake concluído, **When** o cliente pede a lista de ferramentas, **Then** recebe
   exatamente `list_alerts`, `open_incident` e `resolve_incident`, cada uma com descrição e esquema
   de entrada.
3. **Given** a base com o seed, **When** o cliente chama `list_alerts` sem argumentos, **Then**
   recebe os 6 alertas do seed; **When** chama com `status: "firing"`, **Then** recebe só os alertas
   disparando.
4. **Given** o serviço `checkout-api` existe, **When** o cliente chama `open_incident` com título,
   serviço e severidade válidos, **Then** recebe o incidente criado, aberto, com id `INC-NNN`, e o
   incidente passa a existir na base.
5. **Given** um incidente aberto `INC-001`, **When** o cliente chama `resolve_incident` com esse id
   e um resumo, **Then** recebe o incidente resolvido, com data de resolução e o resumo.
6. **Given** um incidente aberto pelo cliente MCP na base padrão, **When** o plantonista pergunta
   pelo chat HTTP do OpsPilot o que está aberto, **Then** o incidente aparece: as duas portas de
   entrada enxergam os mesmos dados.

---

### User Story 2 - Uma única fonte de verdade para as regras (Priority: P1)

O desenvolvedor muda uma regra de validação ou de negócio (por exemplo, o tamanho máximo do título
de um incidente, ou o formato do id) num só lugar, e a mudança vale ao mesmo tempo para o agente
do OpsPilot e para o servidor MCP. Erros de negócio (serviço inexistente, incidente inexistente,
incidente já resolvido) chegam ao cliente MCP com o mesmo código e a mesma mensagem que o agente
recebe.

**Why this priority**: duas cópias das regras divergem no primeiro ajuste, e um cliente MCP
conseguiria gravar na base dados que o agente recusaria. A reutilização é requisito explícito do
pedido.

**Independent Test**: chamar as ferramentas pelo MCP e pelo agente com as mesmas entradas
inválidas e com os mesmos casos de erro de negócio, e conferir que aceitam e recusam exatamente as
mesmas entradas, com os mesmos códigos de erro.

**Acceptance Scenarios**:

1. **Given** o cliente chama `open_incident` com o serviço `pagamentos` (inexistente), **When** a
   chamada é processada, **Then** o resultado é marcado como erro e traz o código
   `SERVICE_NOT_FOUND` e a mensagem com a lista dos serviços existentes, igual ao agente.
2. **Given** o cliente chama `resolve_incident` com `INC-999` (inexistente), **When** a chamada é
   processada, **Then** o resultado é marcado como erro com o código `INCIDENT_NOT_FOUND`.
3. **Given** o cliente chama `resolve_incident` num incidente já resolvido, **When** a chamada é
   processada, **Then** o resultado é marcado como erro com o código
   `INCIDENT_ALREADY_RESOLVED`, e o incidente não muda.
4. **Given** o cliente chama `resolve_incident` com id fora do formato (`123`) ou `open_incident`
   com severidade fora do domínio (`sev2`), **When** a chamada é validada, **Then** ela é recusada
   antes de tocar a base, pelas mesmas regras que valem para o agente.
5. **Given** um erro de negócio ou de validação, **When** o servidor responde, **Then** ele continua
   no ar e atende a próxima chamada normalmente.

---

### User Story 3 - Canal do protocolo limpo (Priority: P1)

O cliente MCP conversa com o servidor pela saída padrão. Qualquer texto que não seja mensagem do
protocolo nessa saída (um log de inicialização, um aviso, um print de depuração) corrompe a conversa
e faz o cliente desconectar ou marcar o servidor como quebrado. Todo diagnóstico do servidor vai
para a saída de erro, que o cliente mostra como log sem interferir no protocolo.

**Why this priority**: é a regra crítica do pedido. Um único texto solto na saída padrão quebra a
integração inteira, e o defeito é silencioso nos testes que não olham a saída do processo.

**Independent Test**: subir o servidor como processo filho, fazer o handshake, listar e chamar as
ferramentas (incluindo um caso de erro) e encerrar; conferir que cada linha emitida na saída padrão
é uma mensagem válida do protocolo e que os diagnósticos apareceram só na saída de erro.

**Acceptance Scenarios**:

1. **Given** o servidor iniciando, **When** ele termina de abrir a base e fica pronto, **Then**
   escreve uma linha de diagnóstico (nome, base em uso) na saída de erro e nada na saída padrão
   antes da primeira mensagem do protocolo.
2. **Given** uma sessão completa (handshake, listar ferramentas, chamada com sucesso, chamada com
   erro de negócio, encerramento), **When** a saída padrão é inspecionada, **Then** 100% das
   linhas são mensagens válidas do protocolo.
3. **Given** a base não pode ser aberta (arquivo inválido, diretório inacessível), **When** o
   servidor é iniciado, **Then** ele escreve o motivo na saída de erro, não escreve nada na saída
   padrão e termina com código de saída diferente de zero.
4. **Given** o código-fonte do servidor MCP, **When** ele é revisado ou verificado, **Then** não há
   escrita direta na saída padrão fora do transporte do protocolo.

---

### User Story 4 - Rodar e registrar o servidor com um comando (Priority: P2)

O desenvolvedor roda `npm run mcp` para subir o servidor (ou aponta o cliente MCP para esse
comando) e encontra na documentação do projeto como registrá-lo num cliente, quais variáveis de
ambiente ele lê e qual base ele usa.

**Why this priority**: sem um comando de entrada estável e documentado, cada pessoa monta a
integração de um jeito, e o caminho relativo da base muda conforme a pasta em que o cliente inicia
o processo.

**Independent Test**: seguir a documentação a partir de um clone limpo, registrar o servidor num
cliente MCP e conferir que as três ferramentas aparecem e operam a base esperada.

**Acceptance Scenarios**:

1. **Given** o `.env` com `OPSPILOT_DB` definido, **When** o servidor é iniciado por `npm run mcp`,
   **Then** ele usa a base indicada em `OPSPILOT_DB` (o ambiente é carregado antes de abrir a base).
2. **Given** um ambiente sem `.env` e sem `OPENROUTER_API_KEY`, **When** o servidor é iniciado,
   **Then** ele sobe normalmente com a base padrão: o servidor MCP não usa o modelo de linguagem.
3. **Given** a documentação do projeto, **When** o desenvolvedor a consulta, **Then** encontra o
   comando `npm run mcp`, um exemplo de registro num cliente MCP e o aviso sobre a pasta de
   trabalho e o caminho da base.

---

### Edge Cases

- Base nova (arquivo ainda não existe): o servidor a cria e aplica o seed na abertura, como o
  servidor HTTP já faz.
- `OPSPILOT_DB=:memory:`: o servidor sobe com a base só em memória, com o seed, descartada ao
  encerrar (útil para testes e para inspecionar o servidor sem tocar `data/`).
- O cliente inicia o processo numa pasta diferente da raiz do projeto: o caminho relativo padrão
  (`./data/opspilot.db`) e o `.env` passam a ser resolvidos a partir dessa pasta; a documentação
  orienta a registrar o servidor com a raiz do projeto como pasta de trabalho ou com
  `OPSPILOT_DB` absoluto.
- O servidor HTTP (`npm run dev`) e o servidor MCP abertos ao mesmo tempo sobre a mesma base: os
  dois leem e gravam os mesmos dados; se a base estiver momentaneamente travada, a chamada afetada
  volta como erro e o servidor continua no ar.
- Argumentos inesperados na linha de comando: o servidor não aceita argumentos; ele escreve o uso
  correto na saída de erro e termina com código de saída 2, sem abrir a base.
- O cliente fecha a conexão (entrada padrão encerrada) ou o processo recebe sinal de término: o
  servidor fecha a base e termina sem escrever na saída padrão.
- Chamada a uma ferramenta que o servidor não expõe (por exemplo `list_incidents`): recusada pelo
  protocolo como ferramenta desconhecida, sem tocar a base.
- Avisos do runtime (por exemplo, o aviso experimental do SQLite embutido) vão para a saída de erro
  e não afetam o protocolo.
- Falha inesperada (não é erro de negócio nem de validação) durante uma chamada: volta ao cliente
  como erro da chamada, com o detalhe registrado na saída de erro; o servidor continua no ar.

## Requirements *(mandatory)*

### Functional Requirements

**Servidor e protocolo**

- **FR-001**: O projeto DEVE ter um servidor MCP identificado pelo nome `opspilot` e pela versão do
  projeto, que fala o protocolo pela entrada e saída padrão (transporte stdio).
- **FR-002**: O servidor DEVE expor exatamente três ferramentas: `list_alerts`, `open_incident` e
  `resolve_incident`. Ele não expõe recursos nem prompts nesta feature.
- **FR-003**: O servidor DEVE ser iniciado pelo comando `npm run mcp`, que carrega as variáveis de
  ambiente do `.env` (quando existir) antes de abrir a base, do mesmo jeito que os demais comandos
  do projeto.
- **FR-004**: O servidor NÃO DEVE exigir a chave do OpenRouter nem qualquer configuração do modelo
  de linguagem: ele não executa o agente, só as operações da base.
- **FR-005**: O servidor NÃO DEVE aceitar argumentos de linha de comando; argumento inesperado é
  erro de uso (mensagem na saída de erro, código de saída 2, sem abrir a base).

**Canal do protocolo (regra crítica)**

- **FR-006**: A saída padrão DEVE ser usada exclusivamente pelo transporte do protocolo. Nenhum
  código do servidor escreve nela diretamente (nenhum log, print ou aviso).
- **FR-007**: Todo diagnóstico do servidor (linha de inicialização, falhas de abertura da base,
  falhas inesperadas, encerramento) DEVE ir para a saída de erro.
- **FR-008**: A regra de FR-006 DEVE ser verificada automaticamente: um teste inspeciona a saída
  padrão de uma sessão real do servidor e falha se houver qualquer linha que não seja mensagem
  válida do protocolo.

**Base de dados**

- **FR-009**: O servidor DEVE operar sobre a mesma implementação de armazenamento usada pelo
  agente, com a base SQLite indicada em `OPSPILOT_DB` (padrão `./data/opspilot.db`), aberta uma
  vez na inicialização; base nova recebe o seed; os dados persistem entre chamadas e reinícios.
- **FR-010**: Se a base não puder ser aberta, o servidor DEVE escrever o motivo na saída de erro e
  terminar com código de saída 2 antes de aceitar qualquer mensagem do protocolo.
- **FR-011**: Ao encerrar (entrada padrão fechada ou sinal de término), o servidor DEVE fechar a
  base.

**Ferramentas (fonte única de verdade)**

- **FR-012**: As regras de entrada das três ferramentas DEVEM vir das mesmas definições usadas
  pelas ferramentas do agente, sem cópia:
  - `list_alerts`: `status` opcional, `firing | resolved | all`, padrão `all`.
  - `open_incident`: `title` (1 a 200 caracteres), `service` (nome exato do serviço, 1 a 64
    caracteres) e `severity` (`critical | high | medium | low`), todos obrigatórios.
  - `resolve_incident`: `id` no formato `INC-NNN`, obrigatório; `summary` opcional (1 a 2000
    caracteres).
- **FR-013**: O resultado de cada ferramenta DEVE ter o mesmo conteúdo que a ferramenta
  equivalente do agente devolve (`{ alerts }`, `{ incident }`), validado pelas mesmas definições
  de saída antes de ser enviado.
- **FR-014**: Erros de negócio (`SERVICE_NOT_FOUND`, `INCIDENT_NOT_FOUND`,
  `INCIDENT_ALREADY_RESOLVED`) DEVEM voltar como resultado da ferramenta marcado como erro, com o
  mesmo `{ error: { code, message } }` que o agente recebe. Eles não derrubam o servidor nem a
  conexão.
- **FR-015**: Entradas que violam FR-012 DEVEM ser recusadas antes de qualquer acesso à base, e o
  servidor continua atendendo.
- **FR-016**: As descrições das ferramentas DEVEM seguir as regras de descrição já adotadas no
  projeto (quando usar, quando não usar, formato dos valores) e NÃO DEVEM orientar o cliente a
  usar ferramentas que este servidor não expõe (por exemplo, `list_incidents` ou `list_services`).
  Fora essa adaptação, o texto é o mesmo das ferramentas do agente.
- **FR-017**: Falhas inesperadas durante uma chamada DEVEM voltar ao cliente como erro da chamada,
  com o detalhe na saída de erro, sem derrubar o servidor.

**Testes e documentação**

- **FR-018**: Um teste automatizado DEVE subir o servidor, conectar um cliente MCP, pedir a lista de
  ferramentas e conferir que ela contém exatamente as três ferramentas, com nome, descrição e
  esquema de entrada (campos e obrigatoriedade de FR-012).
- **FR-019**: Os testes DEVEM cobrir também, sem rede e sem tocar `data/`: uma chamada de sucesso de
  cada ferramenta, ao menos um erro de negócio, ao menos uma entrada inválida, a pureza da saída
  padrão (FR-008) e a falha de abertura da base (FR-010).
- **FR-020**: A documentação do projeto (`CLAUDE.md` e o contrato da feature) DEVE incluir o comando
  `npm run mcp`, as variáveis de ambiente lidas, um exemplo de registro num cliente MCP e o aviso
  sobre a pasta de trabalho e o caminho relativo da base.

### Key Entities

- **Servidor MCP `opspilot`**: nova porta de entrada do OpsPilot, ao lado do servidor HTTP, da arena
  e do bench. Atributos: nome, versão, ferramentas expostas, base em uso.
- **Ferramenta exposta**: operação do OpsPilot oferecida a clientes MCP. Atributos: nome,
  descrição, esquema de entrada (derivado das definições compartilhadas com o agente), formato do
  resultado.
- **Alerta** e **Incidente**: as entidades já existentes da base (spec 004), sem mudança de forma.
- **Cliente MCP**: assistente externo que inicia o servidor como processo filho e chama as
  ferramentas (Claude Code, Claude Desktop, MCP Inspector ou outro compatível).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Um cliente MCP compatível, registrado conforme a documentação, lista as três
  ferramentas do OpsPilot e executa cada uma com sucesso na primeira tentativa.
- **SC-002**: Em uma sessão completa do servidor (handshake, listagem, chamadas com sucesso e com
  erro, encerramento), 100% das linhas da saída padrão são mensagens válidas do protocolo.
- **SC-003**: Para o mesmo conjunto de entradas válidas, inválidas e de erro de negócio, o servidor
  MCP e o agente aceitam e recusam exatamente as mesmas entradas, com os mesmos códigos de erro
  (100% de concordância).
- **SC-004**: Mudar uma regra de validação compartilhada exige editar um único lugar para valer no
  agente e no servidor MCP.
- **SC-005**: O servidor fica pronto para o handshake em menos de 3 segundos após iniciado numa
  máquina de desenvolvimento comum.
- **SC-006**: Um incidente aberto pelo servidor MCP aparece para o chat HTTP do OpsPilot (e vice-
  versa) sobre a mesma base, sem passo manual de sincronização.
- **SC-007**: A suíte de testes do servidor MCP passa sem rede e sem tocar `data/`, e as
  verificações de tipo e a suíte de testes do projeto continuam verdes.

## Assumptions

- Diretrizes técnicas do pedido, a honrar no plano: o servidor fica em `src/mcp/server.ts`; usa o
  SDK oficial do protocolo (`@modelcontextprotocol/sdk`) com o transporte stdio; o script
  `mcp` roda o servidor com `tsx` e carrega o `.env` antes (`--env-file-if-exists=.env`, como os
  demais scripts), porque o servidor lê `OPSPILOT_DB`.
- "Mesmos schemas zod" significa que as definições de entrada hoje locais às ferramentas do agente
  (`ListAlertsInput`, `ResolveIncidentInput`) passam a ser compartilhadas, e que
  `OpenIncidentInput` e os schemas de saída das entidades (`Alert`, `Incident`) são reutilizados
  como estão. A forma de compartilhar é decisão do plano.
- O SDK é uma dependência nova; o plano registra a adição e confere a compatibilidade dele com a
  versão de `zod` do projeto (zod 4).
- Camadas: o servidor MCP é uma borda (Controller), como o servidor HTTP e a CLI. Ele usa as
  ferramentas e o store, que ficam abaixo dele, sem passar pelo grafo do agente: não há raciocínio
  a fazer, porque o raciocínio é do cliente MCP. As capacidades expostas já existem como
  ferramentas do grafo (constituição, princípio I); o plano registra essa decisão.
- Só as três ferramentas pedidas. `list_services`, `list_incidents`, `consultar_runbook` e
  `check_provider_status` ficam para depois e entram ampliando a lista exposta.
- O servidor não aceita a flag `--store`: a base em memória é obtida com `OPSPILOT_DB=:memory:`,
  o que basta para testes e inspeção.
- O formato do erro de negócio é o mesmo objeto JSON `{ error: { code, message } }` das
  ferramentas do agente, com a marcação de erro do protocolo ligada, para que clientes e modelos
  distingam falha de sucesso.
- Sem autenticação: o transporte stdio só é acessível ao processo que iniciou o servidor, na
  máquina local. Transporte por rede (HTTP/SSE) fica fora do escopo.
- O teste de listagem de ferramentas sobe o servidor de verdade (processo filho com
  `OPSPILOT_DB=:memory:`) ou o conecta a um cliente em memória; a pureza da saída padrão exige ao
  menos um teste com o processo real.
- Não muda o agente, o servidor HTTP, o store nem o domínio, além de tornar compartilháveis as
  definições de entrada citadas acima.
