# Contrato: conferência do pacote antes de publicar

Comando: `npm run check-pages -w web -- <pasta> <caminho>`, por exemplo `npm run check-pages -w web -- dist /opspilot/`. Decisão em
[research.md](../research.md) R4.

## Entrada

- `<pasta>`: a saída da geração (`dist`, relativa a `web/`).
- `<caminho>`: o caminho em que o Pages vai servir a tela, com barra no início e no fim. No workflow, `/<repositório>/`.
- Fora disso (argumento a menos, caminho sem as barras): sai com 2 e o uso correto.

## Regras

A lógica é uma função pura (`web/src/publish/check-pages.ts`) que recebe a lista de arquivos do pacote, o conteúdo do `index.html` e
o caminho, e devolve a lista de problemas. A borda (`web/src/publish/run-check-pages.ts`) só lê a pasta e imprime.

| Regra | Problema reportado |
|---|---|
| existe `index.html` na raiz do pacote | `index.html ausente` |
| toda referência `src` ou `href` do `index.html` que começa com `/` começa com `<caminho>` | `a tela foi gerada para <prefixo>, mas será servida em <caminho>` (uma linha só, com os dois caminhos) |
| todo arquivo referenciado sob `<caminho>` existe no pacote | `<arquivo> referenciado e ausente` |
| nenhum arquivo termina em `.map` | `mapa de fontes no pacote: <arquivo>` |
| pelo menos uma referência local | `nenhum recurso referenciado: o index.html não é o da tela` |

Referências absolutas com esquema (`https://…`) e âncoras (`#…`) são ignoradas.

## Saída

- Sem problemas: sai com 0 e imprime `pacote pronto para <caminho> (<n> arquivos)`.
- Com problemas: sai com 1 e imprime um problema por linha no stderr.
- Pasta inexistente (a geração não rodou): sai com 1 e `pasta ausente: <pasta> (rode antes npm run build -w web)`.
