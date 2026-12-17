# Research: War room: a tela do plantão

Testes de 2026-12-16 numa cópia do projeto, com Node 22.23, npm 12, Chrome 159 e o servidor real sem chamadas ao modelo.

## R1. Onde fica a tela

**Decision**: `web/` como workspace do npm, com `package.json` e `tsconfig.json` próprios. Na raiz, `npm run web` sobe a tela, e
`npm test` e `npm run typecheck` passam a cobrir os dois.

**Rationale**: testado na cópia: instalação em 8 s, sem vulnerabilidades; uma só versão de `zod` e de `typescript`; os 1059 testes
atuais continuam sem falha; `npm --prefix <raiz> run --silent mcp` continua só com o protocolo no stdout. O npm bloqueia scripts de
instalação do `esbuild` e do `fsevents`, que não fizeram falta.

**Alternatives considered**: pacote separado, sem workspace (dois `npm install` e dois lockfiles); dependências da tela na raiz
(misturaria React às do servidor).

## R2. Testes da tela sem Vitest

**Decision**: `node:test` via tsx, com jsdom e Testing Library. O ambiente DOM é montado por `testing/dom.ts`, importado antes do
React.

**Rationale**: a constituição proíbe outros runners, e este basta: componente, clique, diálogo e axe rodam em 1,3 s no total.
Cuidados medidos:

- O tsx usa o `tsconfig.json` da pasta em que roda. Os testes da tela precisam rodar em `web/` (`npm test -w web`), ou o JSX não
  compila.
- O CSS só pode ser importado em `main.tsx`: o Node não o carrega.
- O jsdom 31 não tem `HTMLDialogElement.showModal`. O ambiente de teste o substitui pelo atributo `open`. O foco preso no diálogo e a
  volta ao botão foram conferidos no Chrome, com o elemento nativo.
- O axe no jsdom não avalia contraste. Um teste calcula a razão de cada par de tokens nos dois temas.

**Alternatives considered**: Vitest (proibido pela constituição); happy-dom (não avaliado, porque o jsdom atendeu); Playwright como
dependência (baixa navegadores; a conferência manual do quickstart cobre o que falta).

## R3. Schemas da tela

**Decision**: schemas próprios em `web/src/api/schemas.ts`, tolerantes: campos a mais são ignorados, e um evento desconhecido ou
fora do formato vira `unknown`, sem invalidar a resposta. `contract.test.ts` importa os do servidor e compara os tipos de evento
e os códigos de erro. Os dois códigos de aprovação, que o servidor só terá na feature de aprovação, ficam numa lista à parte.

**Rationale**: importar `src/http/schemas.ts` na tela levaria junto o LangChain. No teste isso não importa, e funcionou: os 9 tipos de
evento e os 10 códigos atuais foram lidos dos schemas do servidor. Um tipo novo no servidor quebra o teste, e não a tela de quem está
de plantão.

**Alternatives considered**: `import type` do servidor (o `tsc` da tela passaria a checar o servidor, e nada seria validado em
execução); um pacote compartilhado (exige mover schemas de várias camadas).

## R4. CORS e recusa de origem

**Decision**: middleware próprio em `src/http/cors.ts`, em duas partes:

1. Antes de tudo: `Vary: Origin`, os cabeçalhos se a origem está na lista, e a resposta 204 à verificação prévia.
2. No `/chat`, depois de criar o `requestId`, e antes de ler o corpo em qualquer rota: pedido com `Origin` fora da lista recebe 403
   `ORIGIN_NOT_ALLOWED`.

A lista vem de `OPSPILOT_CORS_ORIGINS`, com padrão `http://localhost:5173`. `*` e `null` são recusados na subida.

**Rationale**: os cabeçalhos sozinhos só impedem o navegador de **ler**. Testado no Chrome com um domínio apontado para 127.0.0.1
(DNS rebinding): para o navegador, a página e a API são a mesma origem, e o `POST /chat` passaria. Com a recusa, deu 403 antes de
executar, o que o SC-007 exige. Clientes sem `Origin` (curl, scripts) não são afetados, e nenhum dos 1059 testes mudou de resultado.

A verificação prévia é respondida antes do `request.start`, então não entra no log (FR-022). O 403 entra, como `rejected`: é a pista
de quem não entende por que a tela não funciona.

**Limite conhecido**: um `GET` da mesma origem não leva `Origin`, então o ataque por DNS ainda lê `/stats`, e `/requests/:id` de quem
souber o UUID. Já é assim hoje. Conferir o cabeçalho `Host` resolveria e fica para outra feature.

**Alternatives considered**: pacote `cors` (não recusa a execução, e são cerca de 30 linhas); liberar todas por padrão, como no
material do curso (contra o FR-020: a API não tem autenticação).

## R5. Página publicada em HTTPS e API local

**Decision**: a engrenagem avisa, sem impedir de salvar, conforme a combinação de página e API ([web-ui.md](./contracts/web-ui.md)).
O erro "sem resposta" lista as causas prováveis.

