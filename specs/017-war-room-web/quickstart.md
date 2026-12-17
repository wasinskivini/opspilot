# Quickstart: War room: a tela do plantão

Pré-requisitos: `npm install` na raiz (instala também a tela) e o `.env` preenchido.

## 1. Verificação automática

```bash
npm run typecheck
npm test
```

Esperado: servidor e tela sem falhas, e sem acesso à rede. Cobre o reducer, os textos de erro, os 9 eventos e um inventado, o envio
único da decisão, o contraste nos dois temas, o axe e o CORS.

## 2. Conversa com a API real

Em dois terminais:

```bash
npm run dev
npm run web
```

Abra `http://localhost:5173/opspilot/`. **Gasta cota do OpenRouter**: cerca de 3 a 4 chamadas por mensagem.

| Passo | Esperado |
|---|---|
| Escolher um exemplo ou perguntar "o que está disparando?" | mensagem na hora, tempo correndo, resposta |
| "e qual é o mais grave?" | responde pelo contexto anterior |
| "ver raciocínio" | rota, ações e resultados, na ordem |
| Nova conversa | volta ao estado inicial |
| Parar o `npm run dev` e enviar | "sem resposta", com a URL e o atalho para a engrenagem; nada é reenviado |

O copiloto ainda executa ações **sem pedir aprovação**: "abra um incidente…" abre de verdade na base de `OPSPILOT_DB`. Para desfazer,
`npm run seed` apaga os incidentes.

## 3. Cartão de aprovação, com a API falsa

Sem custo. Com a tela no ar:

```bash
npm run fake-api -w web
```

Na engrenagem, use `http://127.0.0.1:3001`. O que a API falsa faz depende da mensagem; a lista aparece no terminal ao iniciar.

| Passo | Esperado |
|---|---|
| Pedir um incidente e aprovar, com clique duplo | um cartão; uma decisão no terminal; "Aprovada" e a hora |
| Pedir um incidente e negar | "Negada"; a resposta diz que nada foi executado |
| Pedir duas ações e aprovar a primeira | o segundo cartão aparece abaixo |
| Aprovação expirada | "não está mais disponível" |
| Conexão perdida depois de aprovar | "sem confirmação": a ação pode ter sido executada; nenhuma segunda decisão |
| Conexão perdida depois de negar | "sem confirmação": nada é executado sem aprovação; nenhuma segunda decisão |

## 4. Origens

```bash
curl -i http://127.0.0.1:3000/stats -H 'Origin: http://localhost:5173'
curl -i http://127.0.0.1:3000/stats -H 'Origin: https://outro.example'
curl -i http://127.0.0.1:3000/stats
```

Esperado: 200 com `Access-Control-Allow-Origin`; 403 `ORIGIN_NOT_ALLOWED`; 200 como hoje.

`OPSPILOT_CORS_ORIGINS='*' npm run dev` não sobe e aponta a variável.

## 5. Publicação e design, no navegador

```bash
npm run build -w web && npm run preview -w web
```

Em `http://localhost:5173/opspilot/`, com a aba de rede aberta, recarregue: nenhum recurso com erro. Depois, nos temas claro e escuro:

1. o fluxo inteiro só com o teclado, com foco sempre visível e voltando à engrenagem ao fechar o diálogo;
2. 320px de largura e zoom de 200%, sem rolagem horizontal da página;
3. recarregar com o tema escuro salvo, sem piscar em claro;
4. o axe dentro do navegador, que avalia o contraste das cores de fato usadas, sem violação AA.
