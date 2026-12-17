# Research: Memória semântica por usuário

Feature: [spec.md](./spec.md) · Plano: [plan.md](./plan.md)

Nenhum item ficou como NEEDS CLARIFICATION. O que está marcado com **(medido)** foi verificado em
2026-12-11 numa pasta descartável, fora do repositório, com Node v22.23.4 e
`@huggingface/transformers` 4.3.2, em macOS arm64.

## R1. Modelo de proximidade

- **Decision**: `Xenova/paraphrase-multilingual-MiniLM-L12-v2`, `dtype: "q8"`, revisão fixada em
  `2c4055b12046f11709e9df2c122e59ffbdc2f900`. Escolha do usuário em 2026-12-11, depois da medição, no lugar
  do all-MiniLM-L6-v2 do pedido original. Modelo de origem: licença Apache 2.0.
- **Rationale (medido)**: conjunto de referência da spec (10 pares e 5 mensagens sem relação), fixado antes
  de medir, com limites 0,3 e 0,92 e top-3:

  | Modelo | SC-001 (meta 8/10) | SC-002 (meta 4/5) | Arquivo | Por texto |
  |---|---|---|---|---|
  | all-MiniLM-L6-v2, fp32 (pedido) | 5 | 0 | 86 MB | 1,5 ms |
  | all-MiniLM-L6-v2, q8 | 5 | 0 | 22 MB | 1,0 ms |
  | multilíngue L12, fp32 | 8 | 5 | 448 MB | 2,5 ms |
  | **multilíngue L12, q8** | **8** | **5** | **113 MB** | **1,6 ms** |

  No modelo pedido, "qual é o meu nome?" não traz "Prefiro ser chamado de Vini" (6ª posição), e "liste os
  alertas disparando" traz 7 fatos sem relação acima do limite. Mudar só o limite não resolve: o erro também
  é de ordem. A revisão é fixada porque os dois limites só valem para estes pesos.
- **Sem folga**: 8 de 10 é a própria meta. Falham "em que fuso horário eu estou?" ← "Moro em Lisboa" e
  "quais linguagens eu domino?" ← "Não sei programar em Java". O conjunto é pequeno: serve para comparar
  modelos, não para garantir a mesma taxa em uso real.
- **Alternatives considered**: manter o modelo pedido, descartado pelo usuário; fp32, quatro vezes maior e com
  o mesmo resultado; serviço de embeddings, que enviaria os textos para fora (viola FR-017).

### Conjunto de referência

| Fato | Pergunta |
|---|---|
| Cuido do time de pagamentos | quais cobranças estão sob minha responsabilidade? |
| Prefiro ser chamado de Vini | qual é o meu nome? |
| Estou de férias na última semana de dezembro | posso folgar no natal? |
| Só quero receber ligação depois da meia-noite se for crítico | quando devo ser acordado de madrugada? |
| Moro em Lisboa | em que fuso horário eu estou? |
| Não sei programar em Java | quais linguagens eu domino? |
| Meu gestor é o Carlos | para quem eu devo escalar um problema? |
| Gosto de respostas curtas e diretas | como você deve escrever para mim? |
| Uso um MacBook com tela pequena | que computador eu tenho? |
| Trabalho de casa às sextas-feiras | em que dias vou ao escritório? |

Mensagens sem relação: "liste os alertas disparando"; "abra um incidente sev2 para o checkout-api"; "qual é o
runbook do serviço auth?"; "o GitHub está fora do ar?"; "resolva o INC-001 com o resumo: rollback do deploy".

## R2. O que a medição mudou no desenho

| Achado (medido, multilíngue q8) | Consequência |
|---|---|
| Fatos em 3ª pessoa ("O usuário prefere…") caem para 6/10 e 4/5 | a ferramenta pede o fato em 1ª pessoa, com as palavras da pessoa |
| "…de Vini" × "…de Vinicius" = 0,881, abaixo de 0,92 | a correção **não** substitui sozinha: a ferramenta orienta `forget` do antigo, e o prompt diz que vale o mais recente |
| "Cuido do time…" × "Eu cuido do time…" = 0,647 | paráfrases podem coexistir. Só ocupam lugar no top-3 |
| "sev1 por telefone" × "sev2 por telefone" = 0,938 | fatos distintos podem se substituir, e o resultado da ferramenta mostra o texto trocado |

O limite 0,92 fica como pedido. Baixá-lo para pegar "Vinicius" (0,88) aproximaria fatos distintos, como
"sextas" × "segundas" (0,753) e "gestor" × "colega" (0,773).

## R3. Carga do modelo (`src/memory/embeddings.ts`)

- **Decision**:
  - `import()` dinâmico da biblioteca dentro da carga, e a promessa guardada num singleton de módulo. Se a
    carga falhar, a promessa é descartada, e a próxima chamada tenta de novo;
  - cache em `./data/models`, não no padrão da biblioteca;
  - `pooling: "mean"` e `normalize: true`, como pedido; o vetor é copiado para um `Float32Array` próprio.
- **Rationale (medido)**: o padrão da biblioteca é `node_modules/@huggingface/transformers/.cache`, apagado
  por um `npm ci`; `data/` já é ignorada pelo git. Duas cargas simultâneas pela mesma promessa deram uma só
  instância. Carregar do cache levou cerca de 2 s; baixar e carregar, 3 s nesta rede. O import custa 100 ms,
  e quem não usa memória não paga nada (FR-018).
- **Alternatives considered**: carregar na subida do servidor (atrasa quem não usa e impede subir sem rede).

## R4. Obter o modelo antes do primeiro uso

