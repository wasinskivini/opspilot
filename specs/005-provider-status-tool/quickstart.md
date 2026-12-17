# Quickstart: Status de provedores externos

Roteiro de validação da feature. Formatos: [contracts/tools.md](./contracts/tools.md); estruturas:
[data-model.md](./data-model.md).

## Pré-requisitos

- Node 22, `npm install` feito.
- Para os passos 3 e 4: `.env` com `OPENROUTER_API_KEY` (ver `.env.example`) e acesso à internet.

## 1. Gates (sem rede)

```sh
npm run typecheck
npm test
```

Esperado: tudo verde. Em `src/agents/tools.test.ts`:

- `createTools` expõe **7** ferramentas, incluindo `check_provider_status`;
- `check_provider_status` passa nas 6 regras (`provider` é `z.enum`, tem `.describe`, a
  descrição tem "Use quando" e "Não use … (use list_alerts)");
- os casos de [provider-status.test.ts](../../src/agents/provider-status.test.ts) passam:
  sucesso para cada provedor (URL certa), timeout (2 tentativas), resposta inválida
  (1 tentativa), 5xx → sucesso na 2ª, 4xx sem repetir, normalização/corte em uma linha.

Para conferir que não há rede: rode `npm test` com o Wi-Fi desligado; o resultado é o mesmo, e
os testes da ferramenta levam menos de 1s (SC-005).

## 2. Páginas reais (opcional, com rede)

```sh
curl -s https://www.githubstatus.com/api/v2/status.json
curl -s https://www.cloudflarestatus.com/api/v2/status.json
```

Esperado: JSON com `status.indicator` e `status.description` (research R1).

## 3. Copiloto via HTTP

```sh
npm run dev
# em outro terminal
curl -s localhost:3000/chat -H 'content-type: application/json' \
  -d '{"message":"O deploy travou. O problema é nosso ou do GitHub?"}'
```

Esperado: o `trace` traz uma ação `check_provider_status` com `{"provider":"github"}` e uma
observação de uma linha (`github está <indicador> - <descrição>`); a resposta final cita o estado do
GitHub (US1, cenário 5).

Repita com `"A CDN parece fora, é a Cloudflare?"`: ação com `{"provider":"cloudflare"}`.

## 4. Arena (SC-001, manual)

```sh
npm run arena -- --strategies react,plan-and-execute "É problema nosso ou da Cloudflare?"
```

Esperado: as duas estratégias consultam `check_provider_status` com `cloudflare`. Repetir 10
vezes alternando GitHub/Cloudflare; meta: provedor certo citado em ≥ 9 de 10.

## 5. Falha real (opcional)

Desligue a rede e repita o passo 3: a observação vira
`não consegui consultar o status de github (falha de rede após 2 tentativas). …` (ou tempo esgotado), e o agente
segue respondendo sem erro HTTP 500 (US2). (A chamada ao LLM também precisa de rede; use um
bloqueio só dos domínios de status, por exemplo no `/etc/hosts`, para isolar o caso.)
