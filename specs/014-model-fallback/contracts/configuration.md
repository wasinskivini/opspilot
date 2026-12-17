# Contract: `OPENROUTER_MODEL_FALLBACK`

| Variável | Padrão | Regra |
|---|---|---|
| `OPENROUTER_MODEL_FALLBACK` | vazia (sem reserva) | id `provedor/modelo`, no formato de `OPENROUTER_MODEL`, e diferente dele |

- Lida por `loadOpenRouterEnv`, junto com a chave e o modelo principal: todo comando que carrega o OpenRouter a valida. Só o
  servidor (`npm run dev`) usa a reserva; a arena e os benches medem só o principal.
- Mesma chave e mesmo provedor do principal.
- Valor inválido: o comando não sobe, sai com código 2 e escreve no stderr, sem mostrar a chave:

```text
Configuração inválida:
  - OPENROUTER_MODEL_FALLBACK: deve ser um id do OpenRouter no formato provedor/modelo, ex.: anthropic/claude-haiku
Preencha o .env a partir do .env.example.
```

```text
Configuração inválida:
  - OPENROUTER_MODEL_FALLBACK: igual a OPENROUTER_MODEL; a reserva precisa ser outro modelo
Preencha o .env a partir do .env.example.
```

## Casos de teste

Ausente, em branco, válida, com espaços em volta (aparada), formato inválido, igual ao principal, igual ao padrão do principal
quando `OPENROUTER_MODEL` está vazio, e inválida junto com a chave ausente (as duas aparecem na mensagem).
