# Research: Resposta formatada na war room

Testes feitos em 2026-12-17 numa pasta descartável, com `react@19`, `react-markdown@10.1.0` e `remark-gfm@4.0.1` instalados com
`--ignore-scripts` e renderizados por `react-dom/server`.

## R1. Biblioteca: `react-markdown` + `remark-gfm`

- **Decision**: `react-markdown` 10 com `remark-gfm` 4, nas `dependencies` de `web/`.
- **Rationale**: monta elementos do React a partir da árvore do Markdown, sem `dangerouslySetInnerHTML` nem HTML em texto. Assim,
  o que o modelo escreve nunca chega ao DOM como HTML (R2), e cada elemento pode ser trocado por um componente nosso (R3, R4, R5).
  Segue o CommonMark e o dialeto do GitHub (tabelas, riscado, listas de tarefas, links automáticos), que é o que os modelos
  escrevem. Um bloco de código ou uma tabela sem fechamento viram o que der, sem erro (FR-004): uma tabela sem a última barra e um
  bloco de código sem o fecho foram renderizados inteiros.
- **Custo medido**:
  - **Pacotes**: 100 novos, todos do coletivo unified (micromark, mdast, hast), em ESM, sem nenhum script de instalação e com
    `npm audit` sem vulnerabilidades. O workflow já instala com `--ignore-scripts`.
  - **Tamanho**: cerca de 50 kB comprimidos a mais no pacote da tela (esbuild, minificado e com gzip), que hoje tem 101 kB de JS
    comprimido. A tela é carregada uma vez por sessão, e a resposta pode levar até 180 s; o peso não pesa no uso.
  - **Tempo**: uma tabela de 50 linhas com negrito e código renderizou em 8 ms (SC-005 pede menos de 1 s).
- **Alternatives considered**:
  - **`marked` (19 kB comprimidos, um pacote, sem dependências)**: gera HTML em texto. Exigiria `dangerouslySetInnerHTML` com um
    sanitizador (outra dependência, crítica para a segurança) ou um tradutor próprio dos tokens para React, que seria código nosso
    de segurança para manter: entidades, links automáticos, tabelas e aninhamento. A economia de 30 kB não paga isso.
  - **`markdown-it` + DOMPurify**: o mesmo problema do HTML em texto, com dois pacotes.
  - **Parser próprio para um subconjunto**: as tabelas e listas aninhadas do GFM têm casos de borda demais; erro aqui vira texto
    cru ou, pior, conteúdo perdido.
  - **Carregar a biblioteca sob demanda** (`import()` na primeira resposta): economiza 50 kB na abertura, mas a primeira resposta
    pode chegar com a rede local bloqueada ou o servidor da tela fora do ar; não vale a falha nova.

## R2. HTML do modelo: texto literal, sem `skipHtml` nem `rehype-raw`

- **Decision**: o padrão da biblioteca, sem `rehype-raw` e sem `skipHtml`.
- **Rationale**: no padrão, HTML em linha e em bloco aparece escapado, como texto: `<script>alert(1)</script>`,
  `<img src=x onerror=...>`, `<iframe>` e `<div onclick=...>` foram renderizados como `&lt;script&gt;...`, sem elemento nenhum.
  Com `skipHtml`, o HTML some e o texto entre as marcas fica, o que esconde conteúdo do plantonista (`alert(1)` apareceria solto)
  e contraria FR-005. `rehype-raw` interpretaria o HTML: proibido.
- **Alternatives considered**: `skipHtml` (descartado acima); remover o HTML antes de passar à biblioteca (desnecessário e
  apagaria conteúdo).

## R3. Links: só `http` e `https`, sem destino vira texto

- **Decision**: `urlTransform` próprio que devolve a URL só quando ela começa com `http://` ou `https://` (sem diferenciar
  maiúsculas) e `undefined` nos demais casos; o componente de link renderiza `<a href target="_blank" rel="noopener noreferrer">`
  quando há destino e um `<span>` com o mesmo texto quando não há.
- **Rationale**: o `defaultUrlTransform` da biblioteca aceita também `mailto:`, `irc:`, `xmpp:` e URLs relativas; a spec pede só
  `http`/`https` (FR-006). Uma URL relativa apontaria para a própria tela no Pages. Medido: com um transform que devolve vazio, a
  biblioteca ainda gera `<a href="">`, que recarrega a página ao clicar; por isso o componente troca o link sem destino por
  `<span>`. `noopener` impede a página aberta de controlar a tela, e `noreferrer` não envia de onde veio o clique (FR-007). Links
  automáticos (`<https://...>` e `www.x.com`) viram `https://` e `http://` pelo GFM e passam pela mesma regra.
- **Alternatives considered**: abrir na mesma aba (o plantonista perderia a conversa, que só existe na memória da página).

## R4. Imagens: o texto alternativo, como texto