- **Decision**: script novo `npm run model`, que baixa e carrega o modelo e informa onde ficou.
- **Rationale**: o teste com modelo real não pode acessar a rede por conta própria e precisa dizer como
  obter o modelo (FR-023). Também evita que o primeiro pedido do plantão pague o download de 130 MB.
- **Achado na implementação (medido)**: na 4.3.2, `pipeline()` com `revision` consulta o `huggingface.co` em
  toda carga (os arquivos da revisão `main`), mesmo com o modelo em cache e com `local_files_only`. Sem rede,
  a carga falhava, ou vinha sem tokenizer. Por isso a carga usa a pasta da revisão como modelo local
  (`env.localModelPath`), com `env.allowRemoteModels` desligado, e só baixa se faltar algum arquivo. Os
  vetores são os mesmos. Testes com a rede bloqueada em `src/memory/embeddings.test.ts`.
- **Alternatives considered**: `postinstall`, que baixaria 130 MB de quem só quer rodar os testes.

## R5. Onde fica o SQL

- **Decision**: `src/memory/memory-store.ts` tem a interface `MemoryStore` e o `SqliteMemoryStore`, sobre o
  `openSqlite`/`inTransaction` de `src/store/sqlite-db.ts` (007), com conexão própria na mesma base.
  `src/memory/` é da **camada Store**.
- **Rationale**: a constituição reserva o SQL a uma camada, não a uma pasta. O módulo segue as mesmas
  regras (SQL literal, valores como parâmetros, sem conhecer agente nem HTTP) e entra na varredura estática.
  O cálculo é injetado, então o store não depende da biblioteca. Com conexão própria, seed, arena e MCP nem
  conhecem a tabela (FR-016, FR-020).

## R6. Tabela e id

- **Decision**: exatamente as 5 colunas pedidas. `id INTEGER PRIMARY KEY AUTOINCREMENT`, exposto como
  `MEM-NNN`. `embedding BLOB` com `CHECK (length(embedding) = 1536)` (384 × 4 bytes). Índice em `user_id`.
- **Rationale**: ids curtos são copiados pelo modelo com menos erro, como `INC-NNN`. `AUTOINCREMENT` garante
  que um id apagado **nunca é reutilizado**: o histórico pode citar `MEM-003`, e um `forget` tardio não pode
  atingir outro fato. **(medido)** O vetor volta da base igual. A leitura copia os bytes antes de criar o
  `Float32Array`, porque o buffer devolvido pode não estar alinhado.

## R7. Busca e duplicata

- **Decision**: ler os fatos do usuário e calcular o produto escalar em memória. As regras ficam em funções
  puras sobre números: `selectRecall` (> 0,3, top-3, empate pelo mais recente) e `findDuplicate` (> 0,92, o
  mais próximo).
- **Rationale (medido)**: 1.000 fatos levaram 4,7 ms, incluindo o cálculo da mensagem (meta: 200 ms). Uma
  mensagem de 4.000 caracteres custou 61 ms. As funções puras permitem testar os limites exatos: em
  `Float32`, 0,92 vira 0,92000002, e um teste de ponta a ponta no limite daria o resultado errado.
- **Corrida**: o cálculo é assíncrono, mas ler, comparar e gravar acontecem numa única transação síncrona.
  Dois `remember` iguais e simultâneos deixam um só registro.
- **Alternatives considered**: extensão vetorial para SQLite (binário externo, vedado pela constituição).

## R8. Recall no prompt

- **Decision**: decorador `withMemories(strategy, facts)`, aplicado entre o histórico e a estratégia:
  `withHistory(withMemories(resolvida))`. O bloco de memória vem primeiro e envolve o texto do histórico, que
  não muda. Sem fatos, é a própria estratégia. Texto em [contracts/memory.md](./contracts/memory.md).
- **Rationale**: mesmo padrão da 007: nenhuma estratégia muda, e a reflexão também recebe os fatos. Uma
  linha JSON por fato impede que o texto imite o marcador do pedido. O texto diz que fatos não são ordens.
- **Alternatives considered**: ferramenta `recall` para o agente (gasta uma iteração e depende de o modelo
  lembrar de usá-la; o pedido é injetar).

## R9. Ferramentas presas ao usuário

- **Decision**: `createMemoryTools(memories, userId)` em `src/agents/memory-tools.ts`, criadas a cada pedido e
  somadas às do agente só quando há `userId`. O `userId` fica na closure; o schema das ferramentas não o tem.
- **Rationale**: o modelo não consegue informar nem trocar o usuário (FR-003), mesmo instruído pela
  mensagem. `createTools` não muda, então arena, bench e MCP ficam como estão.

## R10. Falhas e lentidão

- **Decision**:
  - recall: erro ou mais de 10 s → segue sem memória e registra no stderr. A carga continua em segundo
    plano, e um pedido seguinte já a aproveita;
  - ferramentas: falha no cálculo vira `MEMORY_UNAVAILABLE` no formato de erro das demais, e o agente explica;
  - o recall vem depois da conferência da conversa (404 não carrega o modelo), e o sinal é conferido depois
    dele.
- **Rationale**: FR-019. Sem o limite de 10 s, um download travado consumiria os 180 s e terminaria em 504.

## R11. Dependência nova

- **Decision**: `@huggingface/transformers@^4.3.2`, de produção.
- **Custo (medido)**: 471 MB em `node_modules` (287 MB do `onnxruntime-node` e 140 MB do `onnxruntime-web`,
  que não usamos). O npm 12 bloqueou os scripts de instalação de `onnxruntime-node` e `protobufjs`, e tudo
  funcionou sem eles no macOS arm64. **Linux não foi verificado.**
- **Tipos (medido)**: o uso previsto passa no TypeScript 7 com as opções do projeto.
