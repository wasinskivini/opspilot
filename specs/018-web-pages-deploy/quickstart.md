# Quickstart: Publicação da war room no Pages

Roteiro de conferência da feature. Os passos 1 e 4 rodam na máquina; 2, 3 e 5 precisam do repositório no GitHub, chamado
`opspilot`, e de `git push` (com aprovação manual).

## 1. Conferência local do pacote

```bash
npm run typecheck && npm test
npm run build -w web
npm run check-pages -w web -- dist /opspilot/     # sai 0: "pacote pronto para /opspilot/ (4 arquivos)"
npm run check-pages -w web -- dist /ops-pilot/    # sai 1, citando /opspilot/ e /ops-pilot/
```

Regras e mensagens: [check-pages.md](./contracts/check-pages.md).

## 2. Primeira publicação

1. Settings → Pages → Source: **GitHub Actions**.
2. Push na `main`. Em Actions, o workflow roda `build` e depois `deploy`. Esta é a primeira instalação em Linux
   ([research.md](./research.md) R3): se `npm ci --ignore-scripts` falhar, o problema é de plataforma, não da tela.
3. O resumo da execução mostra o endereço. Abrir `https://<dono>.github.io/opspilot/` e recarregar com a aba de rede aberta: nenhum
   recurso com erro, nos temas claro e escuro (SC-002).
4. Tempo do push até a versão nova no ar: até 10 minutos (SC-001).
5. Nos logs da execução: nenhum `secrets.*`; no job `build`, o bloco `GITHUB_TOKEN Permissions` lista só `Contents: read`; no
   `deploy`, só `Pages: write` e `IdToken: write` (FR-012, FR-013).
6. Baixar o artefato `github-pages` da execução e listar o tar: só `index.html`, `favicon.svg` e `assets/` (SC-004).

## 3. Falhas não publicam

1. Numa branch, quebrar um teste da tela, levar à `main` e conferir: a execução falha em "testes", o `deploy` não roda, e o endereço
   continua servindo a versão anterior (SC-003). Reverter.
2. Abrir um pull request: nenhuma execução do workflow (SC-006).
3. Disparar o workflow à mão numa outra branch: `build` roda, `deploy` é pulado.
4. Dois pushes seguidos na `main`: a segunda execução espera a primeira, e fica no ar a mais recente.

## 4. Documentação

- O README segue [readme.md](./contracts/readme.md), e nenhum `README` ou `CLAUDE.md` cita a aprovação como "a 018":
  `grep -rnwE "018" CLAUDE.md README.md web/src specs/017-war-room-web | grep -vE "FR-018|T018|018-web-pages-deploy"` não acha nada (FR-019).

## 5. Tela publicada com a API local (Chrome)

1. Seguindo só o README: `OPSPILOT_CORS_ORIGINS=https://<dono>.github.io,http://localhost:5173 npm run dev`.
2. Abrir a tela publicada, conferir na engrenagem a URL `http://127.0.0.1:3000`, enviar "quais alertas estão abertos?" e conceder a
   permissão de rede local: a resposta chega. **Gasta cota do OpenRouter** (cerca de 3 a 4 chamadas).
3. Sem a origem na lista, a mesma mensagem mostra o erro sem resposta com a URL da API.
4. Cronometrar do repositório novo até a primeira resposta, só com o README: até 15 minutos (SC-005).
