# Feature Specification: Resposta formatada na war room

**Feature Branch**: `019-formatted-answer`

**Created**: 2026-12-17

**Status**: Draft

**Input**: User description: "Resposta do agente formatada na war room (web/): renderizar o Markdown da resposta (listas, negrito, tabelas, código) de forma segura, sem interpretar HTML do modelo, links só http/https, sem imagens; visual pelo guia de design (tokens, tabelas rolando no próprio contêiner, 320px, temas claro e escuro); ajuste no OPS_RULES pedindo Markdown simples (alertas em lista ou tabela, severidade por extenso). Reverte a suposição da 017 (\"sem formatação de Markdown\"). Servidor e contrato do /chat não mudam."

## Contexto

O modelo responde em Markdown, e a war room mostra esse texto cru: o plantonista vê `**`, `-` e `|---|` no lugar de negrito,
listas e tabelas. A 017 decidiu isso numa suposição ("exibido com as quebras de linha preservadas, sem formatação de Markdown"),
sem pesquisa por trás. Esta feature passa a mostrar a resposta do copiloto formatada, sem abrir uma porta para conteúdo ativo, e
pede ao agente um Markdown simples e previsível.

O servidor, o contrato do `/chat` e o texto guardado não mudam: a formatação acontece só na tela.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Ler a resposta formatada (Priority: P1)

O plantonista pergunta "quais alertas existem?" e a resposta aparece com a estrutura que o copiloto escreveu: lista ou tabela de
alertas, severidade em destaque, nomes de serviço e comandos em fonte de código, parágrafos separados. Nenhuma marca de formatação
aparece crua.

**Why this priority**: É o pedido. De madrugada, uma tabela legível responde "o que está quebrado e qual a gravidade" num relance;
um bloco de asteriscos e barras não.

**Independent Test**: Pela API falsa, pedir a resposta de referência com lista, tabela, negrito, código e link: tudo aparece
formatado, sem nenhuma marca de Markdown visível, nos temas claro e escuro.

**Acceptance Scenarios**:

1. **Given** uma resposta com lista, negrito e código, **When** ela chega, **Then** aparece como lista, texto em destaque e trecho
   de código, sem `**`, `` ` `` nem `- ` no início das linhas.
2. **Given** uma resposta com tabela, **When** ela chega, **Then** aparece como tabela, com cabeçalho; e, quando é mais larga que a
   tela, rola na horizontal dentro da própria caixa, sem a página inteira rolar de lado.
3. **Given** uma resposta parcial (`stoppedBy` diferente de `answer`), **Then** ela é formatada do mesmo jeito, com o aviso de
   parcial acima.
4. **Given** uma resposta sem nenhuma marca de Markdown, **Then** aparece como hoje: parágrafos, com as quebras de linha
   preservadas.
5. **Given** a mensagem que o próprio plantonista digitou, **Then** ela continua exatamente como foi escrita, sem formatação.

---

### User Story 2 - Nada que o modelo escreve vira conteúdo ativo (Priority: P1)

A resposta pode repetir texto vindo de fora (páginas de status, runbooks, alertas, memórias), e o modelo pode ser induzido a
escrever HTML ou links perigosos. A tela mostra esse conteúdo como texto e nunca executa nada, nunca carrega nada de fora e nunca
cria um link que rode código.

**Why this priority**: A API não tem autenticação, e a tela fala com ela de dentro do navegador do plantonista. Um script injetado
na tela poderia abrir ou resolver incidentes em nome dele. A formatação só vale se não abrir essa porta.

**Independent Test**: Pela API falsa, receber respostas com `<script>`, `<img onerror>`, `<iframe>`, imagem em Markdown e links
`javascript:` e `data:`: nada executa, nenhuma requisição sai da tela, o HTML aparece como texto e os links perigosos ficam sem
destino.

**Acceptance Scenarios**:

1. **Given** uma resposta com HTML (`<script>`, `<img onerror=...>`, `<iframe>`, `<style>`), **Then** ele aparece como texto
   literal, e nenhum elemento novo é criado a partir dele.
2. **Given** um link com destino `http:` ou `https:`, **Then** ele é clicável, abre fora da tela e não dá à página aberta acesso à
   tela.
3. **Given** um link com qualquer outro destino (`javascript:`, `data:`, `vbscript:`, `file:`, relativo), **Then** o texto do
   link aparece, sem destino.
4. **Given** uma imagem em Markdown, **Then** nada é carregado: aparece só o texto alternativo, como texto.

---

### User Story 3 - O copiloto escreve num formato previsível (Priority: P2)

As instruções do agente pedem Markdown simples: listas e tabelas para alertas e incidentes, a severidade escrita por extenso e
sempre rotulada, sem títulos grandes, sem HTML e sem imagens. Assim a resposta formatada fica parecida de uma pergunta para outra.

**Why this priority**: A tela formata o que vier, mas sem orientação o modelo varia entre parágrafo corrido, tabela e títulos
enormes. Vale depois da P1, porque sozinha não muda o que o plantonista vê.

**Independent Test**: As instruções do agente, em todas as rotas do `/chat`, contêm a regra de formato, verificada por teste do
texto. Com o modelo real (opcional, gasta cota), perguntar pelos alertas e ver lista ou tabela com a severidade rotulada.

**Acceptance Scenarios**:

1. **Given** qualquer rota do `/chat` (react, reflexão, cada prompt do plan-and-execute), **Then** as instruções pedem o formato
   simples, junto com a regra de ordem por urgência que já existe.
2. **Given** a regra de formato, **Then** ela não contradiz a ordem por urgência nem pede para omitir alertas.

---

### Edge Cases

- **Markdown incompleto**: uma resposta parcial pode parar no meio de uma tabela, de um bloco de código ou de um negrito. A tela
  mostra o que der para formatar e o resto como texto, sem quebrar a conversa nem esconder o conteúdo.
- **Títulos**: um `#` na resposta não pode competir com o título da página (um `h1` por tela). Títulos da resposta ficam abaixo da
  hierarquia da página e no tamanho de texto da escala.
