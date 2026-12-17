# Research: Publicação da war room no Pages

Medições e consultas de 2026-12-17.

## R1. Ações e versões

**Decision**: as quatro ações oficiais, fixadas pelo SHA do commit, com a versão num comentário:

| Ação | Versão | SHA |
|---|---|---|
| `actions/checkout` | v7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| `actions/setup-node` | v7.2.0 | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` |
| `actions/upload-pages-artifact` | v5.0.1 | `184611a949513b20f61dfa428290541c8711cfdf` |
| `actions/deploy-pages` | v5.0.1 | `368f82528645a54fb793d4d04e342629a3f51346` |

**Rationale**: versões das páginas de releases, e SHAs conferidos com `git ls-remote` em cada tag. O job de publicação recebe
`id-token: write`; uma tag móvel trocada por outro código herdaria essa permissão, e o SHA não muda. Nenhuma das notas das
majors atuais muda permissões. Os exemplos do README das próprias ações ainda citam `upload-pages-artifact@v3` e `deploy-pages@v4`,
versões antigas.

**Alternatives considered**: tag de major (`@v5`): legível, mas móvel; o fluxo inicial do GitHub para "Static HTML", que dá
`pages: write` e `id-token: write` ao workflow inteiro (contra o FR-013).

## R2. Permissões por job e sem `configure-pages`

**Decision**: `permissions: {}` no topo do workflow. O job `build` recebe só `contents: read`; o job `deploy` recebe só
`pages: write` e `id-token: write`. A ação `actions/configure-pages` não é usada.

**Rationale**:

- O README do `deploy-pages` pede, no mínimo, `pages: write` e `id-token: write` no job que publica. A exigência de `actions: read`
  existiu só na v4.0.0 e saiu na v4.0.1.
- Declarar permissões num job zera as que ele não lista. O `deploy` não faz checkout, então não precisa de `contents: read`.
- O `upload-pages-artifact` envia pelo token de runtime das Actions, que não depende de `permissions`. O `build` não ganha nada além
  de ler o repositório (FR-013).
- O `configure-pages` consulta a API do Pages, o que exigiria `pages: read` no `build`, para devolver o caminho publicado. O nome do
  repositório (`github.event.repository.name`) dá o mesmo caminho num site de projeto (R4) sem permissão nenhuma. Se o Pages não
  estiver ativado com a fonte "GitHub Actions", o `deploy-pages` falha no passo de publicar, como diz a US4.

**Alternatives considered**: o fluxo inicial do GitHub (`configure-pages` e as três permissões no workflow todo).

## R3. Instalação no Linux

**Decision**: `npm ci --ignore-scripts` na raiz, com o npm que acompanha o Node 22 do `setup-node`, e cache do npm pelo
`package-lock.json`.

**Rationale**:

- Localmente, o npm 12 bloqueia os scripts de instalação de `onnxruntime-node` e `protobufjs`, e tudo funciona. O npm 10, que vem
  com o Node 22 no runner, os rodaria: `--ignore-scripts` reproduz o ambiente local.
- A tela não precisa deles. O teste de contrato é o único que importa `src/`, e, medido com um bundle do esbuild, os pacotes que
  ele carrega são só `zod` e `@langchain/core` (tipo), além de módulos do Node. Nada de `@huggingface/transformers` nem do onnx.
- O lockfile já traz os binários de Linux x64 de que a tela precisa: `@esbuild/linux-x64` (tsx), `@rolldown/binding-linux-x64-gnu`
  e `lightningcss-linux-x64-gnu` (Vite), `@typescript/typescript-linux-x64` (tsc 7).
- Medido: `npm@10.9.11 ci --ignore-scripts --dry-run --os=linux --cpu=x64 --libc=glibc` aceita o lockfile gerado pelo npm 12
  (337 pacotes). A execução real em Linux só é conferida na primeira execução do workflow ([quickstart](./quickstart.md) §2).
- **Conferido em 2026-12-17** (execução `50028307514`, commit `ae1a179`): no `ubuntu-latest`, `npm ci --ignore-scripts`, tipos,
  168 testes da tela, geração e conferência passaram; o job `build` levou 35 s e o `deploy`, 10 s. Do push à tela no ar: cerca de
  1,5 minuto.

**Alternatives considered**: `npm ci -w web` sozinho (o teste de contrato e o tsx vêm da raiz); instalar o npm 12 no runner (um
passo a mais sem ganho medido); um contêiner local para conferir antes (o Docker não estava no ar nesta máquina).

## R4. Caminho publicado e a checagem antes de publicar

**Decision**: depois de gerar a tela, `npm run check-pages -w web -- dist /<repositório>/` confere o pacote antes do envio
([check-pages.md](./contracts/check-pages.md)). O caminho esperado vem de `github.event.repository.name`.

**Rationale**:

- O GitHub serve um site de projeto em `https://<dono>.github.io/<repositório>/`. Num repositório `ops-pilot`, a tela gerada com
  `/opspilot/` carregaria o HTML e nenhum script ou estilo. A checagem pega isso antes de publicar e cita os dois caminhos (FR-010).
