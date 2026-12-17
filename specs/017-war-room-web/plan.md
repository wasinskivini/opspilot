# Implementation Plan: War room: a tela do plantão

**Branch**: `017-war-room-web` | **Date**: 2026-12-16 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/017-war-room-web/spec.md`

## Summary

Uma página em `web/` (Vite, React, TypeScript), servida sob `/opspilot/`, que conversa com o `POST /chat`. Cada resposta abre o seu
trace, com uma apresentação por tipo de evento; num erro, o trace parcial vem de `GET /requests/:id`. Uma engrenagem guarda a URL da
API no navegador. Um 202 vira um cartão de aprovar ou negar, conforme um contrato definido aqui; como o servidor só o cumprirá na
feature de aprovação, o cartão é exercitado com uma API falsa que segue o mesmo contrato.

No servidor muda só a borda HTTP: cabeçalhos CORS para uma lista de origens e recusa (403) de quem não está nela. O agente, o grafo e
os stores não mudam.

## Technical Context

**Language/Version**: TypeScript 7 ESM `strict`; Node.js 22 LTS nas ferramentas e nos testes

**Primary Dependencies**: novas, só em `web/`: `react` e `react-dom` 19, `vite` 8, `@vitejs/plugin-react` 6; para testes, `jsdom` 31,
`@testing-library/react`, `@testing-library/user-event`, `@testing-library/dom` e `axe-core`. `zod` 4 é o que o projeto já usa. No
servidor, nenhuma

**Storage**: `localStorage` do navegador, para a URL da API e o tema. A conversa fica só na memória da página

**Testing**: `node:test` via tsx, também na tela, com jsdom (R2). Contraste calculado a partir dos tokens; acessibilidade com axe. O que
o jsdom não mede (320px, zoom, foco real, publicação sob `/opspilot/`) é conferido no navegador pelo [quickstart](./quickstart.md)

**Target Platform**: navegadores atuais (Chrome e Edge 123+, Firefox 120+, Safari 17.5+, por causa de `light-dark()`); servidor Node
local

**Project Type**: aplicação web sobre o serviço HTTP existente

**Performance Goals**: mensagem na tela no mesmo instante do envio; abrir o raciocínio de uma resposta não faz chamada nenhuma

**Constraints**: nenhum reenvio automático; no máximo uma decisão por cartão; respostas para clientes sem `Origin` iguais às de hoje,
fora o cabeçalho `Vary`; nada interpretado como HTML

**Scale/Scope**: 1 tela, cerca de 20 módulos em `web/src/`, 1 módulo novo e 5 alterados no servidor

Sem NEEDS CLARIFICATION.

## Constitution Check

| Princípio | Antes da pesquisa | Depois do desenho |
|---|---|---|
| I. Agent-First | ✅ a tela é suporte: todo raciocínio continua no grafo | ✅ a tela não escolhe rota nem interpreta o pedido |
| II. Camadas | ✅ | ✅ `web/` é um cliente por fora do Controller: fala só HTTP e não importa `src/` (só o teste de contrato importa). CORS fica em `src/http/` |
| III. Validação na fronteira | ✅ | ✅ zod em toda resposta da API, na URL digitada e em `OPSPILOT_CORS_ORIGINS` |
| IV. Erros de domínio | ✅ | ✅ origem recusada é erro de protocolo, como `InvalidBodyError`: classe na camada HTTP, traduzida em `errors.ts` |
| V. Test-First | ⚠️ a constituição cita testes só em `src/**/*.test.ts` | ⚠️ mesmo runner, em outra pasta: justificado abaixo |
| VI. Funções puras | ✅ | ✅ estado num reducer puro; `fetch`, relógio e armazenamento injetados |
| VII. Sem secrets | ✅ | ✅ a tela não tem chave nenhuma; nenhum passo lê o `.env` |
| Stack | ⚠️ a tabela não prevê front-end | ⚠️ justificado abaixo |

**Resultado**: aprovado, com duas exceções justificadas em Complexity Tracking. Nenhuma contraria um princípio: a constituição não
trata de telas. A emenda que as tornaria regra é recomendada, e não bloqueia.

## Project Structure

### Documentation (this feature)

```text
specs/017-war-room-web/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── approval.md      # 202 e POST /approvals/:approvalId (o servidor cumpre na feature de aprovação)
│   ├── cors.md          # OPSPILOT_CORS_ORIGINS, cabeçalhos e 403
│   └── web-ui.md        # o que a tela mostra em cada erro, evento e configuração
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
web/                                  # NOVO: workspace do npm
├── package.json
├── tsconfig.json
├── vite.config.ts                    # base /opspilot/, porta 5173 fixa
├── public/favicon.svg
├── index.html                        # aplica o tema salvo antes da primeira pintura
└── src/
    ├── main.tsx                      # único que importa CSS
    ├── App.tsx                       # liga estado, API e componentes
    ├── api/
    │   ├── schemas.ts                # zod: 200, 202, registro, erro, evento conhecido ou não
    │   ├── client.ts                 # sendMessage, decide, loadRequest; devolve um resultado, nunca lança
    │   └── contract.test.ts          # compara com os schemas do servidor (tipos de evento e códigos de erro)
    ├── chat/
    │   ├── state.ts                  # reducer puro da conversa e do cartão
    │   ├── use-chat.ts               # liga o reducer à API: só chama quando o estado mudou
    │   └── error-text.ts             # código do erro → mensagem e próximo passo
    ├── settings/
    │   ├── api-url.ts                # validação e avisos da URL
    │   └── storage.ts                # localStorage, com alternativa em memória
    ├── components/
    │   ├── Conversation.tsx          # lista, estado vazio e exemplos
    │   ├── Composer.tsx              # campo e envio
    │   ├── EntryTime.tsx             # horário de cada entrada
    │   ├── Waiting.tsx               # andamento e tempo
    │   ├── ErrorNotice.tsx
    │   ├── ApprovalCard.tsx
    │   ├── Reasoning.tsx             # "ver raciocínio"
    │   ├── TraceEvent.tsx            # uma apresentação por tipo, e a genérica
    │   ├── DataView.tsx              # dados estruturados em listas e tabelas
    │   └── SettingsDialog.tsx        # URL da API e tema
    ├── styles/
    │   ├── tokens.css                # único com valores de cor, espaço e texto
    │   ├── tokens.test.ts            # contraste AA nos dois temas; escala de espaço
    │   └── app.css
    └── testing/
        ├── dom.ts                    # jsdom para node:test
        ├── render.ts                 # Testing Library e axe sobre ele
        ├── fake-api.ts               # Request → Response, segundo os contratos
        └── serve-fake-api.ts         # a mesma API falsa em HTTP, para ver o cartão no navegador

