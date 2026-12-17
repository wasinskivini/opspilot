<!--
Sync Impact Report
- Version change: 1.0.0 → 2.0.0 (MAJOR: o banco mandatório passa de MySQL/Sequelize para SQLite
  nativo; código conforme a 1.0.0 — modelos Sequelize, driver mysql2 — deixa de ser conforme)
- Modified principles:
  - I. Agent-First Architecture: infraestrutura de suporte "Express e MySQL" → "Express e SQLite"
  - II. Camadas Explícitas: Store (Model) deixa de ser "modelos Sequelize" e passa a ser
    implementações da interface de store sobre `node:sqlite`; SQL restrito à camada Store
  - V. Test-First: testes de tools/services usam SQLite `:memory:` (ou o store em memória) e
    nunca a base de desenvolvimento
- Modified sections: Stack e Restrições Técnicas (linha Banco: SQLite via `node:sqlite`, sem ORM
  nem driver externo, só prepared statements)
- Added sections: nenhuma
- Removed sections: nenhuma
- Templates: plan/spec/tasks-template.md leem a constituição em tempo de execução; sem alteração
- Follow-up TODOs (fora do escopo desta emenda):
  - CLAUDE.md ainda cita Express + MySQL, Sequelize/mysql2, `--store mysql`, `DB_*` e
    `docker compose up -d mysql`; atualizar junto com a feature que troca o store
  - Código não conforme: `src/store/mysql.ts`, `src/store/models.ts`, dependências `sequelize` e
    `mysql2`, serviço `mysql` do `docker-compose.yml`; remover/migrar na feature do SQLite
Este relatório é material de revisão; remova-o antes de commitar.
-->

# OpsPilot Constitution

Copiloto de plantão que gerencia alertas e incidentes de produção.

## Core Principles

### I. Agent-First Architecture

O núcleo do produto é um grafo LangGraph sobre OpenRouter. Toda nova capacidade operacional
DEVE ser modelada como nó ou ferramenta do grafo antes de qualquer outra abstração. Express e
SQLite são infraestrutura de suporte, não o produto.

**Rationale**: o valor do OpsPilot está no raciocínio do agente; a infraestrutura serve a ele.

### II. Camadas Explícitas (NON-NEGOTIABLE)

Padrão MVC adaptado ao agente. Dependências fluem em uma única direção:

```text
http/cli (Controller) → agent (LangGraph graph) → tools / services (Service) → store (Model)
```

- **Controller (HTTP/CLI)**: rotas Express e comandos CLI + zod; sem lógica de negócio.
- **Agent**: grafo LangGraph, nós, edges, ferramentas; orquestra tudo.
- **Tools / Services (Service)**: funções puras que o agente chama; sem conhecimento de HTTP.
- **Store (Model)**: implementações da interface de store sobre SQLite (`node:sqlite`); único lugar
  com SQL; sem conhecimento de agente ou HTTP.

Nenhuma camada acessa a camada superior a ela.

**Rationale**: dependência em sentido único mantém cada camada testável e substituível.

### III. Validação na Fronteira (NON-NEGOTIABLE)

Toda entrada externa — HTTP body, query params, argumentos da CLI, variáveis de ambiente, saída
do LLM — DEVE ser validada com `zod` antes de entrar no agente ou no domínio. Saídas expostas
(respostas HTTP, saída da CLI) também DEVEM ser validadas com `zod`. Erros de validação são erros
de protocolo, não de negócio.

**Rationale**: dados não confiáveis (incluindo o LLM) nunca chegam ao domínio sem forma garantida.

### IV. Erros de Domínio como Classes

Erros de domínio DEVEM ser classes tipadas, nunca strings soltas. São traduzidos apenas na borda:
status HTTP no Controller, mensagem e exit code na CLI. Camadas internas NÃO conhecem status HTTP.

**Rationale**: o domínio descreve o que deu errado; a borda decide como comunicar.

### V. Test-First

Lógica nova nasce com teste. Testes usam `node:test` via `tsx`, em `src/**/*.test.ts`. Tools e
services DEVEM ser testados sem LLM real e sem tocar a base de desenvolvimento: o banco dos testes
é SQLite em `:memory:` (ou o store em memória), recriado a cada teste.

**Rationale**: em um copiloto de incidentes, regressões custam caro durante o plantão.

### VI. Funções Puras

Funções puras são o padrão. Efeitos colaterais (banco, rede, LLM, relógio) DEVEM ficar isolados
nas bordas e ser injetados como dependência.

**Rationale**: funções puras são previsíveis, testáveis e fáceis de compor como ferramentas do
agente.

### VII. Sem Secrets no Código

NUNCA commitar `.env` ou qualquer secret, e NUNCA ler o conteúdo do `.env`. Variáveis são
carregadas via `--env-file-if-exists` nativo do Node (sem dotenv). `.env.example` é a única
referência versionada.

**Rationale**: credenciais de produção e de LLM vazadas comprometem o ambiente inteiro.

## Stack e Restrições Técnicas

| Camada | Tecnologia | Restrição |
|---|---|---|
| Runtime | Node.js 22 LTS | sem downgrade |
| Linguagem | TypeScript ESM (`strict: true`) | `"type": "module"` obrigatório |
| Agente IA | LangChain + LangGraph → OpenRouter | sem chamada direta à API OpenAI |
| Validação | `zod` | única biblioteca de validação permitida |
| API | Express | sem outros frameworks HTTP |
| Banco | SQLite via `node:sqlite` (`DatabaseSync`, nativo do Node 22) | sem ORM nem driver externo; toda query por prepared statement, nunca SQL concatenado |
| Testes | `node:test` + `tsx` | sem Jest, Vitest ou similares |
| Env | `--env-file` nativo do Node | sem dotenv |

## Fluxo de Desenvolvimento

Todo trabalho segue o pipeline Spec Kit em ordem estrita:

```text
/speckit-specify → /speckit-plan → /speckit-tasks → /speckit-implement
```

Opcionais: `/speckit-clarify` antes do plan; `/speckit-analyze` antes do implement.

- Specs são versionadas em `specs/` e são pré-requisito para qualquer implementação.
- Revisão humana entre as fases. Nenhum código de feature é escrito sem spec aprovada.
- Quality gates: `npm run typecheck` e `npm test` DEVEM estar verdes antes de qualquer commit.
- `git push` só com aprovação manual.

## Governance

- Esta constituição prevalece sobre qualquer outra prática do projeto.
- Emendas são feitas via `/speckit-constitution`, com versionamento semântico:
  MAJOR para remoção ou redefinição de princípio; MINOR para princípio ou seção nova;
  PATCH para clarificação de texto. Toda emenda atualiza a data de **Last Amended**.
- Todo plan (`/speckit-plan`) e revisão de código DEVE verificar conformidade com os princípios;
  qualquer exceção precisa de justificativa registrada no plan.
- `CLAUDE.md` é o guia de desenvolvimento em tempo de execução e DEVE ficar consistente com
  esta constituição.

**Version**: 2.0.0 | **Ratified**: 2026-11-24 | **Last Amended**: 2026-12-02
