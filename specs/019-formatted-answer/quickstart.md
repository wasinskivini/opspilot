# Quickstart: Resposta formatada na war room

## 1. Testes e tipos

```sh
npm run typecheck
npm test
```

Esperado: tudo verde, com `Answer.test.tsx` e o teste da regra de formato em `prompts.test.ts`.

## 2. Ver a formatação sem modelo e sem custo

```sh
npm run fake-api -w web        # terminal 1, em 127.0.0.1:3001
npm run web                    # terminal 2
```

Abrir `http://localhost:5173/opspilot/`, apontar a engrenagem para `http://127.0.0.1:3001` e enviar:

- `formatação`: título, listas, tabela, código, citação e link aparecem formatados, sem `**`, `|---|` nem `` ` `` visíveis
  ([contrato](./contracts/answer.md)). O link abre em outra aba.
- `conteúdo hostil`: o HTML aparece como texto, nenhuma imagem carrega (aba Rede do navegador sem requisição nova) e os links
  perigosos são texto sem destino.
- uma mensagem qualquer: a resposta de sempre, sem mudança visível.

Repetir nos temas claro e escuro (engrenagem), a 320px de largura (modo responsivo) e com zoom de 200%: a página não rola de lado; a
tabela e o código rolam dentro da caixa. Passar pela resposta só com o teclado: a tabela e o bloco de código recebem foco e rolam
com as setas, e o link mostra o foco.

## 3. Com o modelo real (opcional, gasta cota)

Com `npm run dev` e `npm run web`, perguntar 5 vezes sobre alertas e incidentes (por exemplo "quais alertas existem?", "o que está
disparando?", "liste os incidentes abertos"). Esperado (SC-006): pelo menos 4 respostas em lista ou tabela, com a severidade
rotulada, na ordem por urgência.
