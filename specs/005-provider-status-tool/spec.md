# Feature Specification: Status de provedores externos

**Feature Branch**: `005-provider-status-tool`

**Created**: 2026-12-08

**Status**: Draft

**Input**: User description: "Tool de status de provedores externos: - Tool check_provider_status em src/agents/tools.ts: consulta a statuspage pública do provedor via API statuspage.io (sem chave): github -> https://www.githubstatus.com/api/v2/status.json; cloudflare -> https://www.cloudflarestatus.com/api/v2/status.json. Parâmetro provider (enum: github | cloudflare, default \"github\", .describe explicando). Descrição orientada a quando usar: suspeita de problema externo, \"é o nosso ou do provedor?\", dependência fora do ar. - Resiliência: timeout de 5s via AbortSignal.timeout; falha de rede ou 5xx, UMA nova tentativa; resposta validada com zod ({ status: { indicator, description } }); qualquer falha final retorna string de erro legível como resultado da tool (erro é observação - nunca lançar exceção para fora da tool). - Retorno compacto (indicador + descrição, uma linha), para não inflar o contexto. - Teste: a função de fetch é injetável; testes cobrem sucesso, timeout e resposta inválida sem uso de rede (fake fetch)"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - "É o nosso ou do provedor?" (Priority: P1)

