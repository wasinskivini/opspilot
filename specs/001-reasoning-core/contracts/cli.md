# Contract: CLI (arena e seed)

## `npm run arena -- [flags] ["pergunta"]`

| Flag | Valores | Padrão |
|---|---|---|
| `--strategies` | lista separada por vírgula de `react`, `plan-and-execute` | todas |
| `--max-iterations` | inteiro ≥ 1 | `10` |
| `--store` | `json` \| `memory` \| `mysql` | `json` |
| posicional | pergunta em linguagem natural | `"Quais alertas estão disparando agora?"` |

Cada estratégia parte do mesmo estado inicial (FR-022):
- `json` (`data/db.json`): o conteúdo do arquivo no início da arena é restaurado antes de cada
  estratégia; o que a última gravar fica no arquivo. Sem o arquivo: exit `2` pedindo `npm run seed`.
- `memory`: um store novo por estratégia, nada é gravado.
- `mysql`: `reset()` antes de cada uma.

### Saída (stdout)

```text
pergunta: Quais alertas estão disparando agora?
store: json (data/db.json) | max-iterations: 10

=== react ===
[01] thought     | Vou listar os alertas disparando.
[02] action      | list_alerts {"status":"firing"}
[03] observation | list_alerts → {"alerts":[{"id":"ALT-001",…}]}
[04] answer      | Há 3 alertas disparando: ALT-001 (checkout-api, critical), …
metrics | llmCalls=2 latencyMs=1830 stoppedBy=answer

=== plan-and-execute ===
[01] plan        | 1) Listar alertas disparando 2) Resumir por severidade
…
metrics | llmCalls=5 latencyMs=4120 stoppedBy=answer

=== resumo ===
strategy          llmCalls  latencyMs  stoppedBy
react                    2       1830  answer
plan-and-execute         5       4120  answer
```

Regras de formatação (funções puras em `src/agents/trace.ts`, cobertas por teste):
- Uma linha por evento, numerada com 2 dígitos e com o tipo alinhado em 11 colunas.
- `action`: nome da ferramenta + args em JSON compacto.
- `observation`: `tool → resultado` (ou `tool → ERRO: msg`), truncado em 200 caracteres com `…`.
- `plan`: passos numerados `1) … 2) …`.
- `critique`: `decisão: texto (restam N passos)`, com a decisão `seguir`/`ajustar`/`encerrar`.

### Exit codes

| Código | Quando |
|---|---|
| `0` | todas as estratégias terminaram (`answer` ou `iteration-limit`) |
| `1` | ao menos uma estratégia terminou com `stoppedBy: "error"` (as demais rodam mesmo assim) |
| `2` | flags inválidas ou configuração ausente/inválida, antes de qualquer chamada ao modelo; a mensagem lista os valores válidos e nunca exibe segredos |

## `npm run seed -- [--store json|mysql]`

Leva a base ao estado do seed primário (`data/seed.json`: 5 serviços, 6 alertas, 0 incidentes).
É idempotente. Padrão `json`: grava `data/db.json`. Com `--store mysql`: recria as tabelas.

| Exit code | Quando |
|---|---|
| `0` | seed aplicado; imprime `seed ok: 5 services, 6 alerts (3 firing, 3 resolved)` e `base: <arquivo ou MySQL>` |
| `2` | flag inválida, variáveis `DB_*` ausentes/inválidas ou banco inacessível (mensagem sem credenciais) |

## Variáveis de ambiente

| Variável | Uso | Obrigatória |
|---|---|---|
| `OPENROUTER_API_KEY` | chave do OpenRouter | arena |
| `OPENROUTER_MODEL` | id `provedor/modelo` do OpenRouter (precisa suportar tool calling) | não: vazio usa `openai/gpt-4o-mini` |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | conexão MySQL | só com `--store mysql` |
