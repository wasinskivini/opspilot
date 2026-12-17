# Quickstart: validar o `POST /chat`

Roteiro de ponta a ponta. O contrato do endpoint está em
[contracts/http-chat.md](./contracts/http-chat.md), o catálogo e a interrupção em
[contracts/strategy-catalog.md](./contracts/strategy-catalog.md), e os tipos em
[data-model.md](./data-model.md).

## Pré-requisitos

- O mesmo das features 001 e 002: `npm install`, e `OPENROUTER_API_KEY` (e opcionalmente
  `OPENROUTER_MODEL`) no `.env`, preenchidos pelo usuário. `PORT` e `HOST` são opcionais (padrão
  `3000` e `127.0.0.1`).
- Base JSON criada: `npm run seed`.

## 1. Gates (sem rede)

```bash
npm run typecheck
npm test
```

**Esperado**: tudo verde em menos de 5 s. Os testes de `src/http/server.test.ts` sobem o
servidor numa porta efêmera, com estratégias falsas, e cobrem:
- 200 com a estratégia padrão e com uma estratégia escolhida;
- 200 com reflexão (`reflection` no corpo);
- 200 com resposta parcial (`iteration-limit` e `error`);
- 400: sem `message`, `message` vazia, tipos errados, campo desconhecido, JSON malformado e
  Content-Type errado;
- 413, 422 (inclusive `reflect:react`), 404, 500 (exceção e resultado fora do contrato);
- 504 com prazo de 50 ms, conferindo que a estratégia falsa foi interrompida;
- o servidor seguindo no ar depois de cada erro;
- nenhuma execução nos casos 400, 413 e 422.

Os testes unitários cobrem o catálogo (`agents/index.test.ts`), o prazo
(`agents/deadline.test.ts`) e a interrupção da ReAct, da plan-and-execute e da reflexão. Os
testes da arena passam sem mudança.

## 2. Servidor sem configuração (sem chamar o modelo)

```bash
OPENROUTER_API_KEY= npm run dev
```

**Esperado**: exit `2`, com a mensagem `OPENROUTER_API_KEY: obrigatória (…)` sem nenhum valor.
Com `data/db.json` ausente, a mensagem termina com "(rode npm run seed)".

## 3. Subir o servidor

```bash
npm run seed
npm run dev
```

**Esperado**: `OpsPilot ouvindo em http://127.0.0.1:3000 (store: json (data/db.json))`.

## 4. Erros baratos (US2, sem chamar o modelo)

```bash
curl -s -X POST 127.0.0.1:3000/chat -H 'content-type: application/json' -d '{}'
curl -s -X POST 127.0.0.1:3000/chat -H 'content-type: application/json' -d '{"message":"oi","stratgy":"x"}'
curl -s -X POST 127.0.0.1:3000/chat -H 'content-type: application/json' -d '{oops'
curl -s -X POST 127.0.0.1:3000/chat -H 'content-type: application/json' -d '{"message":"oi","strategy":"foo"}'
curl -s -X POST 127.0.0.1:3000/chat -H 'content-type: application/json' -d '{"message":"oi","strategy":"reflect:react"}'
curl -s 127.0.0.1:3000/chat
```

**Esperado**, na ordem:
1. 400 com a issue `message`;
2. 400 com a issue `stratgy: campo desconhecido`;
3. 400 `JSON malformado`;
4. 422 com `validStrategies: ["react","plan-and-execute"]`;
5. 422 com a dica de `"reflect": true`;
6. 404 em JSON.

Todos respondem em menos de 1 s, e `data/db.json` não muda. Use `curl -i` para ver os status.

## 5. Pergunta de referência (US1, SC-006)

```bash
curl -s -X POST 127.0.0.1:3000/chat -H 'content-type: application/json' \
  -d '{"message":"Quais alertas estão disparando agora?"}'
```

**Esperado**:
- 200 com `stoppedBy: "answer"`;
- `answer` cita ALT-001, ALT-002 e ALT-003;
- `trace` com `action list_alerts` e a `observation` correspondente;
- `metrics.llmCalls ≥ 2`.

Repita 10 vezes: em pelo menos 9, os 3 alertas estão certos.

## 6. Outra estratégia e reflexão (US1)

```bash
curl -s -X POST 127.0.0.1:3000/chat -H 'content-type: application/json' \
  -d '{"message":"Quais alertas estão disparando agora?","strategy":"plan-and-execute","reflect":true}'
```

**Esperado**:
- o `trace` traz `plan`, as críticas do replanner (`decision`) e as críticas da reflexão
  (`verdict`);
- o corpo tem `reflection: { approved, regenerations }`;
- `llmCalls` = chamadas da plan-and-execute + `2 × regenerations + 1`.

## 7. Ação persistente (edge case)

```bash
curl -s -X POST 127.0.0.1:3000/chat -H 'content-type: application/json' \
  -d '{"message":"Abra um incidente para o alerta ALT-001"}'
```

**Esperado**: 200, e o novo `INC-NNN` aparece em `data/db.json` e continua lá no pedido seguinte
(o servidor não restaura o seed). Rode `npm run seed` para voltar ao estado inicial.

## 8. Tempo esgotado e desconexão (US3)

O teste automático do passo 1 cobre o 504 com prazo curto. Para ver a interrupção por
desconexão num servidor real:

```bash
curl -s -m 1 -X POST 127.0.0.1:3000/chat -H 'content-type: application/json' \
  -d '{"message":"Abra um incidente para cada alerta disparando","strategy":"plan-and-execute"}'
```

**Esperado**: o `curl` desiste depois de 1 s e a execução é interrompida no servidor. Em
`data/db.json`, ficam no máximo os incidentes gravados antes da interrupção (normalmente nenhum),
e nenhum aparece depois.

## 9. Arena intacta (FR-019)

```bash
npm run arena -- --strategies reflect:foo
```

**Esperado**: exit `2`, com a lista `react, plan-and-execute, reflect:react,
reflect:plan-and-execute`, a mesma de antes.
