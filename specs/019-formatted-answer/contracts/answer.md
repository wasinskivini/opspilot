# Contrato: resposta formatada (`Answer`)

`<Answer text={string} />`, em `web/src/components/Answer.tsx`. Único lugar da tela que interpreta Markdown. Usado só na entrada do
copiloto (`Conversation`, `kind: "assistant"`), completa ou parcial.

## Markdown → elemento

Dialeto: CommonMark com as extensões do GitHub (tabelas, riscado, listas de tarefas, links automáticos).

| Markdown | Elemento | Observação |
|---|---|---|
| parágrafo | `p` | `white-space: pre-line`: uma quebra simples continua quebra (R6) |
| `**x**`, `*x*`, `~~x~~` | `strong`, `em`, `del` | |
| `- x`, `1. x`, aninhadas | `ul`, `ol`, `li` | lista de tarefas: caixa só de leitura, com nome ("feito" ou "a fazer"), que o axe exige |
| tabela | `div.answer-scroll[role=group][tabindex=0] > table`, com `aria-label` "Tabela: " e os cabeçalhos | `thead` com `th`; algarismos de largura fixa; alinhamento da coluna mantido. `group`, como o `DataView`: `region` seria um marco, e duas tabelas iguais repetiriam o nome |
| `` `x` `` | `code` | fonte de código, fundo de superfície |
| bloco de código | `pre[tabindex=0] > code` | rola na horizontal; sem realce de sintaxe |
| `> x` | `blockquote` | |
| `#` a `######` | `h2.answer-heading` | sempre `h2`, em `--text-body` e `--weight-strong` (R5) |
| `---` | `hr` | |
| `[x](url)`, `<url>`, `www.x` | ver Segurança | |
| `![alt](url)` | `span` com o `alt` | nenhuma imagem (R4) |
| HTML em linha ou em bloco | texto literal | sem `rehype-raw`, sem `skipHtml` (R2) |

Markdown incompleto (tabela, bloco de código ou ênfase sem fechamento) é renderizado como a biblioteca o entende, sem exceção e
sem perder texto.

## Segurança

- `safeHref(url: string): string | undefined`: devolve `url` só quando ela começa com `http://` ou `https://` (sem diferenciar
  maiúsculas); senão, `undefined`. Usada como `urlTransform` em todo atributo de URL.
- Link com destino: `<a href target="_blank" rel="noopener noreferrer">` com o texto e a indicação, só para leitores de tela, de que
  abre em outra aba.
- Link sem destino (`javascript:`, `data:`, `vbscript:`, `file:`, `mailto:`, relativo, âncora): `<span>` com o texto.
- Nenhum `dangerouslySetInnerHTML` e nenhum plugin que interprete HTML na tela.

## Estilo (`app.css`, só tokens existentes)

- Contêiner `.answer`: espaçamento entre blocos com `gap` (`--space-2` dentro de listas, `--space-3` entre blocos); texto corrido com
  `max-width: 70ch`; tabelas e código na largura da área.
- `code`, `pre`: `--font-code`, fundo `--color-bg`, borda `--color-divider`.
- Tabela: bordas `--color-divider`, cabeçalho em `--weight-strong`, células com `--space-2`, `tabular-nums`.
- A tabela não se espreme: cabeçalhos e células curtas numa linha; célula com mais de 32 caracteres
  (`td.answer-cell-long`) quebra entre palavras, com no mínimo `24ch`; o que passar da caixa rola dentro dela.
- Link: `--color-accent`, sublinhado (não só cor), foco visível como o resto da tela.
- `blockquote`: borda à esquerda `--color-border`, texto `--color-text-muted`.

## Respostas de referência (API falsa)

| Mensagem contém | Resposta |
|---|---|
| `formatação` | título, parágrafo com quebra simples, negrito, itálico, código, lista aninhada, tabela de alertas com 4 colunas, bloco de código, citação, link `https` |
| `conteúdo hostil` | as amostras de SC-002: `<script>`, `<img onerror>`, `<iframe>`, `<style>`, `<div onclick>`, imagem em Markdown, links `javascript:`, `data:`, `vbscript:`, relativo |

As demais respostas da API falsa continuam como estão.

## Testes (`Answer.test.tsx`)

- Cada linha da tabela de mapeamento.
- Resposta sem Markdown: mesmo texto e mesmas quebras de antes.
- Amostras hostis: nenhum `script`, `img`, `iframe`, `style`, `link` nem atributo `on*` no DOM; o HTML aparece como texto; todo `a`
  tem `href` `http(s)`, `target` e `rel`.
- `safeHref` com cada esquema permitido e recusado, inclusive maiúsculas e espaços.
- Markdown incompleto: nenhum texto perdido.
- axe sem violações, com uma tabela e um bloco de código, nos temas claro e escuro.
