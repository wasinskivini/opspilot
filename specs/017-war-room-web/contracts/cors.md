# Contract: origens permitidas

Vale para todas as rotas, atuais e futuras.

## `OPSPILOT_CORS_ORIGINS`

Só do servidor HTTP. Lista separada por vírgulas; espaços em volta são ignorados. Vazia: `http://localhost:5173`.

```text
OPSPILOT_CORS_ORIGINS=http://localhost:5173,https://exemplo.github.io
```

Cada item é uma origem exata: protocolo, host e porta, sem caminho nem barra final. Qualquer outro valor impede a subida (código 2),
com o nome da variável e a posição do item na lista, sem mostrar o valor, como nas demais variáveis. `*` e `null` são recusados:
não há como liberar todas. Com a variável preenchida, o padrão não é somado.

## Respostas

| Pedido | Resposta |
|---|---|
| sem `Origin` | a de hoje, com `Vary: Origin` |
| `Origin` na lista | a de hoje, inclusive erros, com `Access-Control-Allow-Origin: <origem>`, `Access-Control-Expose-Headers: X-Request-Id` e `Connection: close` |
| `Origin` fora da lista | 403, sem cabeçalhos CORS; nada é executado nem lido do corpo |
| verificação prévia, origem na lista | 204, com `Access-Control-Allow-Methods: GET, POST`, `Access-Control-Allow-Headers: Content-Type`, `Access-Control-Max-Age: 600` e `Connection: close` |
| verificação prévia, outra origem | 204, sem cabeçalhos CORS |

```json
{ "requestId": "0b9c…", "error": { "code": "ORIGIN_NOT_ALLOWED", "message": "Origem não permitida." } }
```

- `requestId` só no `/chat`, como nos demais erros.
- `Access-Control-Allow-Credentials` nunca é enviado.

## Garantias

1. Um navegador numa origem fora da lista não executa o copiloto, nem com o domínio apontado para a máquina local.
2. A verificação prévia não aparece no log, no registro nem em `/stats`.
3. O 403 do `/chat` aparece no log como `rejected`, com o código e sem a origem. Não tem registro, como 400, 404, 413 e 422.
4. Clientes sem `Origin` recebem os mesmos status e corpos.
5. Uma conexão que cai não faz o navegador repetir um `POST` sozinho: nenhuma conexão é reaproveitada ([research](../research.md), R10).
   Vale para a ligação direta; atrás de um proxy, quem decide sobre a conexão com o navegador é o proxy.

**Limite**: um `GET` feito por um domínio apontado para a máquina local não leva `Origin` e continua atendido, como hoje
([research](../research.md), R4).
