# Feature Specification: Publicação da war room no Pages

**Feature Branch**: `018-web-pages-deploy`

**Created**: 2026-12-17

**Status**: Draft

**Input**: User description: "Deploy do web/ no Pages via Actions: upload-pages-artifact + deploy-pages, permissions, README (atualizar)"

## Contexto

A 017 entregou a war room pronta para ser servida sob `/opspilot/` e deixou a hospedagem de fora. Esta feature publica a tela
automaticamente a cada mudança na branch principal, só quando ela passa pelas verificações, e documenta no README como ativar a
publicação e como usar a tela publicada com a API rodando na máquina do plantonista.

A API continua local: nada do servidor é publicado.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A tela no ar a cada mudança na branch principal (Priority: P1)

Quando uma mudança chega à branch principal, a tela é gerada e publicada sem nenhum passo manual. O plantonista abre o endereço
público e encontra a versão mais recente.

**Why this priority**: É o pedido. Sem isso, cada pessoa precisa clonar o repositório e subir a tela na própria máquina.

**Independent Test**: Levar uma mudança visível da tela à branch principal, esperar a execução terminar e abrir o endereço
publicado: a mudança aparece, e recarregar não deixa nenhum recurso ausente.

**Acceptance Scenarios**:

1. **Given** a publicação ativada no repositório, **When** uma mudança chega à branch principal, **Then** a tela é gerada e
   publicada sem intervenção, e a execução mostra o endereço publicado.
2. **Given** a tela publicada, **When** o endereço é aberto ou recarregado, **Then** ela carrega sob `/opspilot/` sem nenhum
   recurso ausente.
3. **Given** duas mudanças seguidas na branch principal, **When** as execuções terminam, **Then** fica no ar a versão da mais
   recente, e uma publicação em andamento nunca é interrompida no meio.
4. **Given** uma mudança proposta (pull request), inclusive de um fork, **Then** nada é publicado por causa dela.

---

### User Story 2 - Nada quebrado vai ao ar (Priority: P1)

Antes de publicar, a tela passa pelas mesmas verificações que o projeto exige: tipos, testes e geração. Se alguma falha, a
publicação não acontece, e a versão anterior continua no ar.

**Why this priority**: A tela é a porta do plantão. Uma versão quebrada no ar é pior do que uma versão antiga.

**Independent Test**: Levar à branch principal uma mudança que quebra um teste da tela: a execução falha antes de publicar, aponta
a verificação que falhou, e o endereço continua servindo a versão anterior.

**Acceptance Scenarios**:

1. **Given** uma mudança que quebra os tipos, um teste ou a geração da tela, **When** ela chega à branch principal, **Then** a
   execução falha, nada é publicado, e o endereço continua servindo a versão anterior.
2. **Given** uma falha, **Then** a execução aponta qual verificação falhou, sem que seja preciso reproduzir na máquina.
3. **Given** o caminho publicado diferente de `/opspilot/` (repositório com outro nome), **When** a execução roda, **Then** ela
   falha antes de publicar, com uma mensagem que cita os dois caminhos, em vez de publicar uma tela sem estilos e sem scripts.

---

### User Story 3 - Usar a tela publicada com a API local (Priority: P2)

O plantonista abre a tela publicada, aponta a engrenagem para a API que roda na própria máquina e conversa com o copiloto. O README
diz exatamente o que configurar para isso funcionar.

**Why this priority**: A tela publicada só tem valor se alcançar uma API. A 017 já previu esse uso (origens permitidas e o aviso da
engrenagem), mas ninguém sabe o que configurar sem ler a spec dela.

**Independent Test**: Seguindo só o README, numa máquina com a API no ar, liberar a origem publicada, abrir a tela publicada,
conceder a permissão de rede local pedida pelo navegador e receber uma resposta do copiloto.

**Acceptance Scenarios**:

1. **Given** a API no ar com a origem publicada liberada, **When** o plantonista envia uma mensagem pela tela publicada e concede a
   permissão de rede local, **Then** recebe a resposta do copiloto.
2. **Given** a origem publicada não liberada na API, **When** ele envia uma mensagem, **Then** a tela mostra o erro sem resposta já
   existente, e o README explica qual origem liberar e por que ela não leva o caminho `/opspilot/`.
3. **Given** um navegador que bloqueia o endereço local a partir de uma página publicada, **Then** o README diz isso e indica rodar
   a tela localmente como alternativa.

---

### User Story 4 - Ativar e operar a publicação (Priority: P3)

Quem mantém o repositório ativa a publicação uma vez, pode publicar de novo à mão sem precisar de uma mudança e sabe onde ver o
resultado de cada execução.

