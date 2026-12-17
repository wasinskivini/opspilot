# Quickstart: validar a Camada de Reflexão

Roteiro de ponta a ponta. Contratos em [contracts/](./contracts/), tipos em
[data-model.md](./data-model.md).

## Pré-requisitos

- O mesmo da feature 001: `npm install`, e `OPENROUTER_API_KEY` (e opcionalmente
  `OPENROUTER_MODEL`) no `.env`, preenchidos pelo usuário.
- Base JSON criada: `npm run seed`.

## 1. Gates (sem rede)

```bash
npm run typecheck
npm test
```

**Esperado**: tudo verde em < 5 s. Os testes de `src/agents/reflection.test.ts` cobrem:
- aprovação na primeira avaliação;
- reprovar e depois aprovar;
- esgotar o máximo de regenerações;
- base com limite ou erro (sem reflexão);
- falha do crítico;
- veredito inválido;
- `maxReflections` 0 e inválido;
- soma das métricas;
- nenhuma ferramenta reexecutada.

## 2. Nome inválido (sem chamar o modelo)

```bash
npm run arena -- --strategies reflect:foo
```

**Esperado**: exit `2`, com a lista `react, plan-and-execute, reflect:react, reflect:plan-and-execute`.

## 3. ReAct com e sem reflexão (US1, US3)

```bash
npm run seed
npm run arena -- --strategies react,reflect:react "Quais alertas estão disparando agora?"
```

**Esperado**:
- `reflect:react` mostra o trace da ReAct seguido de `critique | aprovada: …` (ou de reprovação,
  nova `answer` e nova crítica);
- a linha `metrics` traz `approved=` e `regenerations=`;
- no resumo, `reflect:react` tem `llmCalls` = o da ReAct + `2 × regenerations + 1`;
- as duas respostas citam ALT-001, ALT-002 e ALT-003.

## 4. Plan-and-execute com reflexão (US2)

```bash
npm run seed
npm run arena -- --strategies reflect:plan-and-execute \
  "Liste os alertas disparando e abra um incidente para cada serviço afetado"
```

**Esperado**:
- o trace tem as críticas do replanner (`seguir:`/`ajustar:`/`encerrar:`) e, no fim, as da
  reflexão (`aprovada:`/`reprovada:`);
- `data/db.json` tem só os incidentes abertos pela base (`INC-001`…`INC-003`), sem duplicados,
  mesmo que tenha havido regeneração.

## 5. Limite na base: sem reflexão

```bash
npm run arena -- --strategies reflect:react --max-iterations 1 \
  "Abra um incidente para cada alerta disparando e depois resolva todos"
```

**Esperado**: `stoppedBy=iteration-limit`, `approved=-`, `regenerations=0`, nenhuma crítica de
reflexão no trace, e `llmCalls` igual ao da base.