- **Decision**: o componente de imagem renderiza o texto alternativo num `<span>`; nenhum `<img>`.
- **Rationale**: medido: mesmo com o transform de URLs, uma imagem `https:` gera `<img src>` e, no React 19, um
  `<link rel="preload" as="image">` no documento. Os dois fariam requisição a um endereço escolhido pelo modelo, que pode carregar
  dados na URL (FR-008, FR-009). Trocar o componente evita os dois. `disallowedElements: ["img"]` sem `unwrapDisallowed` perderia
  o texto alternativo.

## R5. Títulos: todos viram `h2` pequeno

- **Decision**: `h1` a `h6` da resposta viram `<h2 class="answer-heading">`, em `--text-body` e `--weight-strong`.
- **Rationale**: a página tem um `h1` ("War room"); os testes rodam o axe com todas as regras, inclusive `heading-order`, que acusa
  saltos de nível (de `h1` para `h3`). Mapear os níveis 1:1 daria um segundo `h1` ou saltos, conforme o modelo escreve. Com todos em
  `h2`, nenhum salto é possível, e o leitor de tela ainda navega por títulos. O tamanho de corpo cumpre FR-011 e a regra de formato
  pede no máximo um nível pequeno (R8).
- **Alternatives considered**: deslocar os níveis (`#` → `h2`, `##` → `h3`): um modelo que começa por `###` produziria `h4` depois
  do `h1`. Títulos como parágrafos em negrito: perde a navegação por títulos.

## R6. Quebras de linha: `white-space: pre-line` nos parágrafos

- **Decision**: `white-space: pre-line` só em `p` dentro da resposta; nenhum plugin a mais.
- **Rationale**: no Markdown, uma quebra simples dentro do parágrafo vira espaço (medido: `linha1\nlinha2` em um só `<p>` com o
  `\n` no texto). Hoje a tela preserva essas quebras, e respostas sem Markdown precisam continuar iguais (FR-003). `pre-line`
  mostra o `\n` e junta os espaços repetidos. Fica só no `p`: em listas e tabelas, a biblioteca põe `\n` entre os elementos, que
  apareceriam como linhas em branco.
- **Alternatives considered**: `remark-breaks` (outra dependência para o mesmo efeito); manter `pre-wrap` no contêiner (as linhas
  em branco acima).

## R7. Tabelas e código: rolam dentro da própria caixa

- **Decision**: tabela envolvida por um `<div class="answer-scroll" tabindex="0" role="group">`, com `aria-label` "Tabela: " e os
  cabeçalhos (o padrão do `DataView`; `region` seria um marco, e tabelas iguais repetiriam o nome), e
  `overflow-x: auto`; `pre` com `overflow-x: auto` e `tabindex="0"`. `font-variant-numeric: tabular-nums` nas células.
- **Rationale**: o guia permite rolagem horizontal só em tabelas, código e trace, dentro do próprio contêiner (FR-012). Uma área
  que rola precisa ser alcançável pelo teclado (`scrollable-region-focusable` do axe), e um grupo com foco precisa de nome. O
  alinhamento por coluna do GFM vem como `style="text-align:right"` da própria biblioteca e é mantido: é conteúdo, não estilo da
  tela.
- **Alternatives considered**: quebrar o conteúdo das células (tabelas de alertas ficariam ilegíveis a 320px).

## R8. Regra de formato nas instruções do agente

- **Decision**: uma linha nova em `OPS_RULES` (`src/agents/prompts.ts`), depois da ordem por urgência: "Formate a resposta em
  Markdown simples: alertas e incidentes em lista ou tabela, com a severidade por extenso e rotulada (severidade: critical), sem
  confundir com o tier do serviço; no máximo títulos de um nível; sem HTML e sem imagens." Com teste do texto em
  `src/agents/prompts.test.ts`.
- **Rationale**: `OPS_RULES` entra em todas as rotas do `/chat` (react, reflexão e cada prompt do plan-and-execute), como a regra de
  ordem. É texto que já vai no prompt, contado em `splitContext` como instrução; a regra não muda nenhuma fonte de contexto. A
  arena e os benches recebem a mesma regra, o que só muda o estilo do texto que eles imprimem; nenhum bench confere a forma do texto
  (os acertos são conferidos no store).
- **Alternatives considered**: instrução só no prompt final do plan-and-execute (as outras rotas ficariam sem); pós-processar o
  texto no servidor (a spec diz que o servidor não muda o texto).

## R9. Onde a formatação mora

- **Decision**: um componente `Answer` (`web/src/components/Answer.tsx`) é o único lugar que importa `react-markdown`; `Conversation`
  o usa só na entrada `assistant`. As regras de URL ficam numa função pura (`safeHref`) no mesmo arquivo, testada à parte. O CSS vai
  em `app.css`, com os tokens existentes; nenhum token novo.
- **Rationale**: um ponto só para revisar a segurança. O trace ("ver raciocínio") e a mensagem do usuário não passam por ele
  (FR-002).