**Why this priority**: É feito uma vez, e sem ele as histórias anteriores não começam; mas é curto e só precisa estar documentado.

**Independent Test**: Num repositório novo, seguir só a seção do README para ativar a publicação e disparar uma execução manual: a
tela fica no ar.

**Acceptance Scenarios**:

1. **Given** um repositório onde a publicação nunca foi ativada, **When** o mantenedor segue o README, **Then** a primeira execução
   publica a tela.
2. **Given** a publicação ativada, **When** o mantenedor dispara uma execução manual na branch principal, **Then** a tela é gerada,
   verificada e publicada como numa mudança.
3. **Given** a publicação não ativada nas configurações do repositório, **When** uma execução roda, **Then** ela falha no passo de
   publicar com o motivo visível, e o README tem esse caso.

---

### Edge Cases

- **Mudança só no servidor**: a tela é verificada e publicada de novo. O teste de contrato da tela lê os schemas do servidor, e uma
  mudança neles pode quebrá-la sem tocar em `web/`.
- **Duas execuções ao mesmo tempo**: uma publicação nunca é interrompida no meio. A que estava esperando pode ser descartada se
  houver outra mais recente.
- **Execução manual em outra branch**: não publica.
- **Arquivo com segredo no repositório local**: o `.env` nunca é versionado, e a geração da tela não lê variáveis de ambiente do
  servidor. O que é publicado é só o resultado da geração da tela.
- **Fork com a publicação ativada**: o repositório do fork publica no endereço do próprio dono, nunca no do repositório original.
- **Dependências do servidor no ambiente de execução**: a instalação é única para o servidor e a tela, e o servidor tem dependências
  nativas que só foram verificadas no macOS. A instalação precisa funcionar no ambiente da execução, ou a publicação nem começa.
- **Recarregar a tela publicada**: é uma página sem rotas, então qualquer recarga cai no mesmo documento.

## Requirements *(mandatory)*

### Functional Requirements

**Publicação**

- **FR-001**: A tela MUST ser gerada e publicada automaticamente a cada mudança que chega à branch principal, sem passo manual.
- **FR-002**: O mantenedor MUST poder disparar uma publicação manual da branch principal, sem precisar de uma mudança.
- **FR-003**: Mudanças propostas (pull requests, inclusive de forks) e outras branches MUST NOT publicar.
- **FR-004**: O conteúdo publicado MUST ser só o resultado da geração da tela: nenhum código-fonte, código do servidor, base de
  dados, `.env` ou arquivo de configuração local.
- **FR-005**: A tela publicada MUST carregar e recarregar sob `/opspilot/` sem nenhum recurso ausente (FR-019 e SC-008 da 017).
- **FR-006**: Duas publicações MUST NOT correr ao mesmo tempo, e uma publicação em andamento MUST NOT ser interrompida. Ao final,
  fica no ar a versão da mudança mais recente.
- **FR-007**: A execução MUST mostrar o endereço publicado.

**Verificações antes de publicar**

- **FR-008**: Antes de publicar, a execução MUST checar os tipos, rodar os testes e gerar a tela. Qualquer falha MUST impedir a
  publicação, e a versão anterior MUST continuar no ar.
- **FR-009**: Os testes da tela MUST rodar como em `npm test -w web`, inclusive o teste de contrato com o servidor, sem rede e sem
  nenhum segredo.
- **FR-010**: A execução MUST falhar antes de publicar, com uma mensagem que cite os dois caminhos, quando o caminho em que a tela
  será servida não for o `/opspilot/` com que ela é gerada.
- **FR-011**: A execução MUST usar a mesma versão de Node do projeto (22) e instalar as dependências exatamente como travadas no
  repositório.

**Permissões**

- **FR-012**: A execução MUST receber só as permissões de ler o repositório, publicar páginas e provar a própria identidade à
  hospedagem para publicar. Nenhuma outra permissão de escrita.
- **FR-013**: A permissão de publicar MUST valer só para o passo de publicação; os passos que instalam, verificam e geram a tela
  MUST NOT poder publicar.
- **FR-014**: A execução MUST NOT usar nenhum segredo do repositório, nem a chave do OpenRouter.

**Documentação**

- **FR-015**: O README MUST existir na raiz e dizer, para quem chega ao repositório: o que é o projeto, o endereço da tela
  publicada, como rodar o servidor e a tela localmente (remetendo ao `CLAUDE.md` para a lista completa de comandos) e como rodar os
  testes.
- **FR-016**: O README MUST ter uma seção de publicação: como ativar a publicação no repositório na primeira vez, quando ela roda,
  como disparar uma manual, onde ver o resultado, o que acontece quando uma verificação falha e por que o repositório precisa se
  chamar `opspilot` (ou o caminho da tela precisa mudar junto).
