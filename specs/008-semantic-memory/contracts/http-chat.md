# Contract: `POST /chat` com memória (delta da 007)

Altera [007/http-chat.md](../../007-persistent-conversation/contracts/http-chat.md). O que não aparece aqui
continua valendo.

> **Substituído na 009**: as ferramentas `remember` e `forget` saíram. O agente tem só `forget_preference`, e quem grava é o
> refletor de aprendizado. Ver [009/http-chat.md](../../009-learning-reflector/contracts/http-chat.md).

## Pedido

```json
{ "message": "Qual é o meu nome?", "userId": "vini", "conversationId": "…" }
```

| Campo | Obrigatório | Regras |
|---|---|---|
| `userId` | não | texto; aparado; 1 a 128 caracteres; diferencia maiúsculas |

`userId` e `conversationId` são independentes: a conversa não pertence a um usuário.

## 400: casos novos

| Causa | `issues` |
|---|---|
| `null` ou não texto | `{ path: "userId", message: "deve ser texto" }` |
| vazio ou só espaços | `{ path: "userId", message: "não pode ser vazio" }` |
| mais de 128 caracteres | `{ path: "userId", message: "até 128 caracteres" }` |

## Resposta

Sem mudança de formato. As ações `remember` e `forget` aparecem no `trace`, como as demais ferramentas.

## Garantias

1. **Sem `userId`, nada muda**: mesma entrada, mesmas ferramentas, modelo de proximidade não carregado.
2. **Com `userId`**: até 3 fatos dessa pessoa acompanham a mensagem, e o agente ganha `remember` e `forget`.
3. **Isolamento**: o usuário vem só do campo `userId`. Não há autenticação: quem informa o id de outra pessoa
   acessa a memória dela.
4. **Memória fora do ar não derruba o pedido**: falha ou mais de 10 s no recall → resposta sem memória, com o
   motivo só no stderr do servidor.
5. **Ações permanecem**: um fato gravado antes de um 504 ou 500 continua gravado.
6. **Persistência**: igual à das conversas. `npm run seed` não apaga memórias.
