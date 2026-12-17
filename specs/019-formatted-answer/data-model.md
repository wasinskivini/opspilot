# Data Model: Resposta formatada na war room

Nenhuma tabela, store, schema ou contrato HTTP muda. As entidades abaixo são as da tela.

## Resposta do copiloto

| Campo | Origem | Regra |
|---|---|---|
| `text` | `answer` do `ChatResponse`, já validado pelos schemas da tela | tratado como Markdown não confiável; nunca alterado |
| `partial` | `stoppedBy` diferente de `answer` | só acrescenta o aviso acima; a formatação é a mesma |

A mensagem do usuário (`kind: "user"`) e os eventos do trace não são respostas: continuam como texto.

## Elemento formatado

O resultado de renderizar `text`. O mapeamento de cada construção do Markdown para o elemento está em
[contracts/answer.md](./contracts/answer.md). Invariantes:

- Nenhum elemento vem de HTML escrito pelo modelo; esse HTML é texto.
- Todo `<a>` tem `href` que começa com `http://` ou `https://`, `target="_blank"` e `rel="noopener noreferrer"`.
- Nenhum `<img>`, `<iframe>`, `<script>`, `<style>` nem `<link>` é criado.
- Títulos são sempre `h2`.
- Todo `<table>` está dentro de um grupo rolável com foco e nome; todo `<pre>` é rolável e tem foco.

## Regra de formato

Uma linha de `OPS_RULES` (`src/agents/prompts.ts`), depois da ordem por urgência (R8). Cita: Markdown simples, lista ou tabela
para alertas e incidentes, severidade por extenso e rotulada, títulos de um nível no máximo, sem HTML e sem imagens.
