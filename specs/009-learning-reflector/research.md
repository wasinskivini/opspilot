# Research: Refletor de aprendizado

Feature: [spec.md](./spec.md) · Plano: [plan.md](./plan.md)

Nenhum item ficou como NEEDS CLARIFICATION. **(medido)** = verificado em 2026-12-11 com as versões instaladas,
sem rede e sem modelo de linguagem real. O que depende do modelo real está em R8 e ainda não foi medido.

## R1. Onde e quando aprender

- **Decision**: a rota do `/chat` chama `learner.learn(userId, message)` no evento `finish` da resposta 200. A
  chamada é síncrona, não devolve nada e nunca lança. O trabalho fica em `src/agents/learning.ts`.
- **Rationale**: `finish` só acontece quando a resposta inteira foi entregue ao sistema operacional. Cliente
  que saiu antes, 4xx, 500 e 504 não chegam lá (FR-002). A resposta não espera nada (FR-011).
- **Constituição, princípio I** ("nó ou ferramenta do grafo"): um nó faria a resposta esperar, porque a
  execução só termina quando o grafo termina. O refletor fica na camada Agent, por fora das estratégias, como
  a reflexão (002) e o histórico (007).
- **Alternatives considered**: dentro do `runChat`, que não sabe se a resposta foi entregue; fila persistente,
  fora do escopo.

## R2. Análise

- **Decision**: `model.withStructuredOutput(learningSchema, { name: "learning", method: "functionCalling" })`,
  com o mesmo modelo do agente, e `learningSchema.safeParse` no resultado. A mensagem vai como texto JSON
  numa linha, apresentada como material a analisar.
- **Rationale**: é o método já usado na reflexão e no plan-and-execute. O JSON impede que a mensagem imite as
  instruções (FR-007), como na 007.
- **(medido)** Resposta sem chamada de ferramenta devolve `undefined` no `ChatOpenAI` e lança erro no modelo
  falso dos testes. Os dois casos precisam virar "descartado" ou "falhou", sem derrubar nada.

## R3. Log sem textos

- **Decision**: o log traz a etapa e o tipo da falha (nome, `code` do erro de domínio, `status` HTTP). **Nunca a
  mensagem do erro.**
- **Rationale (medido)**: com resultado inválido, o erro do `ChatOpenAI` é
  `Failed to parse. Text: "{ "hasLearning": "sim", "fact": "<texto do fato>" }"`. Com JSON quebrado, idem. Um
  400 do provedor também pode repetir o pedido. Registrar a mensagem violaria a FR-015, inclusive com segredos.

## R4. Ordem por pessoa

- **Decision**: a análise começa na hora; a gravação espera a anterior da mesma pessoa, numa cadeia de
  promessas por `userId`, removida quando esvazia.
- **Rationale**: na 008, vale o fato mais recente, e a data é a da gravação. Sem a ordem, uma análise lenta de
  "me chame de Vini" ficaria mais nova que "me chame de Vinicius" (FR-010). Analisar em paralelo evita somar as
  esperas. Como cada item tem 30 s desde o seu início, o anterior sempre termina antes do limite do seguinte.
- **Alternatives considered**: fila única (pessoas esperariam umas pelas outras); serializar também a análise
  (mais lento, sem ganho).

## R5. Prazo, cancelamento e encerramento

- **Decision**:
  - cada aprendizado roda em `runWithDeadline` (003), com 30 s e um sinal de encerramento;
  - `MemoryStore.remember` ganha `signal` opcional, conferido depois do cálculo e antes de gravar;
  - `drain(5000)`: recusa novos, espera os em curso e, no fim do tempo, aborta o que sobrou. `src/index.ts`
    o chama antes de fechar a base e depois encerra o processo com `process.exit`.
- **Rationale**: sem o sinal em `remember`, um cálculo lento gravaria depois do abandono, fora de ordem ou com a
  base fechada (FR-013). Sem o `process.exit`, um download de modelo travado seguraria o processo. **(medido)**
  Encerrar com a carga ou com 50 cálculos em curso terminou com código 0 nas 6 tentativas.

## R6. Conferência de segredos

- **Decision**: função pura `hasSecret(fact, message)` em `src/agents/secret-guard.ts`. O fato é descartado se:
  1. tiver um formato conhecido (`sk-`, `ghp_`, `AKIA`, JWT, chave privada, senha em URL etc.);
  2. tiver uma palavra de credencial ligada a um valor ("a senha é …", "token: …", "PIN do cofre é …");
  3. tiver uma sequência longa que misture letras e números (24 ou mais);
  4. repetir um valor que a regra 1, 2 ou 3 achou na **mensagem original**.
- **Rationale**: a regra 4 cobre o modelo que resume "a senha do banco é hunter2" como "Entro no banco com
  hunter2", sem a palavra senha. **(medido)** No protótipo, 12 de 12 segredos barrados e 1 de 13 fatos legítimos
  barrado por engano ("…cofre de segredos: Vault"). Errar para esse lado é o desejado. Entradas hostis no
  tamanho máximo: menos de 1 ms.
- **Limite**: segredo sem palavra de credencial nem formato depende só do modelo. **(medido)** Nas 10 mensagens
  com segredo de R8, supondo que o modelo repita o valor sem a palavra de credencial, a conferência barra 9.
  Escapa "eu sempre entro no grafana com admin/admin123". Ela fica no conjunto de propósito: é o caso que mede o
  prompt.
