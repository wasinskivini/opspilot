---
applyTo: "web/**"
description: "Design da interface web do ops-pilot: hierarquia, espaçamento, estados vazios e de erro, dark mode e acessibilidade."
---

# Design da interface web

Quem usa a tela está de plantão, muitas vezes de madrugada e com pressa. Ela precisa responder, nesta ordem: o que está quebrado, qual a gravidade, o que fazer agora.

Textos da interface em pt-BR, com `<html lang="pt-BR">`. Cor, espaço e tipografia vêm de tokens (CSS custom properties) definidos num único arquivo; componente não usa valor solto.

## Hierarquia

- Um `h1` por tela e uma ação primária por região. As demais ações são secundárias ou links.
- Ordene por urgência: `firing` antes de `resolved`, `open` antes de `resolved`; depois `critical`, `high`, `medium`, `low`; depois o mais recente.
- Destaque com tamanho, peso e posição antes de recorrer à cor. Cor saturada fica reservada para severidade, erro e ação primária.
- Tamanhos de texto: `0.875`, `1`, `1.25`, `1.5` e `2rem`. Pesos: 400 e 600. Corpo em `1rem`, com altura de linha 1.5 e no máximo 70 caracteres por linha.
- Números comparáveis (tokens, custo, duração) usam `font-variant-numeric: tabular-nums`, com alinhamento à direita em tabelas.
- Detalhe técnico (trace, métricas, ids) fica recolhido ou em segundo plano. A resposta do agente vem primeiro.
- Severidade e tier de serviço têm valores em comum (`critical`, `high`): o rótulo sempre diz qual dos dois é.

## Espaçamento

Escala com base em 4px. `margin`, `padding` e `gap` só usam estes tokens:

| Token | Valor | Uso típico |
|---|---|---|
| `--space-1` | `0.25rem` | ícone e texto |
| `--space-2` | `0.5rem` | itens do mesmo grupo |
| `--space-3` | `0.75rem` | interior de botão e campo |
| `--space-4` | `1rem` | interior de cartão, campos de formulário |
| `--space-6` | `1.5rem` | entre cartões |
| `--space-8` | `2rem` | entre seções |
| `--space-12` | `3rem` | entre blocos da página |
| `--space-16` | `4rem` | margens de página em tela larga |

- O espaço dentro de um grupo é sempre menor que o espaço entre grupos.
- Entre irmãos, use `gap` no contêiner, não margem no filho.
- Falta um valor? Use o vizinho da escala; não crie um intermediário. Bordas e contorno de foco ficam fora da escala.

## Estados

Toda região que busca dados trata quatro estados: carregando, vazio, erro e com dados. Vazio nunca aparece antes de a resposta chegar, e erro nunca se disfarça de vazio.

### Carregando

- `POST /chat` responde de uma vez, sem streaming, e pode levar até 180 s. Mostre que está em andamento e há quanto tempo, e bloqueie só o reenvio, não a tela.
- Ao atualizar dados já exibidos, mantenha-os na tela e indique a atualização.

### Vazio

Diga o que aconteceu e qual o próximo passo. Diferencie os casos:

- **Primeiro uso** (conversa nova): explique o que dá para pedir e ofereça de 2 a 3 exemplos clicáveis.
- **Boa notícia** (nenhum alerta `firing`): afirme isso em texto, com o horário da consulta.
- **Filtro ou período sem resultado** (`/stats` com `total: 0`): cite o filtro ativo e ofereça ampliá-lo.
- **Valor desconhecido** (`null`): mostre "desconhecido", nunca `0`. Em `/stats`, informe também quantos pedidos ficaram fora da soma (`unknown`).

### Erro

A mensagem diz o que falhou, o que continua valendo e o que fazer. Fica perto da origem, não some sozinha e preserva o texto digitado. Decida pelo `error.code`, nunca pelo texto de `error.message`.

