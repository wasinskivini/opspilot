# Contract: arena com reflexão (delta sobre a 001)

Base: [001 contracts/cli.md](../../001-reasoning-core/contracts/cli.md). Só o que muda:

## `--strategies`

| Valor | Estratégia |
|---|---|
| `react` | ReAct (001) |
| `plan-and-execute` | plan-and-execute (001) |
| `reflect:react` | ReAct com reflexão |
| `reflect:plan-and-execute` | plan-and-execute com reflexão |

O padrão continua "todas", agora as quatro, nessa ordem. Um valor desconhecido (ex.:
`reflect:foo`) sai com exit `2` antes de chamar o modelo, listando os quatro nomes. Cada
estratégia refletida parte do mesmo estado inicial dos dados, como as demais (FR-022 da 001).

## Saída por estratégia

O trace segue as regras da 001, mais:

```text
[05] answer      | Há 2 alertas disparando: ALT-001 e ALT-002.
[06] critique    | reprovada: As observações mostram 3 alertas firing; falta o ALT-003 (auth).
[07] answer      | Há 3 alertas disparando: ALT-001, ALT-002 e ALT-003.
[08] critique    | aprovada: A resposta bate com as observações.
metrics | llmCalls=5 latencyMs=6120 stoppedBy=answer approved=yes regenerations=1
```

- `critique` com `verdict`: `aprovada|reprovada: feedback`, sem "(restam N passos)".
- A linha `metrics` ganha `approved=yes|no|-` e `regenerations=N` só nas estratégias refletidas
  (`-` = não avaliada).

## Resumo

Quando pelo menos uma estratégia refletida rodou, a tabela ganha duas colunas:

```text
strategy       llmCalls  latencyMs  stoppedBy  approved  regenerations
react                 2       1830  answer            -              -
reflect:react         3       2410  answer          yes              0
```

A largura da 1ª coluna acompanha o nome mais longo, e a de `stoppedBy` acompanha o maior valor.

Sem estratégias refletidas, a tabela fica idêntica à da 001. Os exit codes não mudam.
