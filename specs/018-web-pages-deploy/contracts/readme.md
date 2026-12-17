# Contrato: README da raiz

Em português, como o resto do projeto. Curto: a lista de comandos e as convenções ficam no `CLAUDE.md`, e o README aponta para ele.

## Seções, nesta ordem

1. **ops-pilot**: uma frase sobre o projeto e o endereço da tela publicada (`https://<dono>.github.io/opspilot/`, com o dono real
   depois do primeiro push).
2. **Rodar localmente**: Node 22, `npm install`, copiar `.env.example` para `.env` e preencher a chave, `npm run dev` e
   `npm run web`; `npm run fake-api -w web` para ver a tela sem modelo e sem custo. Remete ao `CLAUDE.md` para o resto.
3. **Testes**: `npm run typecheck` e `npm test`, sem rede e sem chave.
4. **Usar a tela publicada com a API local**:
   - liberar a origem `https://<dono>.github.io` em `OPSPILOT_CORS_ORIGINS`, **sem** `/opspilot/`, somando
     `http://localhost:5173` se a tela local também for usada (preenchida, a variável não soma o padrão);
   - na engrenagem, a URL da API (padrão `http://127.0.0.1:3000`);
   - o Chrome pede permissão de rede local na primeira mensagem; negada, a tela mostra o erro sem resposta;
   - o Safari bloqueia o endereço local a partir de uma página HTTPS: usar a tela local (`npm run web`).
5. **Publicação**:
   - ativar uma vez: Settings → Pages → Source: **GitHub Actions**; repositório público ou plano que permita Pages privado;
   - o repositório precisa se chamar `opspilot` (a tela é gerada para `/opspilot/`); com outro nome, a execução falha em
     "conferir" e diz os dois caminhos;
   - roda a cada push na `main`; à mão, em Actions → o workflow → Run workflow;
   - verifica tipos, testes e geração antes; uma falha não publica, e a versão anterior continua no ar;
   - onde ver: a aba Actions e o ambiente `github-pages`, com o endereço;
   - permissões: só ler o repositório na verificação; publicar e provar a identidade só no passo de publicar; nenhum segredo.

## O que não entra

Segredos, a chave do OpenRouter, `userId` de exemplo, o e-mail ou o nome de quem mantém o repositório.
