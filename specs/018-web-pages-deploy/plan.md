# Implementation Plan: Publicação da war room no Pages

**Branch**: `018-web-pages-deploy` | **Date**: 2026-12-17 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/018-web-pages-deploy/spec.md`

## Summary

Um workflow do GitHub Actions (`.github/workflows/pages.yml`) com dois jobs. O `build`, só com leitura do repositório, instala tudo
com `npm ci --ignore-scripts`, checa os tipos, roda os testes e gera a tela, confere o pacote e o envia com `upload-pages-artifact`.
O `deploy`, só na `main` e só com `pages: write` e `id-token: write`, publica com `deploy-pages`. Uma checagem nova
(`check-pages`, função pura com teste em `web/src/publish/`) falha antes de publicar se a tela foi gerada para outro caminho que não o
do repositório, se faltar um arquivo referenciado ou se houver mapa de fontes. O README é criado, e o `CLAUDE.md` passa a registrar
a publicação e a falar da aprovação sem o número 018.

## Technical Context

**Language/Version**: TypeScript ESM (`strict`), Node 22 LTS; YAML do GitHub Actions

**Primary Dependencies**: `actions/checkout` v7.0.1, `actions/setup-node` v7.2.0, `actions/upload-pages-artifact` v5.0.1,
`actions/deploy-pages` v5.0.1, todas fixadas por SHA ([research.md](./research.md) R1). Nenhuma dependência npm nova.

**Storage**: N/A (nenhuma tabela, store ou contrato HTTP muda)

**Testing**: `node:test` via tsx, em `web/src/publish/check-pages.test.ts`, rodado por `npm test -w web`. O workflow é conferido
pelo [quickstart](./quickstart.md), porque só roda no GitHub.

**Target Platform**: runner `ubuntu-latest` do GitHub Actions; GitHub Pages (site de projeto em `https://<dono>.github.io/opspilot/`)

**Project Type**: web app (servidor em `src/`, tela em `web/`); esta feature só toca a publicação da tela

**Performance Goals**: versão nova no ar em até 10 minutos depois do push (SC-001)

**Constraints**: permissões mínimas por job, sem segredos; uma publicação por vez, nunca interrompida; caminho `/opspilot/` fixo
(017); instalação no Linux nunca executada antes (R3)

**Scale/Scope**: 1 workflow, 1 checagem com teste, 1 script no `web/package.json`, README novo, `CLAUDE.md` e menções a "018"

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Princípio | Situação |
|---|---|
| I. Agent-First | Não se aplica: nenhuma capacidade operacional nova; é a publicação da tela. |
| II. Camadas | `web/` fica fora das camadas (CLAUDE.md). A checagem fica em `web/src/publish/` e não importa `src/`. O workflow não toca o servidor. |
| III. Validação na fronteira | A entrada da checagem são argumentos de linha de comando, validados com zod na borda (`run-check-pages.ts`): pasta e caminho com barras no início e no fim. |
| IV. Erros como classes | A checagem devolve problemas como dados; a borda os traduz em saída 1 e linhas no stderr. Argumento inválido vira saída 2. |
| V. Test-First | `check-pages.test.ts` nasce antes da função, com os casos de [check-pages.md](./contracts/check-pages.md). |
| VI. Funções puras | A regra é pura (lista de arquivos, HTML e caminho → problemas); só a borda lê o disco. |
| VII. Sem secrets | O workflow não usa `secrets.*`, não cria `.env`, e o envio exclui arquivos ocultos. O README não traz chaves. |
| Stack | Node 22, `node:test` + tsx, zod. Sem bibliotecas novas. |
| Quality gates | `npm run typecheck` e `npm test` verdes; o workflow roda as partes da tela deles antes de publicar. |
| `git push` com aprovação manual | O push que dispara a primeira execução é pedido ao usuário, nunca feito sem aprovação. |

Sem violações. **Re-check pós-design**: igual; o design não acrescentou camada, dependência nem segredo.

## Project Structure

### Documentation (this feature)

```text
specs/018-web-pages-deploy/
├── plan.md
├── research.md          # R1 ações e SHAs; R2 permissões; R3 instalação no Linux; R4 checagem; R5–R8
├── data-model.md        # execução, pacote, endereço
├── quickstart.md
├── contracts/
│   ├── workflow.md      # gatilhos, jobs, permissões, desfechos
│   ├── check-pages.md   # regras e saída da conferência do pacote
│   └── readme.md        # seções do README
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
.github/workflows/
└── pages.yml                      # novo: build (contents: read) → deploy (pages: write, id-token: write)

web/
├── package.json                   # script "check-pages": "tsx src/publish/run-check-pages.ts"
└── src/publish/
    ├── check-pages.ts             # novo: função pura (arquivos, index.html, caminho → problemas)
    ├── check-pages.test.ts        # novo
    └── run-check-pages.ts         # novo: borda (argv com zod, lê a pasta, saída 0/1/2)

README.md                          # novo
CLAUDE.md                          # publicação; aprovação sem o número 018
web/src/api/schemas.ts             # comentários: "a feature de aprovação"
web/src/api/contract.test.ts       # nome do teste: idem
specs/017-war-room-web/            # menções à aprovação como "018" (FR-019)
```

**Structure Decision**: a checagem é código da tela (só lê o que a geração da tela produz), então fica em `web/src/`, onde o
`typecheck -w web` e o `npm test -w web` já a cobrem, e roda pelo tsx, como `fake-api`. O workflow fica em `.github/workflows/`,
ao lado das `instructions/` já existentes.

## Riscos

- **Primeira instalação em Linux** (R3): só a primeira execução no GitHub confirma. O lockfile foi aceito pelo npm 10 para
  `linux/x64/glibc`, e a tela não carrega dependências nativas do servidor; se falhar, o `build` falha antes de publicar.
- **Nome do repositório**: com outro nome que não `opspilot`, a execução falha em "conferir" por desenho (FR-010).
- **Ambiente `github-pages`**: criado pelo GitHub ao escolher a fonte "GitHub Actions", com a branch padrão como única permitida.
  Se a regra do ambiente for mudada à mão, a condição `if` do `deploy` continua barrando outras branches.

## Complexity Tracking

Sem violações a justificar.