- **FR-017**: O README MUST explicar como usar a tela publicada com a API local: a origem a liberar em `OPSPILOT_CORS_ORIGINS` (o
  endereço sem o caminho `/opspilot/`), a URL da API na engrenagem, a permissão de rede local pedida pelo Chrome e o bloqueio do
  Safari, com a tela local como alternativa.
- **FR-018**: O `CLAUDE.md` MUST registrar a publicação (comando, ambiente e a regra das permissões mínimas).
- **FR-019**: As referências que hoje prometem a aprovação "na 018" (no `CLAUDE.md`, nas specs da 017 e nos comentários e nomes
  de testes da tela) MUST passar a falar da feature de aprovação, sem número, porque este número passa a ser desta feature.

### Key Entities

- **Execução de publicação**: uma rodada disparada por uma mudança na branch principal ou à mão. Tem as verificações, a geração e a
  publicação, nessa ordem; termina publicada ou falha, com o passo que falhou.
- **Pacote publicado**: o resultado da geração da tela, a única coisa que vai ao ar. Substitui o anterior inteiro.
- **Endereço publicado**: o endereço público da tela, terminado em `/opspilot/`. A origem dele (sem o caminho) é a que a API
  precisa liberar.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Em até 10 minutos depois de uma mudança chegar à branch principal, a versão nova está no ar, sem nenhum passo manual.
- **SC-002**: Aberta e recarregada no endereço publicado, a tela carrega sem nenhum recurso ausente, nos temas claro e escuro.
- **SC-003**: Nenhuma mudança que falha em tipos, testes ou geração chega ao ar; em todos os casos, a versão anterior continua
  servida.
- **SC-004**: O pacote publicado tem zero arquivos fora do resultado da geração da tela, e a execução não usa nenhum segredo.
- **SC-005**: Uma pessoa que nunca viu o projeto, seguindo só o README, ativa a publicação num repositório novo e conversa com o
  copiloto pela tela publicada, com a API local, em até 15 minutos.
- **SC-006**: Nenhuma mudança proposta (pull request) publica.

## Assumptions

- **Restrições dadas no pedido**: hospedagem no GitHub Pages, publicação pelo GitHub Actions com as ações oficiais de envio do
  pacote (`upload-pages-artifact`) e de publicação (`deploy-pages`), permissões declaradas e README atualizado. Como não há README
  na raiz, ele é criado.
- **Nome do repositório**: o GitHub publica um repositório de projeto em `https://<dono>.github.io/<repositório>/`. A tela é
  gerada para `/opspilot/` (017), então o repositório no GitHub se chama `opspilot`. A pasta local se chama `ops-pilot`, o que não
  importa. Se o repositório tiver outro nome, a execução falha (FR-010) em vez de publicar uma tela quebrada.
- **Sem domínio próprio**: o endereço é o padrão do GitHub Pages. Domínio próprio fica fora.
- **Repositório**: ainda não tem remoto nem commits. Ativar o Pages exige repositório público ou um plano que permita Pages em
  repositório privado. Ativar a fonte de publicação "GitHub Actions" nas configurações é um passo manual, feito uma vez, e fica
  documentado.
- **Quando publica**: a cada mudança na branch principal, sem filtrar por pasta. Filtrar só `web/` deixaria passar uma mudança nos
  schemas do servidor que quebra o teste de contrato da tela.
- **Verificações**: as da tela (tipos, testes e geração). Os testes do servidor e uma integração contínua para ele ficam para
  outra feature; o teste de contrato da tela já cobre o que o servidor expõe a ela.
- **Instalação**: única, na raiz, como no projeto. O servidor tem dependências nativas (`onnxruntime-node`) cujos scripts de
  instalação o npm bloqueia, e o Linux não foi verificado. O plano confirma que a instalação funciona no ambiente da execução.
- **A API não é publicada**: ela continua na máquina do plantonista. A tela publicada é HTTPS e a API local é HTTP; o comportamento
  dos navegadores nesse caso foi medido na 017 (research R5) e só é documentado aqui.
- **Mapa de fontes**: não é publicado (a geração atual não o produz), para o pacote não expor o código-fonte.
- **Numeração**: o `CLAUDE.md` e a 017 chamavam a aprovação de "a 018". Este número fica com a publicação, e a aprovação recebe o
  próximo número livre quando for especificada (FR-019).
- **Dependências**: a tela da 017 (`web/`, base `/opspilot/`) e a lista de origens da API (`OPSPILOT_CORS_ORIGINS`, 017).
