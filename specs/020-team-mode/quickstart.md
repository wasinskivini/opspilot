# Quickstart: Modo equipe

Roteiro para conferir a feature de ponta a ponta. Contratos em [contracts/](./contracts/), tipos em
[data-model.md](./data-model.md).

## 1. Sem rede e sem custo

```bash
npm run typecheck
npm test
```

Esperado: verde. Os testes da equipe (`src/team/*.test.ts`) cobrem os 12 casos de [contracts/team.md](./contracts/team.md),
com modelo falso; os da tela cobrem o `handoff` no "ver raciocínio" e o contrato com o servidor.

## 2. A tela com a API falsa (sem modelo)

```bash
npm run fake-api -w web        # terminal 1
npm run web                    # terminal 2, com a URL da API em 127.0.0.1:3001 na engrenagem
```

Mande `raciocínio completo` e abra "ver raciocínio": as passagens aparecem como "Passagem", com o destino e a instrução, e a
de encerramento como "encerramento". `evento novo` continua mostrando um evento desconhecido (agora `votação`).

## 3. Com o modelo real (gasta cota)

Precisa do `.env` preenchido. Uma execução típica da equipe custa de 10 a 12 chamadas; o pior caso, cerca de 40.

```bash
npm run seed
npm run dev
```

Noutro terminal, forçando a rota (sem chamada ao roteador):

```bash
curl -s 127.0.0.1:3000/chat -H 'content-type: application/json' \
  -d '{"message":"o checkout está instável: veja o que está acontecendo e abra o que for preciso","strategy":"team"}' \
  | jq '{strategy, stoppedBy, calls: .metrics.llmCalls, passagens: [.trace[] | select(.type=="handoff") | {turn, to}]}'
```

Esperado: `strategy: "team"`, as passagens em ordem (analista antes de planejador, planejador antes de executor) e no máximo
8. Para conferir o que mudou na base: `list_incidents` pelo servidor MCP, ou outra pergunta ao `/chat`.

Sem `strategy`, a mesma mensagem deve ir para `team` pelo roteador (o evento `route` traz `source: "router"`).

## 4. Roteador (gasta 13 chamadas)

```bash
npm run route-bench
```

Esperado: pelo menos 11 de 13 rotas certas, e as 10 mensagens antigas sem regressão.
