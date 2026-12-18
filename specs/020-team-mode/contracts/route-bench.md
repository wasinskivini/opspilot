# Contract: `npm run route-bench` com a rota `team` (delta)

Altera [013/route-bench.md](../../013-unified-graph/contracts/route-bench.md). O resto continua valendo.

- **Gasta cota**: 13 chamadas ao OpenRouter (eram 10).
- Mensagens de referência:

  | Rota esperada | Mensagens | Exemplo |
  |---|---|---|
  | `react` | 4 | sem mudança |
  | `plan-and-execute` | 3 | sem mudança |
  | `reflection` | 3 | sem mudança |
  | `team` | 3 | "o checkout está instável: veja o que está acontecendo e abra o que for preciso" |

  As outras duas de `team`: "descubra por que o auth está alertando e, se for nosso, abra um incidente; se for do GitHub, só
  me avise" e "veja se os incidentes abertos ainda têm alerta disparando e resolva os que não têm mais".
- Meta (`GOAL`): 11 rotas corretas em 13 (SC-005, ≥ 80%). Falhas do roteador continuam à parte e nunca contam como acerto.
- O quadro final mostra `rotas corretas  N/13  11`.
