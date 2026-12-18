# Contract: a tela

> **Mudado na 020**: o evento `handoff` no "ver raciocínio": [delta](../../020-team-mode/contracts/web-ui.md).

O design segue `.github/instructions/design.instructions.md`. Aqui está o que é próprio desta tela.

## Conversa

- Enter envia, e Shift+Enter quebra a linha. Enter durante a composição de um caractere (acentos, IME) não envia.
- Vazia ou acima de 4000 caracteres, contados sem os espaços das pontas: não envia, e o motivo aparece junto ao campo.
- O campo só é esvaziado no envio. Num erro, a mensagem continua na conversa, com a ação de colocá-la de volta no campo.
- Só vão à API `message` e, se houver, `conversationId`.
- Na espera ou com um cartão pendente, o campo aceita texto, mas não envia, e diz por quê.

## Erros

| Falha | Mensagem | Ação oferecida |
|---|---|---|
| `INVALID_BODY`, `INVALID_QUERY` | os `issues`, cada um com o seu campo | editar a mensagem |
| `PAYLOAD_TOO_LARGE` | mensagem longa demais; o limite é de 4000 caracteres | editar a mensagem |
| `CONVERSATION_NOT_FOUND` | o servidor não conhece mais esta conversa | começar outra com a mesma mensagem |
| `MODEL_UNAVAILABLE` | nenhum modelo respondeu, e a lista do que já foi executado, ou que nada foi | editar a mensagem; ver raciocínio |
| `TIMEOUT` | passou do prazo; ações podem ter sido executadas | ver raciocínio |
| `INTERNAL` | falhou no servidor; ações podem ter sido executadas | ver raciocínio |
| `REQUEST_NOT_FOUND`, ao buscar o raciocínio | este pedido não tem registro, com o id | nenhuma |
| sem resposta | não se sabe se o pedido foi executado; a URL usada; as causas: API fora do ar, origem não liberada em `OPSPILOT_CORS_ORIGINS` (mostra a origem da página) ou acesso à rede local não permitido no navegador | abrir a engrenagem |
| formato inesperado | o endereço respondeu, mas não como o OpsPilot | abrir a engrenagem |
| outro código | a mensagem da API | editar a mensagem |

O `requestId` aparece sempre que houver, com botão de copiar. Nenhuma ação reenvia sem a pessoa enviar de novo; "começar outra com a
mesma mensagem" é um envio explícito.

Ao **negar** uma ação, nenhum desses textos diz que algo pode ter sido executado: diz que a negativa não foi confirmada, e que nada é
executado sem aprovação.

## Cartão de aprovação

| `action` | Título | Dados |
|---|---|---|
| `open_incident` | Abrir incidente | serviço, severidade, título |
| `resolve_incident` | Resolver incidente | id, resumo (ou "sem resumo") |
| outra | Executar `<action>` | todos os `args`, com o nome original |

Um `arg` que a tela não conhece aparece com o nome original: nada do que será executado fica de fora.

| Situação | Texto |
|---|---|
| `pending` | Aprovar e Negar, com o mesmo destaque; o foco não vai para nenhum dos dois |
| `approving`, `denying` | enviando a decisão; botões desabilitados |
| `approved`, `denied` | Aprovada ou Negada, e a hora |
| `unavailable`, 404 | esta aprovação não está mais disponível |
| `unavailable`, 409 | já tinha sido decidida, e qual decisão valeu (`error.decision`), mesmo que seja outra |
| `unavailable`, 400 | a API recusou a decisão, que não valeu; nada foi executado |
| `unconfirmed`, ao aprovar | aprovação enviada, sem confirmação: a ação pode ter sido executada |
| `unconfirmed`, ao negar | negativa enviada, sem confirmação: nada é executado sem aprovação |

`unavailable` e `unconfirmed` mostram também a decisão enviada e a hora.

## Ver raciocínio

Recolhido por padrão. Numa resposta, usa o trace que já veio. Num erro com `requestId`, busca `GET /requests/:id` ao abrir; um pedido
recusado (400, 403, 404, 413 e 422) não oferece, porque não tem registro.

| Evento | Rótulo | Mostra |
|---|---|---|
| `summarize` | Resumo do histórico | mensagens resumidas, texto, tokens ou "desconhecido" |
| `route` | Rota | rota, motivo e quem escolheu: roteador, cliente ou padrão por falha (com o tipo) |
| `fallback` | Troca de modelo | de, para, tipo da falha e tentativas |
| `thought` | Pensamento | texto |
| `action` | Ação | ferramenta e argumentos |
| `observation` | Resultado | ferramenta e dados, ou "Falhou" e o erro |
| `plan` | Plano | passos numerados |
| `critique` | Crítica | texto, veredito ou decisão, e passos restantes, se houver |
| `answer` | Resposta | texto |
| desconhecido | o nome do tipo | os dados, de forma genérica |

Todo evento mostra também a etapa (`node`). Dados estruturados viram listas e tabelas; resultado longo rola no próprio quadro.

## Engrenagem

- URL da API, com "restaurar padrão", e tema: sistema, claro ou escuro.
- URL inválida: erro junto ao campo, e a anterior continua valendo.
- Com uma conversa aberta, trocar a URL pede confirmação no próprio diálogo. Durante uma espera, salvar fica bloqueado, com o motivo.
- Avisos que não impedem salvar:

| Página | API | Aviso |
|---|---|---|
| HTTPS | HTTP em endereço local (`localhost`, `127.0.0.0/8`, `[::1]`) | o navegador pode pedir permissão de acesso à rede local, e alguns, como o Safari, podem bloquear |
| HTTPS | HTTP em outro endereço | o navegador vai bloquear; use HTTPS |
| qualquer | — sem armazenamento | a escolha vale só até fechar a página |
