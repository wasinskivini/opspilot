# Contract: `npm run summary-bench`

Mede o resumo com o modelo real (SC-003 e SC-004). **Gasta cota**: de 20 a 30 chamadas ao OpenRouter. Usa base em
memória: não abre nem grava `OPSPILOT_DB`.

```text
npm run summary-bench
```

Sem argumentos. Qualquer argumento, ou ambiente inválido: mensagem no stderr e código 2.

## O que faz

1. Percorre uma conversa fixa de 44 turnos. Os 4 primeiros têm 10 itens: decisões, fatos e pendências, uma delas resolvida
   mais tarde. Os outros são consultas de rotina.
2. Refaz o resumo a cada 8 mensagens, com o `createSummarizer` de produção, inclusive o prazo de 15 s: 10 chamadas.
3. Com o resumo do 13º turno, faz 10 perguntas pelo `runChat` com `react`, cada uma numa cópia da conversa.
4. Espera 3,5 s entre as chamadas, como o `learning-bench`.

## Saída

No stdout: cada resumo com mensagens, tokens estimados e tempo; cada pergunta com a resposta e o acerto; e o quadro final:

```text
medida                    resultado  meta   falhas  situação
respostas corretas        9/10       8      0       ok
resumos até 200 tokens    10/10      todos  0       ok
resumos até 150 tokens    9/10       8      0       ok
```

Acerto: a resposta casa com a expressão do item, sem diferenciar maiúsculas. Falhas são chamadas sem resposta ou além do prazo,
e não contam como acerto. Código 0 se todas as metas forem atingidas, 1 se não.

## Casos de teste

Com modelo falso: 10 resumos e 10 perguntas; todas as metas atingidas; abaixo da meta; falha do modelo contada à parte;
resumo longo demais; e a conversa fixa tem mesmo os 10 itens só nos 4 primeiros turnos.