**Rationale**: medido no Chrome 159, de `https://example.com` para `http://127.0.0.1`, com a origem permitida na API:

| Permissão de rede local | Resultado |
|---|---|
| não concedida | `Failed to fetch` |
| concedida | funciona |

De `http://localhost:5173`, funciona sem permissão. O Chrome pede essa permissão
[desde a versão 142](https://developer.chrome.com/blog/local-network-access). No Safari, não testado aqui, o
[bug 171934](https://bugs.webkit.org/show_bug.cgi?id=171934) indica que o endereço local é bloqueado como conteúdo misto. O
JavaScript recebe o mesmo `TypeError` para API fora do ar, origem recusada e permissão negada: a tela não tem como dizer qual foi, e
por isso lista as três.

## R6. Contrato do 202

**Decision**: [approval.md](./contracts/approval.md). `pending` traz `approvalId`, `action`, `args` e `createdAt`; a decisão vai em
`POST /approvals/:approvalId`, com `approve` ou `deny`, e responde como o `/chat`.

**Rationale**: os nomes `pending`, `approvalId`, `createdAt`, a rota e as decisões são os do projeto de referência do curso. Três
diferenças:

- Lá, a pessoa liga uma opção antes de enviar, e o que se aprova é a mensagem inteira. Aqui, a spec pede aprovação da **ação** que o
  copiloto quer executar.
- O cartão mostra `action` e `args`, exatamente o que será executado, e não um resumo em texto livre, que poderia dizer outra coisa.
- Decisão repetida dá 409 com a decisão que valeu, e não 404, para o cartão dizer o que aconteceu.

**Alternatives considered**: copiar o contrato de lá (não atende ao FR-008); deixar o formato para a feature de aprovação (o cartão não teria contra o
que ser testado).

## R7. Estado e envio único

**Decision**: um reducer puro com a lista da conversa e uma fase (`idle`, `waiting`, `approval`). Só `idle` aceita mensagem. O cartão
sai de `pending` na própria ação de decidir, antes da chamada, e nunca volta.

**Rationale**: o clique duplo encontra o cartão já fora de `pending`; com a chamada disparada só nessa transição, há no máximo uma
decisão por cartão (SC-002). Se a resposta se perde, o cartão fica "sem confirmação" e não oferece repetir: a ação pode ter sido
executada.

Durante uma espera, "nova conversa" e trocar a URL ficam bloqueados, com o motivo à vista: a resposta chegaria a uma conversa que não
existe mais, depois de talvez ter aberto um incidente. Com a rede travada, a tela desiste em 200 s, acima dos 180 s da API.

**Alternatives considered**: biblioteca de estado ou de dados (uma tela, três chamadas; o reenvio automático dessas bibliotecas é
justamente o que a spec proíbe).

## R8. Temas e tokens

**Decision**: cada cor é um token com `light-dark(claro, escuro)`. O tema segue o sistema por `color-scheme: light dark`, e
`data-theme` no `<html>` o fixa. Um script curto no `index.html` aplica a escolha salva antes da primeira pintura. A escolha fica no
mesmo diálogo da engrenagem.

**Rationale**: o valor dos dois temas fica na mesma linha, então não dá para esquecer um deles, e o teste de contraste lê os pares do
próprio arquivo. `@media` mais `data-theme` exigiria escrever o tema escuro duas vezes.

## R9. Publicação sob `/opspilot/`

**Decision**: `base: "/opspilot/"` no Vite, uma página sem rotas, e porta 5173 fixa (`strictPort`) em `dev` e `preview`.

**Rationale**: build testado e servido: todos os recursos saem com o prefixo, e recarregar no Chrome não deu nenhum erro. Com porta
fixa, uma segunda instância falha com clareza, em vez de ir para a 5174, que a API recusaria.

## R10. Reenvio feito pelo próprio navegador

**Decision**: toda resposta a uma origem permitida, inclusive a da verificação prévia, leva `Connection: close`. A API falsa também.

**Rationale**: achado na conferência com o Chrome 159 (T042). Com uma chamada só da página, a API falsa recebeu **duas** vezes a mesma
decisão quando a conexão caiu: o navegador reenvia sozinho um `POST` cuja conexão reaproveitada cai sem resposta, e a página não fica
sabendo. No `/chat`, isso poderia abrir dois incidentes (FR-004, SC-002). Medido com um servidor que derruba a conexão do `POST`: com
keep-alive, 2 entregas; com `Connection: close`, 1. A verificação prévia precisa do cabeçalho porque é a conexão dela que o `POST`
reaproveita. O custo é abrir uma conexão por pedido, desprezível numa API local.

**Alternatives considered**: um identificador de envio, ignorado na repetição (mais forte, e vale atrás de um proxy, mas muda o
contrato do `/chat`; fica para quando houver publicação atrás de um); `fetch` com corpo em stream (exige HTTP/2).