- **Linha de código longa**: rola na horizontal dentro do próprio bloco, como as tabelas.
- **Tabela grande** (dezenas de linhas): aparece inteira, sem travar a tela.
- **Leitor de tela**: a resposta continua anunciada na região `role="log"`; a tabela tem cabeçalho de verdade, e a lista é lista.
- **Respostas antigas** na mesma sessão: são formatadas do mesmo jeito, porque o texto guardado é o mesmo.
- **"Ver raciocínio"**: o trace continua como hoje, como detalhe técnico, sem formatação de Markdown.
- **Outros clientes** (curl, MCP, arena): recebem o mesmo texto de antes; só a regra de formato nas instruções muda o estilo do
  que o modelo escreve.

## Requirements *(mandatory)*

### Functional Requirements

**Formatação**

- **FR-001**: A resposta do copiloto MUST ser exibida formatada: parágrafos, negrito, itálico, listas (com e sem número,
  inclusive aninhadas), tabelas, código em linha, blocos de código, citações, títulos e links.
- **FR-002**: A formatação MUST valer para as respostas completas e parciais, e MUST NOT valer para a mensagem digitada pelo
  plantonista nem para o trace em "ver raciocínio".
- **FR-003**: Uma resposta sem marcas de Markdown MUST aparecer como hoje, com os parágrafos e as quebras de linha preservados.
- **FR-004**: Markdown incompleto ou malformado MUST NOT esconder conteúdo nem quebrar a tela: o que não puder ser formatado
  aparece como texto.

**Segurança**

- **FR-005**: HTML presente na resposta MUST aparecer como texto literal, nunca interpretado.
- **FR-006**: Links MUST ter destino só quando ele começa com `http:` ou `https:`; qualquer outro destino MUST ficar sem link,
  mantendo o texto visível.
- **FR-007**: Links MUST abrir fora da tela e sem dar à página aberta acesso a ela nem saber de onde veio o clique.
- **FR-008**: Imagens MUST NOT ser carregadas; no lugar, aparece o texto alternativo como texto.
- **FR-009**: A formatação MUST NOT fazer nenhuma requisição de rede nem executar nenhum código vindo da resposta.

**Visual e acessibilidade** (guia `.github/instructions/design.instructions.md`)

