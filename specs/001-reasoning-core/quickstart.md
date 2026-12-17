# Quickstart: validar o Núcleo de Raciocínio

Roteiro para provar que a feature funciona de ponta a ponta. Os contratos estão em
[contracts/](./contracts/) e as entidades em [data-model.md](./data-model.md).

## Pré-requisitos

- Node 22 e `npm install` feito.
- `.env` preenchido pelo usuário a partir do `.env.example`, com `OPENROUTER_API_KEY` e
  `OPENROUTER_MODEL`. O modelo precisa suportar tool calling.
- A base padrão é o arquivo `data/db.json`: rode `npm run seed` uma vez antes da arena (§1b).
- Só para a base MySQL (adiada): Docker Desktop **aberto** e `DB_*` no `.env`.

## 1. Gates de qualidade (sem rede)

```bash
npm run typecheck
npm test
```

**Esperado**: typecheck sem erros. Todos os testes passam em < 5 s sem rede, cobrindo o store em
memória, as regras de domínio, as ferramentas, a formatação do trace e as duas estratégias com
modelo roteirizado.

## 1b. Seed da base JSON

```bash
npm run seed
npm run seed        # segunda vez: idempotente
```

**Esperado**: as duas imprimem `seed ok: 5 services, 6 alerts (3 firing, 3 resolved)` e
`base: data/db.json`.

## 2. Validação de flags (sem chamar o modelo)

```bash
npm run arena -- --strategies foo
npm run arena -- --max-iterations 0
```

**Esperado**: exit code `2`, com mensagem listando as estratégias válidas e o intervalo válido.
Nenhuma chamada ao modelo.

## 3. ReAct na base em memória (US1)

```bash
npm run arena -- --strategies react "Quais alertas estão disparando agora?"
```

**Esperado**: a resposta cita ALT-001, ALT-002 e ALT-003. O trace tem
`action | list_alerts {"status":"firing"}` seguido da observação, e `metrics` traz
`llmCalls ≥ 1` e `stoppedBy=answer`.

## 4. Plan-and-execute com vários passos (US2)

```bash
npm run arena -- --strategies plan-and-execute \
  "Liste os alertas disparando e abra um incidente para cada serviço afetado"
```

**Esperado**: o trace começa com `plan`, tem `action`/`observation` por passo e `critique` após
cada passo, e termina com `answer`. Os incidentes `INC-001`… aparecem nas observações. No máximo
8 passos.

## 5. Arena comparando as duas, com limite baixo (US3)

```bash
npm run arena -- --strategies react,plan-and-execute --max-iterations 2 \
  "Abra um incidente para cada alerta disparando e depois resolva todos"
```

**Esperado**: as duas rodam a partir do mesmo estado inicial e respeitam 2 iterações. Quem
atingir o limite mostra `stoppedBy=iteration-limit`. O resumo final compara `llmCalls` e
`latencyMs`.

## 5b. A base JSON guarda o que as ferramentas gravam

```bash
npm run arena -- --strategies plan-and-execute \
  "Liste os alertas disparando e abra um incidente para cada serviço afetado"
npm run arena -- --strategies react "Resolva o incidente INC-001"
```

**Esperado**: a primeira grava `INC-001`… em `data/db.json`; a segunda encontra e resolve o
`INC-001` gravado na execução anterior. `npm run seed` volta ao estado inicial.

## 6. Base MySQL e seed (US4, adiada)

```bash
docker compose up -d mysql
npm run seed -- --store mysql
npm run seed -- --store mysql   # segunda vez: idempotente
npm run arena -- --store mysql --strategies react "Quais alertas estão disparando?"
```

**Esperado**: as duas execuções do seed imprimem
`seed ok: 5 services, 6 alerts (3 firing, 3 resolved)`. A arena com `--store mysql` dá o mesmo
resultado da base em memória (SC-008). Com o Docker parado, `npm run seed` sai com código `2` e
uma mensagem clara, sem credenciais.