| Situação | O que mostrar |
|---|---|
| `INVALID_BODY`, `INVALID_QUERY` | cada item de `issues` junto ao campo do seu `path`; `path` vazio vale para o formulário inteiro |
| `PAYLOAD_TOO_LARGE` | que a mensagem é longa demais (o limite é de 4000 caracteres) |
| `CONVERSATION_NOT_FOUND` | ação para começar outra conversa com a mesma mensagem |
| `REQUEST_NOT_FOUND` | que o pedido não existe, com o id consultado |
| `MODEL_UNAVAILABLE` | que nenhum modelo respondeu e as ferramentas já executadas (`toolsExecuted`) |
| `TIMEOUT`, `INTERNAL` | que a execução parou e o caminho para ver o que ela chegou a fazer (`GET /requests/:id`) |
| Sem resposta (rede) | que o servidor não respondeu e que não se sabe se o pedido foi executado |
| 200 com `stoppedBy` diferente de `answer` | a resposta, marcada como parcial |

- **Nunca reenvie `POST /chat` automaticamente.** O agente pode já ter aberto ou resolvido um incidente, e isso não é desfeito quando o pedido falha. Quem decide repetir é a pessoa, depois de ver o que foi executado.
- Erro do `/chat` mostra o `requestId`, com botão de copiar.
- Nunca mostre stack trace nem JSON cru como mensagem.

## Dark mode

- Siga `prefers-color-scheme` por padrão. A escolha manual fica em `data-theme="light|dark"` no `<html>`, é lembrada e se aplica antes da primeira pintura, sem piscar.
- Declare `color-scheme` em cada tema, para campos e barras de rolagem acompanharem.
- Componentes usam só tokens semânticos: `--color-bg`, `--color-surface`, `--color-text`, `--color-text-muted`, `--color-border`, `--color-accent`, `--color-focus`, `--color-danger`, `--color-success` e `--color-severity-{critical,high,medium,low}`. Só o arquivo de tokens tem valores de cor e conhece o tema.
- O tema escuro tem valores próprios, não a inversão do claro: superfícies elevadas ficam mais claras, e as cores de severidade são ajustadas para manter o contraste.
- Todo token novo nasce com valor nos dois temas.

## Acessibilidade

Meta: WCAG 2.2 nível AA, nos dois temas.

- **Contraste**: 4.5:1 para texto; 3:1 para texto grande, ícones informativos, bordas de campo e foco.
- **Cor nunca é o único sinal**: severidade e status sempre têm texto, com ícone opcional.
- **HTML nativo primeiro**: `button`, `a`, `label`, `table`, `dialog`, `details`. ARIA só quando o HTML não resolve. Nada de `div` clicável.
- **Teclado**: tudo funciona sem mouse, na ordem visual. O foco é sempre visível (`:focus-visible`) e não fica encoberto por cabeçalho fixo. Ao fechar um diálogo, o foco volta a quem o abriu.
- **Formulários**: todo campo tem `label` visível; placeholder não substitui. O erro é ligado ao campo com `aria-describedby` e `aria-invalid`.
- **Anúncios**: resposta do agente em região `role="log"`; erro que surge após uma ação, em `role="alert"`. O contador de tempo da espera não é anunciado a cada segundo.
- **Alvos de toque**: no mínimo 24×24px; 44×44px nas ações principais.
- **Zoom e largura**: sem perda de conteúdo a 200% nem a 320px de largura. Só tabelas, código e trace podem rolar na horizontal, dentro do próprio contêiner.
- **Movimento**: respeite `prefers-reduced-motion`. Nada pisca para chamar atenção, nem alerta `critical`.
- **Horários**: `<time datetime>` com o valor ISO. Se o texto for relativo ("há 5 min"), o horário absoluto também fica acessível.

## Antes de concluir

Confira e diga o que não foi verificado:

1. Os quatro estados de cada região alterada, com cada erro que ela pode receber.
2. Os temas claro e escuro.
3. O fluxo inteiro só com o teclado.
4. 320px de largura e zoom de 200%.
