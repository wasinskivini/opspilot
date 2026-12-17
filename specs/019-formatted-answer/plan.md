# Implementation Plan: Resposta formatada na war room

**Branch**: `019-formatted-answer` | **Date**: 2026-12-17 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/019-formatted-answer/spec.md`

## Summary

Um componente novo, `Answer` (`web/src/components/Answer.tsx`), renderiza a resposta do copiloto com `react-markdown` e
`remark-gfm`, que montam elementos do React sem HTML em texto. O HTML do modelo aparece escapado (padrão da biblioteca, sem
`rehype-raw`), links só com destino `http`/`https` (`safeHref`, função pura) e abrem em outra aba com `noopener noreferrer`,
imagens viram o texto alternativo, e todo título vira um `h2` pequeno. Tabelas e código rolam dentro da própria caixa. O
`Conversation` usa o `Answer` só na entrada do copiloto. No servidor, uma linha nova em `OPS_RULES` pede Markdown simples. A API
falsa ganha duas respostas de referência (completa e hostil), e a 017 e o `CLAUDE.md` passam a apontar esta feature.

## Technical Context

**Language/Version**: TypeScript ESM (`strict`), Node 22 LTS; React 19 na tela

**Primary Dependencies**: novas em `web/`: `react-markdown` 10 e `remark-gfm` 4 ([research.md](./research.md) R1: 100 pacotes,
nenhum script de instalação, cerca de 50 kB comprimidos a mais). Nenhuma no servidor.

**Storage**: N/A (nenhuma tabela, store ou contrato HTTP muda; o texto guardado é o mesmo)

**Testing**: `node:test` via tsx, com jsdom, Testing Library e axe: `web/src/components/Answer.test.tsx` (formatação, segurança,
acessibilidade), `web/src/App.test.tsx` (as respostas de referência pela API falsa) e `src/agents/prompts.test.ts` (regra de
formato)

**Target Platform**: navegadores atuais (a tela da 017, local ou no Pages)

**Project Type**: web app (servidor em `src/`, tela em `web/`)

**Performance Goals**: tabela de 50 linhas formatada em menos de 1 s (SC-005; medido 8 ms, R1)

**Constraints**: nenhum HTML do modelo interpretado, nenhuma requisição a partir da resposta, só tokens existentes, 320px e zoom de
200% sem rolagem da página, axe sem violações nos dois temas

**Scale/Scope**: 1 componente com teste, CSS da resposta, 2 respostas na API falsa, 1 regra em `OPS_RULES`, 1 linha na spec da
017, `CLAUDE.md`

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Princípio | Situação |
|---|---|
| I. Agent-First | A orientação de formato entra pelas instruções do agente (`OPS_RULES`), não por pós-processamento no servidor. |
| II. Camadas | `web/` fica fora das camadas e não importa `src/` (o `Answer` só recebe texto). No servidor, só muda o texto de `prompts.ts`, na camada Agent. |
| III. Validação na fronteira | A resposta já chega validada pelos schemas zod da tela (`web/src/api/schemas.ts`). O Markdown é tratado como dado não confiável: nenhum HTML interpretado, URLs filtradas por `safeHref`. |
| IV. Erros como classes | Nenhum erro novo: Markdown malformado vira texto, sem exceção. |
| V. Test-First | `Answer.test.tsx` e o teste da regra em `prompts.test.ts` nascem antes do código, com os casos do [contrato](./contracts/answer.md). |
| VI. Funções puras | `safeHref` é pura; o `Answer` só transforma texto em elementos, sem efeito. |
| VII. Sem secrets | Nada de ambiente ou chave; nenhuma requisição a partir da resposta. |
| Stack | Node 22, `node:test` + tsx, zod. As duas bibliotecas novas ficam só na tela, que já tem React; a tabela de stack da constituição não cobre bibliotecas de interface. |
| Quality gates | `npm run typecheck` e `npm test` verdes. |
| `git push` com aprovação manual | Mantido. |

Sem violações. **Re-check pós-design**: igual. O design acrescentou só as duas dependências previstas na tela, justificadas em R1.

## Project Structure

### Documentation (this feature)

```text
specs/019-formatted-answer/
├── plan.md
├── research.md          # R1 biblioteca; R2 HTML; R3 links; R4 imagens; R5 títulos; R6 quebras; R7 rolagem; R8 regra; R9 local
├── data-model.md        # resposta, elemento formatado, regra de formato
├── quickstart.md
├── contracts/
│   └── answer.md        # Markdown → elemento, regras de segurança, CSS, respostas de referência
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
web/
├── package.json                       # + react-markdown, remark-gfm (dependencies)
└── src/
    ├── components/
    │   ├── Answer.tsx                 # novo: Markdown → React, safeHref, componentes de link, imagem, título, tabela, pre
    │   ├── Answer.test.tsx            # novo: contrato answer.md, amostras hostis, axe nos dois temas
    │   └── Conversation.tsx           # a entrada assistant usa <Answer>; a do usuário continua <p className="prose">
    ├── styles/app.css                 # estilos .answer (tokens existentes)
    ├── testing/fake-api.ts            # respostas "formatação" e "conteúdo hostil"
    └── App.test.tsx                   # a resposta de referência aparece formatada pela tela inteira

src/agents/
├── prompts.ts                         # + regra de formato em OPS_RULES
└── prompts.test.ts                    # + teste do texto da regra

specs/017-war-room-web/spec.md         # a suposição "sem formatação de Markdown" aponta a 019
CLAUDE.md                              # regra de segurança da resposta formatada; dependência na Stack
package-lock.json                      # atualizado pelo npm install
```

**Structure Decision**: a formatação mora num componente só, o único que importa a biblioteca, para que a revisão de segurança
tenha um ponto (R9). O servidor muda só no texto das instruções.

## Complexity Tracking

Sem violações a justificar.
