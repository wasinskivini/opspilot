# Contrato: workflow de publicação

Arquivo: `.github/workflows/deploy.yml`. Decisões em [research.md](../research.md) R1 a R7.

## Gatilhos

| Evento | Verifica e gera | Publica |
|---|---|---|
| `push` na `main` | sim | sim |
| `workflow_dispatch` na `main` | sim | sim |
| `workflow_dispatch` em outra branch | sim | não (o job `deploy` é pulado) |
| `push` em outra branch, `pull_request`, fork | não roda | não |

## Nível do workflow

```yaml
permissions: {}
concurrency:
  group: pages
  cancel-in-progress: false
```

## Job `build`

- `runs-on: ubuntu-latest`, `timeout-minutes: 10`, `permissions: { contents: read }`.
- Passos, nesta ordem; a primeira falha encerra a execução, e nada é publicado:

| Passo | O quê |
|---|---|
| checkout | `actions/checkout@<sha> # v7.0.1`, com `persist-credentials: false` |
| Node | `actions/setup-node@<sha> # v7.2.0`, `node-version: 22`, `cache: npm` |
| instalar | `npm ci --ignore-scripts` (na raiz) |
| tipos | `npm run typecheck -w web` |
| testes | `npm test -w web` |
| gerar | `npm run build -w web` |
| conferir | `npm run check-pages -w web -- dist "/$REPOSITORIO/"`, com `REPOSITORIO` no `env` do passo vindo de `github.event.repository.name` ([check-pages.md](./check-pages.md)) |
| enviar | `actions/upload-pages-artifact@<sha> # v5.0.1`, `path: web/dist` (sem arquivos ocultos, o padrão) |

- Nenhum passo recebe `secrets.*` nem variável de ambiente do projeto (FR-014).

## Job `deploy`

- `needs: build`, `if: github.ref == 'refs/heads/main'`, `runs-on: ubuntu-latest`, `timeout-minutes: 5`.
- `permissions: { pages: write, id-token: write }`, e nenhuma outra.
- `environment: { name: github-pages, url: ${{ steps.deployment.outputs.page_url }} }`.
- Um passo só: `actions/deploy-pages@<sha> # v5.0.1`, com `id: deployment`.

## Desfechos

| Situação | Resultado da execução | No ar |
|---|---|---|
| tudo passa | sucesso; o resumo mostra o endereço | a versão nova |
| tipos, testes, geração ou conferência falham | falha no passo correspondente | a anterior |
| repositório com outro nome | falha em "conferir", citando `/opspilot/` e o caminho esperado | a anterior |
| Pages não ativado, ou fonte diferente de "GitHub Actions" | falha em `deploy-pages` | nada muda |
| nova execução enquanto outra publica | a nova espera; uma que já esperava é cancelada | a mais recente, ao final |