- **FR-010**: Os elementos formatados MUST usar só os tokens de cor, espaço e texto existentes, nos dois temas, com contraste AA.
- **FR-011**: Títulos da resposta MUST ficar abaixo do título da página na hierarquia e usar tamanhos da escala do guia.
- **FR-012**: Tabelas e blocos de código mais largos que a tela MUST rolar na horizontal dentro do próprio contêiner; a página
  MUST NOT rolar de lado a 320px nem com zoom de 200%.
- **FR-013**: Números em tabelas MUST usar algarismos de largura fixa.
- **FR-014**: O texto corrido MUST manter o limite de 70 caracteres por linha; tabelas e código podem ocupar a largura da área.
- **FR-015**: Listas e tabelas MUST ser listas e tabelas de verdade para leitores de tela, com cabeçalho nas tabelas, e a resposta
  MUST continuar na região de anúncio da conversa.
- **FR-016**: Links MUST ser distinguíveis do texto por mais do que a cor e ter foco visível pelo teclado.

**Instruções do agente**

- **FR-017**: As instruções de operação do agente (comuns a todas as rotas do `/chat`) MUST pedir Markdown simples: alertas e
  incidentes em lista ou tabela, severidade por extenso e rotulada (para não confundir com o tier do serviço), no máximo um nível
  de título pequeno, sem HTML e sem imagens.
- **FR-018**: A regra de formato MUST conviver com a regra de ordem por urgência, sem contradizê-la.

**Ferramentas de desenvolvimento e registro**

- **FR-019**: A API falsa da tela MUST ter uma resposta de referência com todos os elementos de FR-001 e uma com o conteúdo
  hostil de US2, para ver e testar a formatação sem modelo e sem custo.
- **FR-020**: A suposição da 017 ("sem formatação de Markdown") MUST ser atualizada para apontar esta feature, e o `CLAUDE.md`
  MUST registrar a regra de segurança da formatação.

### Key Entities

- **Resposta do copiloto**: o texto que o `/chat` devolve, igual ao de hoje. Escrito em Markdown simples; formatado só na tela.
- **Regra de formato**: parte das instruções de operação do agente, ao lado da ordem por urgência.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Nas respostas de referência da API falsa, zero marcas de Markdown aparecem cruas na tela.
- **SC-002**: Num conjunto de pelo menos 10 amostras hostis (HTML, scripts, imagens, links com destinos não permitidos), zero
  executam código, zero carregam recurso de fora e zero viram link com destino não permitido.
- **SC-003**: A 320px de largura e com zoom de 200%, a página não rola na horizontal com a maior resposta de referência; só tabelas
  e código rolam, dentro da própria caixa.
- **SC-004**: A verificação automática de acessibilidade não acusa nenhuma violação na resposta formatada, nos temas claro e
  escuro.
- **SC-005**: Uma resposta com 50 linhas de tabela aparece em menos de 1 segundo depois de chegar, sem travar a tela.
- **SC-006**: Com o modelo real (verificação manual, opcional, gasta cota), em 5 perguntas sobre alertas e incidentes, pelo menos
  4 respostas vêm em lista ou tabela com a severidade rotulada.

## Assumptions

- **Escopo do pedido**: formatar a resposta do copiloto na tela e orientar o agente pelas instruções; servidor, contrato do
  `/chat` e texto guardado ficam como estão.
- **Markdown de referência**: o dialeto comum com tabelas e listas de tarefas (o do GitHub), que é o que os modelos escrevem.
  Fórmulas, diagramas e notas de rodapé ficam de fora e aparecem como texto.
- **Sem realce de sintaxe** nos blocos de código: fonte de código e fundo de superfície bastam para a war room.
- **Sem copiar resposta** nem copiar bloco de código nesta feature.
- **Respostas estruturadas** (cartões de alerta com selo de severidade, a partir de dados e não de texto) ficam para uma feature
  futura, porque mudam o contrato do servidor.
- **Dependência nova na tela** é aceitável se for mantida, pequena e não executar código na instalação; a escolha fica para o
  plano.
- A regra de formato só é testada pelo texto; o efeito com o modelo real é a verificação opcional de SC-006, como a regra de ordem
  por urgência.