- Ela lê o resultado real da geração, e não o `vite.config.ts`: o que importa é o que será servido. O `index.html` gerado hoje
  referencia `/opspilot/favicon.svg`, `/opspilot/assets/index-*.js` e `/opspilot/assets/index-*.css`, e mais nada.
- A mesma checagem recusa mapa de fontes (`.map`), que exporia o código-fonte (FR-004), e referência a arquivo que não existe no
  pacote (FR-005).
- A lógica é uma função pura com teste em `web/src/publish/`, rodada pelos testes da tela; a borda só lê os arquivos e sai com 1.

**Alternatives considered**: tornar o `base` do Vite uma variável do ambiente (muda o contrato da 017, e a tela local passaria a
depender de como é gerada); `grep` no workflow (sem teste e sem a mensagem com os dois caminhos).

## R5. Quando roda, e o que impede de publicar

**Decision**: `on: push` na `main` e `workflow_dispatch`. O job `deploy` só roda com `github.ref == 'refs/heads/main'` e usa o
ambiente `github-pages`.

**Rationale**:

- Sem `pull_request`, mudança proposta não dispara nada; um fork que ative o próprio Pages publica no endereço do dono do fork.
- A execução manual em outra branch verifica e gera, mas não publica. O ambiente `github-pages`, criado pelo GitHub ao escolher a
  fonte "GitHub Actions", só aceita a branch padrão: é a segunda barreira.
- Sem filtro de pastas, como a spec decide: o teste de contrato da tela depende dos schemas do servidor.
- A `url` do ambiente vem de `steps.deployment.outputs.page_url`, e o GitHub a mostra no resumo da execução (FR-007).

## R6. Execuções ao mesmo tempo

**Decision**: `concurrency: { group: pages, cancel-in-progress: false }` no workflow.

**Rationale**: o GitHub mantém uma execução em andamento e uma na fila por grupo; uma nova na fila substitui a que esperava, e a em
andamento termina. No fim, fica no ar a mais recente, e nenhuma publicação é cortada no meio (FR-006). Uma publicação cortada pode
deixar a implantação do Pages pendente até expirar.

**Alternatives considered**: `cancel-in-progress: true` (corta publicações); concorrência só no job `deploy` (as verificações
correriam em paralelo, mas uma execução antiga poderia publicar depois de uma nova).

## R7. Prazos e versão do Node

**Decision**: `timeout-minutes: 10` no `build` e `5` no `deploy`; `node-version: 22` no `setup-node`.

**Rationale**: localmente, a geração leva menos de 1 s e os testes da tela, segundos; a instalação no runner, com cache, leva cerca
de um minuto. Os prazos param uma execução travada antes de passar dos 10 minutos do SC-001 por muito. O Node 22 é o da
constituição; um `engines` no `package.json` mudaria a instalação local, fora do escopo.

## R8. README e numeração

**Decision**: README novo na raiz, curto, com o que o `CLAUDE.md` não diz a quem chega de fora: endereço publicado, como ativar,
como usar com a API local ([readme.md](./contracts/readme.md)). A lista de comandos continua só no `CLAUDE.md`. As menções a "018"
como a feature de aprovação passam a "a feature de aprovação" (FR-019).

**Rationale**: duas listas de comandos divergiriam. A origem a liberar é o ponto que mais confunde: o navegador manda
`https://<dono>.github.io`, sem `/opspilot/`, e `OPSPILOT_CORS_ORIGINS` compara origens exatas (017, `cors.md`).
