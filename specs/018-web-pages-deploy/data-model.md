# Data Model: Publicação da war room no Pages

Sem dados persistidos pelo projeto: nada muda nas tabelas, nos stores nem nos contratos HTTP. As entidades abaixo são do GitHub e do
pacote gerado.

## Execução de publicação

Uma rodada do workflow ([workflow.md](./contracts/workflow.md)).

| Campo | Origem | Regra |
|---|---|---|
| gatilho | `push` na `main` ou `workflow_dispatch` | outros eventos não criam execução |
| ref | `github.ref` | só `refs/heads/main` chega ao `deploy` |
| caminho esperado | `/${{ github.event.repository.name }}/` | precisa ser o da geração (`/opspilot/`) |
| desfecho | verificada, publicada ou falha no passo X | |

```text
na fila ──> verificando ──> gerando ──> conferindo ──> enviada ──> publicando ──> publicada
   │             │              │            │             │             │
   └ cancelada   └─────────── falha (nada muda no ar) ─────┘             └ falha (nada muda no ar)
     (outra mais nova entrou na fila)                     enviada ──> fim, sem publicar (ref ≠ main)
```

## Pacote publicado

O conteúdo de `web/dist` depois da geração, enviado como artefato do Pages.

| Regra | Onde é garantida |
|---|---|
| tem `index.html` na raiz, e toda referência local começa com o caminho esperado e existe | `check-pages` |
| nenhum `.map` | `check-pages` |
| nenhum arquivo oculto (`.env` e afins) | `upload-pages-artifact`, padrão `include-hidden-files: false` |
| nada fora da geração da tela | `path: web/dist`, que o git ignora (`dist`) e só a geração cria |
| substitui o anterior inteiro | Pages |

## Endereço publicado

`https://<dono>.github.io/opspilot/`. A **origem** é `https://<dono>.github.io`: é ela, sem caminho, que entra em
`OPSPILOT_CORS_ORIGINS` (017, `contracts/cors.md`).