src/
├── http/
│   ├── cors.ts                       # NOVO: cabeçalhos, verificação prévia e recusa
│   ├── cors.test.ts                  # NOVO
│   ├── errors.ts                     # 403 ORIGIN_NOT_ALLOWED
│   ├── schemas.ts                    # o código novo em ErrorBody
│   └── server.ts                     # opção `origins` e a ordem dos middlewares
├── config/env.ts                     # loadCorsEnv
└── index.ts                          # passa a lista ao app
package.json                          # workspaces; scripts web, test e typecheck
.env.example, CLAUDE.md
```

**Não mudam**: `src/agents/*`, `src/graph/*`, `src/context/*`, `src/memory/*`, `src/store/*`, `src/mcp/*`, `src/stats/*`,
`src/obs/*`, a arena e os benches.

**Structure Decision**: `web/` é um workspace do npm: um `npm install` e um lockfile para tudo, com as dependências da tela declaradas
só nela. A tela tem schemas próprios em vez de importar os do servidor, que trariam o LangChain para o navegador; um teste compara os
dois e quebra se divergirem (R3).

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| React e Vite fora da tabela de stack | Pedidos pelo usuário; a tabela só trata do servidor | HTML e JS servidos pelo Express: contra o pedido, e deixaria cartão, trace e estados sem tipos nem componentes |
| Testes em `web/src/**/*.test.{ts,tsx}`, com jsdom | A lógica da tela também nasce com teste; o runner continua `node:test` via tsx, sem Vitest nem Jest | Testes em `src/`: o `tsconfig` da raiz não tem JSX nem DOM, e misturaria tela e servidor |