Durante um incidente, o plantonista desconfia que a causa está fora da casa: o deploy travou, o
checkout dá erro de rede, um webhook parou de chegar. Ele pergunta ao copiloto "o GitHub está
fora?" ou "é problema nosso ou da Cloudflare?". O copiloto consulta a página de status pública do
provedor e responde com o estado atual dele numa linha (por exemplo, "operacional" ou "incidente
maior em andamento"), usando a ferramenta nova `check_provider_status`.

**Why this priority**: é o motivo da feature. Hoje o copiloto só enxerga o que está na base
(alertas, incidentes, runbooks) e não tem como dizer se uma dependência externa está fora do ar.
Descartar ou confirmar a causa externa nos primeiros minutos muda toda a investigação.

**Independent Test**: chamar a ferramenta com uma resposta de status simulada (sem rede) para cada
provedor e conferir que o resultado é uma linha com o nome do provedor, o indicador e a descrição.

**Acceptance Scenarios**:

1. **Given** a página de status do GitHub responde com indicador `none` e descrição
   "All Systems Operational", **When** o agente chama `check_provider_status` com
   `provider: "github"`, **Then** o resultado é uma única linha com `github`, `none` e
   "All Systems Operational".
2. **Given** a página de status da Cloudflare responde com indicador `major` e descrição
   "Partial System Outage", **When** o agente chama a ferramenta com `provider: "cloudflare"`,
   **Then** o resultado é uma única linha com `cloudflare`, `major` e "Partial System Outage".
3. **Given** o agente chama a ferramenta sem informar o provedor, **When** a consulta é feita,
   **Then** ela vai para a página de status do GitHub.
4. **Given** o agente tenta um provedor fora da lista (por exemplo `aws`), **When** a chamada é
   validada, **Then** ela é recusada antes de qualquer consulta, como qualquer entrada inválida
   das ferramentas atuais.
5. **Given** o plantonista pergunta "o deploy está travado, é o GitHub?", **When** o copiloto
   decide o que fazer, **Then** a descrição da ferramenta o leva a consultar o status do GitHub
   antes de concluir que a causa é interna.

---

### User Story 2 - Falha na consulta vira informação, não pane (Priority: P1)

A página de status do provedor pode estar lenta, fora do ar ou responder algo inesperado
(justamente quando o provedor está com problema). Nesses casos o copiloto não trava nem
interrompe o raciocínio: recebe uma linha legível dizendo que o status não pôde ser obtido e
por quê, e segue a investigação com essa informação.

**Why this priority**: uma ferramenta que derruba a execução do agente quando a rede falha é
pior do que não ter a ferramenta. Em plantão, "não consegui confirmar o status do GitHub" já é
uma observação útil.

**Independent Test**: simular, sem rede, uma consulta que nunca responde, uma resposta de erro do
servidor e uma resposta em formato inesperado; conferir em cada caso que a ferramenta devolve uma
linha de erro legível e não interrompe a execução.

**Acceptance Scenarios**:

1. **Given** a página de status não responde, **When** a ferramenta é chamada, **Then** cada
   tentativa é abandonada após 5 segundos, é feita uma única nova tentativa e, se ela também não
   responder, o resultado é uma linha dizendo que o status do provedor não pôde ser obtido por
   tempo esgotado.
2. **Given** a primeira tentativa falha por erro de rede ou erro do servidor (5xx) e a segunda
   responde normalmente, **When** a ferramenta é chamada, **Then** o resultado é o status normal
   do provedor, sem menção à falha da primeira tentativa.
3. **Given** as duas tentativas recebem erro do servidor (5xx), **When** a ferramenta é chamada,
   **Then** o resultado é uma linha de erro legível com o código de erro recebido.
4. **Given** a página responde com erro do cliente (4xx, por exemplo 404), **When** a ferramenta
   é chamada, **Then** não há nova tentativa e o resultado é uma linha de erro legível com o
   código recebido.
5. **Given** a página responde com sucesso mas o conteúdo não é o formato esperado (sem
   indicador, sem descrição ou nem mesmo um documento estruturado), **When** a ferramenta é
   chamada, **Then** não há nova tentativa e o resultado é uma linha dizendo que a resposta do
   provedor veio em formato inesperado.
6. **Given** qualquer uma das falhas acima, **When** a ferramenta termina, **Then** a execução do
   agente continua normalmente e ele recebe a linha de erro como resultado da ferramenta.

---

### User Story 3 - Testes sem rede (Priority: P2)

O desenvolvedor roda a suíte de testes sem acesso à internet e sem depender do estado real do
GitHub ou da Cloudflare. A forma de consultar a rede é injetada na ferramenta, e os testes usam
uma versão simulada que devolve respostas e falhas controladas.

**Why this priority**: os testes do projeto rodam sem rede (constituição, princípio V); uma
ferramenta que só pode ser testada contra a internet real seria instável e lenta.

**Independent Test**: rodar a suíte com a rede desligada e conferir que os testes da ferramenta
passam, cobrindo sucesso, tempo esgotado e resposta inválida, sem esperar os 5 segundos reais.

**Acceptance Scenarios**:

1. **Given** uma consulta simulada que devolve um status válido, **When** o teste chama a
   ferramenta, **Then** o resultado é a linha de status esperada e o endereço consultado é o da
   página do provedor pedido.
2. **Given** uma consulta simulada que nunca responde, **When** o teste chama a ferramenta,
   **Then** o resultado é a linha de tempo esgotado, foram feitas exatamente duas tentativas e o
   teste termina sem esperar o tempo real.
3. **Given** uma consulta simulada que devolve um documento sem o campo de status, **When** o
   teste chama a ferramenta, **Then** o resultado é a linha de formato inesperado e foi feita uma
   única tentativa.

---

### Edge Cases

- A página responde com indicador desconhecido (fora de `none | minor | major | critical`, por
  exemplo `maintenance`): a resposta é aceita e o indicador é mostrado como veio.
- A descrição vinda do provedor tem quebras de linha, espaços sobrando ou é muito longa: o
  resultado continua numa única linha, com espaços normalizados e a descrição truncada em
  200 caracteres.
- A descrição vem vazia: tratada como formato inesperado.
- A página responde com sucesso mas o corpo não é um documento estruturado (por exemplo, uma
  página HTML de manutenção): formato inesperado, sem nova tentativa.
- A primeira tentativa esgota o tempo e a segunda devolve 5xx: o resultado cita o motivo da
  última tentativa (o código 5xx).
- O texto da descrição do provedor é conteúdo externo e pode conter qualquer coisa: ele entra no
  contexto do agente só depois do prefixo `<provedor> está <indicador> - `, normalizado e truncado
  (FR-006), o que limita o espaço para texto que tente se passar por instrução.
- Os dois provedores estão fora ao mesmo tempo: cada chamada é independente; o agente pode
  consultar um e depois o outro.

## Requirements *(mandatory)*

### Functional Requirements

**Ferramenta**

- **FR-001**: O agente DEVE ter a ferramenta `check_provider_status`, ao lado das ferramentas
  atuais e disponível em todas as estratégias (`react`, `plan-and-execute` e as variantes com
  reflexão).
- **FR-002**: A ferramenta DEVE ter um único parâmetro, `provider`, de domínio fechado
  `github | cloudflare`, com padrão `github` e descrição do campo explicando os valores e o
  padrão. Provedor fora do domínio é recusado na validação, sem consulta externa.
- **FR-003**: Cada provedor DEVE corresponder à sua página de status pública, consultada sem
  chave de acesso:
  - `github` → `https://www.githubstatus.com/api/v2/status.json`
  - `cloudflare` → `https://www.cloudflarestatus.com/api/v2/status.json`
- **FR-004**: A descrição da ferramenta DEVE seguir as 6 regras já adotadas nas ferramentas
  (spec 004) e ser orientada a quando usar: suspeita de problema externo, a pergunta "é o nosso
  ou do provedor?", dependência fora do ar (deploy, repositório, CDN, DNS). Também DEVE dizer
  quando não usar: para saber o estado dos serviços internos (use `list_alerts`/`list_services`).

**Resultado**

- **FR-005**: Em caso de sucesso, o resultado DEVE ser uma única linha de texto com o provedor,
  o indicador e a descrição, por exemplo `github está none - All Systems Operational`.
- **FR-006**: O resultado DEVE ter no máximo 300 caracteres, sem quebras de linha; a descrição
  vinda do provedor é normalizada (espaços colapsados) e truncada em 200 caracteres.
- **FR-007**: A resposta do provedor DEVE ser validada antes de virar resultado: ela precisa
  conter um status com indicador e descrição, ambos textos não vazios. Campos extras são
  ignorados.
- **FR-008**: Em caso de falha final, o resultado DEVE ser uma única linha legível, distinguível
  de um sucesso, com o provedor e o motivo, por exemplo
  `não consegui consultar o status de github (tempo esgotado em 5s após 2 tentativas). Responda com base nos alertas internos e avise o plantonista da limitação`. Motivos cobertos: tempo
  esgotado, falha de rede, erro HTTP (com o código) e formato inesperado.
- **FR-009**: A ferramenta NUNCA DEVE interromper a execução do agente por causa da consulta
  externa: toda falha da consulta vira resultado (FR-008).

**Resiliência**

- **FR-010**: Cada tentativa DEVE ser abandonada após 5 segundos sem resposta completa.
- **FR-011**: Falha de rede, tempo esgotado ou erro do servidor (5xx) DEVEM provocar exatamente
  uma nova tentativa, imediata. Erro do cliente (4xx) e formato inesperado NÃO provocam nova
  tentativa.
- **FR-012**: Uma chamada da ferramenta DEVE fazer no máximo 2 consultas ao provedor.

**Testabilidade**

- **FR-013**: A forma de consultar a rede DEVE ser injetável na ferramenta; a composição real
  usa a consulta de rede padrão do runtime, e os testes usam uma consulta simulada.
- **FR-014**: Os testes DEVEM cobrir, sem rede: sucesso (para cada provedor, com o endereço
  certo), tempo esgotado (duas tentativas, linha de erro), resposta inválida (uma tentativa,
  linha de erro), recuperação na segunda tentativa após 5xx e 4xx sem nova tentativa.
- **FR-015**: Os testes de tempo esgotado NÃO DEVEM esperar o tempo real de 5 segundos.

### Key Entities

- **Provedor**: dependência externa monitorada pelo copiloto. Atributos: nome (`github` ou
  `cloudflare`) e endereço da página de status pública.
- **Status do provedor**: estado atual informado pela página de status. Atributos: indicador
  (gravidade: `none`, `minor`, `major`, `critical`, ou outro valor informado pelo provedor) e
  descrição curta em texto livre.
- **Resultado da consulta**: a linha devolvida ao agente; é um status (sucesso) ou um motivo de
  indisponibilidade (falha final).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Diante da pergunta "é problema nosso ou do GitHub/Cloudflare?", o copiloto consulta
  o provedor certo e cita o estado dele na resposta, em pelo menos 9 de 10 execuções de teste
  manual.
- **SC-002**: Com o provedor respondendo, o plantonista tem o status em menos de 5 segundos; no
  pior caso (duas tentativas sem resposta), a ferramenta devolve um resultado em no máximo
  11 segundos.
- **SC-003**: 100% das falhas simuladas (tempo esgotado, rede, 5xx, 4xx, formato inesperado)
  terminam com uma linha de erro legível e com a execução do agente seguindo normalmente.
- **SC-004**: Todo resultado da ferramenta cabe em uma linha de até 300 caracteres.
- **SC-005**: A suíte de testes da ferramenta passa com a rede desligada e leva menos de
  1 segundo.
- **SC-006**: As verificações de tipo e a suíte de testes do projeto continuam verdes.

## Assumptions

- As duas páginas seguem o formato público comum de páginas de status (statuspage.io), em que o
  status atual traz `indicator` e `description`. "Indicador" na descrição original é esse
  `indicator`.
- Diretrizes técnicas do pedido, a honrar no plano: a ferramenta fica junto das demais
  (`src/agents/tools.ts`); o limite de 5s usa o cancelamento por tempo nativo do runtime
  (`AbortSignal.timeout`); a validação da resposta usa a biblioteca de validação do projeto
  (`zod`); a consulta de rede injetável é uma função com a forma de `fetch`.
- O resultado é texto puro, não o objeto `{ error: { code, message } }` das ferramentas da base:
  falha externa não é erro de domínio, e uma linha curta economiza contexto.
- A nova tentativa é imediata (sem espera entre tentativas), para o pior caso ficar perto de 10s.
- Não há cache: cada chamada consulta o provedor de novo. O status muda rápido durante incidentes
  e o volume de chamadas é baixo (uma pergunta de plantonista por vez).
- Só GitHub e Cloudflare nesta feature; outros provedores ficam para depois e entram ampliando o
  domínio de `provider`.
- O componente ("API", "Git operations"...) afetado não é consultado: só o status geral do
  provedor. Detalhe por componente fica fora do escopo.
- A arena e o servidor passam a acessar a internet quando o agente usa esta ferramenta; o bench e
  os testes não (o bench não tem cenário que dependa de provedor externo).
- Não muda HTTP, CLI, store nem domínio: a feature é só uma ferramenta nova do agente.
