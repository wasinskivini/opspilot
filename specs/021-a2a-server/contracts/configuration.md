# Contrato: configuração do A2A

Só o servidor HTTP (`npm run dev`) lê estas variáveis, sempre na subida, com zod (`loadA2aEnv`, `src/config/env.ts`). Um
valor inválido impede a subida com exit code 2 e a mensagem de `ConfigError`, que cita a variável e a posição do item,
nunca o valor.

| Variável | Padrão | Formato |
|---|---|---|
| `OPSPILOT_A2A_CLIENTS` | vazia, o que deixa o A2A desabilitado | Itens `nome:permissão:chave` separados por vírgula, com espaços em volta de cada item ignorados |
| `OPSPILOT_A2A_TASKS_PER_HOUR` | `30` | Inteiro de 1 a 1000, por cliente, numa janela móvel de 60 min |
| `OPSPILOT_A2A_URL` | `http://{HOST}:{PORT}/a2a` | URL absoluta `http` ou `https`, publicada no cartão |

Regras de `OPSPILOT_A2A_CLIENTS`:

- `nome`: `^[a-z][a-z0-9-]{1,31}$`.
- `permissão`: `read` ou `write`.
- `chave`: `^[A-Za-z0-9_-]{32,256}$`. Para gerar: `openssl rand -hex 32`.
- Nome repetido ou chave repetida impedem a subida.

Exemplos de mensagem de erro (o valor nunca aparece):

- `OPSPILOT_A2A_CLIENTS: o item 2 deve ser nome:permissão:chave, com permissão read ou write e chave de 32 a 256 caracteres (letras, números, _ e -)`
- `OPSPILOT_A2A_CLIENTS: os itens 1 e 3 têm a mesma chave`
- `OPSPILOT_A2A_CLIENTS: os itens 2 e 4 têm o mesmo nome`

Na subida, com o A2A habilitado:

- A linha de inicialização ganha `A2A: N clientes (R leitura, W escrita)`, sem nomes.
- Se `HOST` não é `127.0.0.1`, `::1` nem `localhost`, sai `a2a.insecure_host`, porque as chaves trafegariam sem cifra
  (FR-019).

`.env.example` ganha o bloco abaixo, comentado:

```text
# A2A (Agent2Agent 1.0): outros agentes chamam o ops-pilot em POST /a2a, com uma chave cada. Vazio: A2A desabilitado.
# Itens nome:permissão:chave separados por vírgula; permissão read (só consulta) ou write (abre e resolve incidentes);
# chave de 32 a 256 caracteres (gere com `openssl rand -hex 32`). Fora do 127.0.0.1, use um proxy com TLS.
# OPSPILOT_A2A_CLIENTS=deploy:read:<chave>,orquestrador:write:<outra-chave>
# Tarefas por cliente por hora (padrão 30) e o endereço publicado no cartão (padrão http://HOST:PORT/a2a).
# OPSPILOT_A2A_TASKS_PER_HOUR=30
# OPSPILOT_A2A_URL=https://opspilot.exemplo.com/a2a
```
