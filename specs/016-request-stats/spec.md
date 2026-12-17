# Feature Specification: Estatísticas dos pedidos

**Feature Branch**: `016-request-stats` | **Created**: 2026-12-15 | **Status**: Implementada

**Input**: "Crie GET /stats?since=24h sobre requests: total, erros, tokens, custo (:free=0), p50/p95, por rota e modelo"

## User Story (P1)

Quem opera o copiloto quer ver, numa consulta, como ele se comportou nas últimas horas: quantos pedidos, quantos falharam, quanto
consumiram, quanto custaram e quanto demoraram, no total, por rota e por modelo.

**Independent Test**: gravar registros conhecidos, dentro e fora da janela, e comparar a resposta com a conta feita à mão.

1. **Given** pedidos na janela, **When** consulto `GET /stats?since=24h`, **Then** recebo os números do total, de cada rota e de cada
   modelo, sem os pedidos mais antigos.
2. **Given** nenhum pedido na janela, **Then** recebo zeros, e `null` nos tempos.
3. **Given** um `since` inválido, **Then** recebo 400 com o formato aceito.

## Requirements

- **FR-001**: a janela vai de `since` atrás até agora: um inteiro seguido de `m`, `h` ou `d`. Sem `since`, `24h`.
- **FR-002**: só contam os pedidos com registro (015). Os recusados (400, 404, 413 e 422) não têm.
- **FR-003**: erro é o pedido que terminou em 500, 503 ou 504. O cliente que saiu e a resposta parcial não são erros.
- **FR-004**: o custo é 0 se todos os modelos do pedido forem gratuitos (final `:free`, ou `openrouter/free`). Nos demais casos ele é
  desconhecido: o registro não tem os tokens de saída nem os preços.
- **FR-005**: o que não se sabe nunca aparece como zero: as somas trazem só o conhecido, e `unknown` diz quantos pedidos ficaram fora.
- **FR-006**: p50 e p95 são do tempo total do pedido, só entre os que receberam resposta.
- **FR-007**: a consulta não chama o modelo, não grava nada e não devolve texto de conversa nem `userId`.

## Assumptions

- Os tokens são os de entrada das métricas da resposta. O resumo do histórico e o aprendizado ficam de fora deles, como no `/chat`.
- Um pedido que trocou de modelo conta em `byModel` no que respondeu por último, e o seu custo considera os dois.
- Sem autenticação, como o `/chat`.
- A base não ganha colunas, só um índice: quem já tem uma base não precisa fazer nada.
