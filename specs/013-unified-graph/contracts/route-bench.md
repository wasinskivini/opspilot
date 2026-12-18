# Contract: `npm run route-bench`

> **Mudado na 020**: 13 mensagens (3 com `team`) e meta 11: [delta](../../020-team-mode/contracts/route-bench.md).

Mede o roteador com o modelo real (SC-005). **Gasta cota**: 10 chamadas ao OpenRouter. Não abre nem grava `OPSPILOT_DB` e não
executa estratégias nem ferramentas.

```text
npm run route-bench
```

Sem argumentos. Qualquer argumento, ou ambiente inválido: mensagem no stderr e código 2.

## O que faz

1. Para cada uma das 10 mensagens de referência, monta o contexto com `buildContext` (sem conversa nem fatos) e chama o
   `createRouter` de produção, com `ROUTES` e o prazo de 10 s.
2. Espera 3,5 s entre as chamadas, como os outros benches.

| Rota esperada | Mensagens | Exemplo |
|---|---|---|
| `react` | 4 | "quais alertas estão disparando?" |
| `plan-and-execute` | 3 | "abra um incidente sev2 para cada alerta crítico e me diga o runbook de cada um" |
| `reflection` | 3 | "confirme quantos incidentes estão abertos agora e quais serviços eles afetam" |

## Saída

No stdout: cada mensagem com a rota esperada, a escolhida, o motivo e o tempo; e o quadro final:

```text
medida               resultado  meta  falhas  situação
rotas corretas       9/10       8     0       ok
```

Falhas são as rotas `fallback` (erro, prazo ou saída inválida): aparecem à parte e não contam como acerto. Código 0 se a meta
for atingida, 1 se não.

## Casos de teste

Com modelo falso: todas certas; abaixo da meta; falha contada à parte; o conjunto tem 10 mensagens, com 4, 3 e 3 por rota.