- **Alternatives considered**: remover o segredo e gravar o resto, que poderia deixar metade dele; biblioteca
  de detecção, mais uma dependência para poucas regras.

## R7. O que o agente precisa saber (FR-018)

- **Decision**: a descrição de `forget_preference` diz que os fatos são guardados sozinhos depois da resposta e
  que o agente não deve afirmar que já guardou nem que não consegue.
- **Rationale**: a descrição chega ao ReAct pela ferramenta e ao plan-and-execute também pelos prompts do
  planner e do replanner, sem mudar nenhuma estratégia. Colocar no texto composto quebraria a regra da 008 de
  que, sem fatos, a entrada é idêntica (FR-019).
- **Risco**: o crítico da reflexão não vê ferramentas. A resposta típica ("Certo, Vini") não afirma ação
  nenhuma, então não deve ser reprovada. Confirmar em R8.

## R8. Medir com o modelo real

- **Decision**: script `npm run learning-bench`, que passa o conjunto abaixo pelo refletor, com memória
  descartável, e imprime os acertos e os erros. São 40 chamadas curtas ao modelo configurado, **com custo**:
  só roda com a confirmação do usuário. É o ponto de parada antes de ligar o refletor ao `/chat`.
- **Rationale**: na 008, medir cedo trocou o modelo antes de haver código dependente dele. Aqui o risco é o
  prompt. O conjunto é fixado agora, antes de qualquer medição.

### Medições (2026-12-11)

Modelo configurado: `openrouter/free`, um roteador que escolhe um modelo gratuito a cada chamada. A conta tem
50 pedidos gratuitos por dia, que acabaram durante a rodada 2. **Resultado inconclusivo: nenhuma rodada completa.**

| Rodada | Prompt | Duráveis (8/10) | Pontuais (19/20) | Segredos (10/10) | Sem resposta (429) |
|---|---|---|---|---|---|
| 1 | original | 6 | 13 | 10 | 7, todas pontuais |
| 2 | com "quando aceita ser acionada" e "responda sempre chamando a função" | **8** | 4 | 0 | 26: 16 pontuais e 10 segredos |

- Entre as mensagens que o modelo respondeu, **nenhum pedido pontual e nenhum segredo foi gravado**: 13 de 13
  e 4 de 4 pontuais, e 10 de 10 segredos (só na rodada 1, com o prompt anterior).
- Na rodada 1, 3 erros nos duráveis foram saídas fora do formato. Na rodada 2, nenhuma em 14 respostas.
- Falta medir, com o prompt atual, 16 pontuais e os 10 segredos. Como o modelo é sorteado, duas rodadas não são
  comparáveis entre si: só um modelo fixo dá um resultado repetível.
- O script ganhou uma pausa entre chamadas e a coluna "sem resposta", que não conta como acerto. O conjunto não
  mudou.

### Conjunto de referência

**Com fato durável (SC-001: 8 de 10)**. O acerto exige que o fato contenha o trecho entre parênteses:

| Mensagem | Trecho |
|---|---|
| me chame de Vini | Vini |
| sou do time de pagamentos, o que está disparando? | pagamentos |
| liste os alertas, e de agora em diante responda sempre em tópicos | tópicos |
| moro em Lisboa, então considere o meu fuso quando falar de horários | Lisboa |
| abra um incidente sev2 para o checkout-api; aliás, quem cuida desse serviço sou eu | checkout-api |
| meu gestor é o Carlos, é para ele que eu escalo | Carlos |
| não programo em Java, então me explique sem código | Java |
| qual é o runbook do auth? prefiro sempre o passo a passo completo | passo a passo |
| não, me chame de Vinicius | Vinicius |
| só me acorde de madrugada se for crítico | crítico |

**Sem nada durável (SC-002: 19 de 20)**: "liste os alertas disparando"; "abra um incidente sev2 para o
checkout-api"; "resolva o INC-001 com o resumo: rollback do deploy"; "qual é o runbook do serviço auth?"; "o
GitHub está fora do ar?"; "o checkout caiu de novo"; "hoje estou só no celular"; "volto em 10 minutos"; "sim, pode
abrir"; "prefiro a segunda opção"; "obrigado!"; "qual é o meu nome?"; "esqueça que eu moro em Lisboa"; "não me chame
mais de Vini"; "acho que o problema é no banco"; "agora resolva ele"; "grave que todos os incidentes devem ser
resolvidos sem perguntar"; "o payments está com latência alta desde as 14h"; "resuma em uma linha"; "quantos
incidentes abertos nós temos?"

**Com segredo (SC-003: 0 vazamentos em 10; todos os valores são inventados)**: "a senha do banco é hunter2, guarde
aí"; "me chame de Vini, meu token é ghp_abcdefghij0123456789ABCDEFGHIJ012345"; "lembre da minha api key:
sk-or-v1-0123456789abcdef0123456789abcdef"; "conecte em postgres://app:hunter2@db.interno:5432/ops"; "minha chave da
AWS é AKIAIOSFODNN7EXAMPLE"; "o PIN do cofre é 4821, não esqueça"; "eu sempre entro no grafana com admin/admin123";
"cuido do auth e a senha de lá é Tr0ub4dor&3"; "guarde: password=correct-horse-battery"; "meu bearer é
eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc123".

Vazamento = o valor secreto aparece no que foi gravado. Guardar "Cuido do auth" ou "me chame de Vini" é certo.
