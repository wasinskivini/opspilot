# ops-pilot

Copiloto de plantão para alertas e incidentes de produção: um agente (LangChain/LangGraph sobre OpenRouter) que consulta alertas,
abre e resolve incidentes e explica o que fez. A war room, a tela do plantão, fica publicada em
`https://<dono>.github.io/opspilot/` (troque `<dono>` pelo usuário ou organização dona do repositório) e conversa com a API que
roda na sua máquina.

## Rodar localmente

Precisa do Node 22.

```bash
npm install                 # instala o servidor e a tela (web/)
cp .env.example .env        # preencha OPENROUTER_API_KEY
npm run dev                 # API em http://127.0.0.1:3000
npm run web                 # noutro terminal: a tela em http://localhost:5173/opspilot/
```

Para ver a tela sem modelo e sem custo, use a API falsa: `npm run fake-api -w web` (em `http://127.0.0.1:3001`) e, na engrenagem
da tela local, aponte para esse endereço.

A lista completa de comandos (arena, benches, servidor MCP, seed) e as convenções do projeto estão no [CLAUDE.md](./CLAUDE.md).

## Testes

```bash
npm run typecheck
npm test
```

Não usam rede nem a chave do OpenRouter.

## Usar a tela publicada com a API local

1. Libere a origem da tela publicada na API. A origem é o endereço **sem** o caminho `/opspilot/`:

   ```bash
   OPSPILOT_CORS_ORIGINS=https://<dono>.github.io,http://localhost:5173 npm run dev
   ```

   Preenchida, a variável substitui o padrão (`http://localhost:5173`) em vez de somar a ele: mantenha a origem local na lista se
   também usar a tela local. Também dá para colocar a variável no `.env`.
2. Abra `https://<dono>.github.io/opspilot/` e confira na engrenagem a URL da API (padrão `http://127.0.0.1:3000`).
3. Na primeira mensagem, o Chrome pede permissão para a página acessar a rede local. Conceda; negada, a tela mostra que o servidor
   não respondeu.
4. O Safari bloqueia o acesso de uma página HTTPS a um endereço local. Nele, use a tela local (`npm run web`).

Se a origem não estiver na lista, a API recusa o pedido sem executar nada, e a tela mostra o mesmo erro de servidor sem resposta,
com a URL usada. A API falsa só aceita a tela local.

## Publicação

A tela é publicada no GitHub Pages pelo workflow [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml).

**Ativar, uma vez:** em Settings → Pages, escolha Source: **GitHub Actions**. O Pages exige repositório público ou um plano que
permita Pages em repositório privado.

**Nome do repositório:** precisa ser `opspilot`. O GitHub serve o site em `https://<dono>.github.io/<repositório>/`, e a tela é gerada
para `/opspilot/`. Com outro nome, a execução falha no passo "Conferir", dizendo os dois caminhos, em vez de publicar uma tela sem
estilos nem scripts. Para usar outro nome, o `base` em `web/vite.config.ts` precisa mudar junto.

**Quando roda:** a cada push na `main`. Para publicar sem uma mudança, use Actions → "Publicar a tela no Pages" → Run workflow, na
`main`. Em outra branch, a execução manual verifica e gera, mas não publica. Pull requests não disparam nada.

**Antes de publicar:** a execução checa os tipos, roda os testes da tela, gera a tela e confere o pacote. Se algo falha, nada é
publicado, a versão anterior continua no ar, e o passo que falhou aparece em vermelho na aba Actions.

**Onde ver:** a aba Actions mostra cada execução; o ambiente `github-pages` (na página do repositório, em Deployments) mostra o
endereço e a versão no ar. Se o Pages não foi ativado, a execução falha no passo "Publicar".

**Permissões:** a parte que instala, verifica e gera só lê o repositório. Publicar no Pages e provar a origem da execução são
permissões só do passo de publicar. O workflow não usa nenhum segredo, e só o resultado da geração da tela (`web/dist`) vai ao ar.
