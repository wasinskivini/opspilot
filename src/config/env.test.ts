import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_CONTEXT_BUDGET } from "../context/context-builder.ts";
import {
  ConfigError,
  DEFAULT_DB_PATH,
  DEFAULT_CORS_ORIGIN,
  DEFAULT_OPENROUTER_MODEL,
  DEFAULT_A2A_TASKS_PER_HOUR,
  loadA2aEnv,
  loadContextEnv,
  loadCorsEnv,
  loadOpenRouterEnv,
  loadServerEnv,
  loadStoreEnv,
} from "./env.ts";

const SECRET = "sk-or-v1-segredo-que-nao-pode-aparecer";

function errorOf(fn: () => unknown): ConfigError {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof ConfigError, "deve lançar ConfigError");
    return e;
  }
  assert.fail("deveria ter lançado ConfigError");
}

describe("loadOpenRouterEnv", () => {
  it("lê chave e modelo", () => {
    assert.deepEqual(
      loadOpenRouterEnv({ OPENROUTER_API_KEY: SECRET, OPENROUTER_MODEL: "anthropic/claude-sonnet-4.5" }),
      { apiKey: SECRET, model: "anthropic/claude-sonnet-4.5" },
    );
  });

  it("modelo ausente ou vazio usa o padrão", () => {
    assert.equal(loadOpenRouterEnv({ OPENROUTER_API_KEY: SECRET }).model, DEFAULT_OPENROUTER_MODEL);
    assert.equal(
      loadOpenRouterEnv({ OPENROUTER_API_KEY: SECRET, OPENROUTER_MODEL: "" }).model,
      DEFAULT_OPENROUTER_MODEL,
    );
    assert.equal(DEFAULT_OPENROUTER_MODEL, "openai/gpt-4o-mini");
  });

  it("chave ausente ou vazia lança ConfigError nomeando a variável", () => {
    for (const env of [{}, { OPENROUTER_API_KEY: "" }, { OPENROUTER_API_KEY: "   " }]) {
      const e = errorOf(() => loadOpenRouterEnv(env));
      assert.deepEqual(e.variables, ["OPENROUTER_API_KEY"]);
      assert.match(e.message, /OPENROUTER_API_KEY/);
    }
  });

  it("modelo sem prefixo do provedor é inválido e o valor não aparece na mensagem", () => {
    const e = errorOf(() =>
      loadOpenRouterEnv({ OPENROUTER_API_KEY: SECRET, OPENROUTER_MODEL: "modelo-sem-provedor" }),
    );
    assert.deepEqual(e.variables, ["OPENROUTER_MODEL"]);
    assert.doesNotMatch(e.message, /modelo-sem-provedor/);
    assert.doesNotMatch(e.message, new RegExp(SECRET));
  });
});

describe("loadOpenRouterEnv: OPENROUTER_MODEL_FALLBACK (014)", () => {
  const FORMAT = "OPENROUTER_MODEL_FALLBACK: deve ser um id do OpenRouter no formato provedor/modelo, ex.: anthropic/claude-haiku";
  const SAME = "OPENROUTER_MODEL_FALLBACK: igual a OPENROUTER_MODEL; a reserva precisa ser outro modelo";
  const load = (fallback?: string, model?: string) =>
    loadOpenRouterEnv({ OPENROUTER_API_KEY: SECRET, OPENROUTER_MODEL: model, OPENROUTER_MODEL_FALLBACK: fallback });

  it("ausente ou em branco: sem reserva", () => {
    for (const blank of [undefined, "", "   "]) assert.equal(load(blank).fallback, undefined);
  });

  it("válida, aparada", () => {
    assert.deepEqual(load("  anthropic/claude-haiku ", "openai/gpt-4o"), {
      apiKey: SECRET,
      model: "openai/gpt-4o",
      fallback: "anthropic/claude-haiku",
    });
  });

  it("fora do formato: a mensagem nomeia a variável e o formato, sem o valor nem a chave", () => {
    const e = errorOf(() => load("modelo-sem-provedor"));
    assert.deepEqual(e.variables, ["OPENROUTER_MODEL_FALLBACK"]);
    assert.ok(e.message.includes(`  - ${FORMAT}\n`), e.message);
    assert.doesNotMatch(e.message, /modelo-sem-provedor/);
    assert.doesNotMatch(e.message, new RegExp(SECRET));
  });

  it("igual ao principal, inclusive ao padrão dele: recusada", () => {
    for (const e of [errorOf(() => load(" openai/gpt-4o ", "openai/gpt-4o")), errorOf(() => load(DEFAULT_OPENROUTER_MODEL, ""))]) {
      assert.deepEqual(e.variables, ["OPENROUTER_MODEL_FALLBACK"]);
      assert.ok(e.message.includes(`  - ${SAME}\n`), e.message);
    }
  });

  it("inválida junto com a chave ausente: as duas aparecem", () => {
    const e = errorOf(() => loadOpenRouterEnv({ OPENROUTER_MODEL_FALLBACK: "abc" }));
    assert.deepEqual(e.variables.toSorted(), ["OPENROUTER_API_KEY", "OPENROUTER_MODEL_FALLBACK"]);
  });
});

describe("loadStoreEnv", () => {
  it("sem OPSPILOT_DB, usa ./data/opspilot.db", () => {
    assert.equal(DEFAULT_DB_PATH, "./data/opspilot.db");
    assert.deepEqual(loadStoreEnv({}), { dbPath: "./data/opspilot.db" });
  });

  it("vazia ou só espaços usa o padrão", () => {
    assert.deepEqual(loadStoreEnv({ OPSPILOT_DB: "" }), { dbPath: DEFAULT_DB_PATH });
    assert.deepEqual(loadStoreEnv({ OPSPILOT_DB: "   " }), { dbPath: DEFAULT_DB_PATH });
  });

  it(":memory: passa direto e caminhos são aparados", () => {
    assert.deepEqual(loadStoreEnv({ OPSPILOT_DB: ":memory:" }), { dbPath: ":memory:" });
    assert.deepEqual(loadStoreEnv({ OPSPILOT_DB: " ./x.db " }), { dbPath: "./x.db" });
  });
});

describe("loadServerEnv", () => {
  it("sem variáveis, usa a porta 3000 e o host 127.0.0.1", () => {
    assert.deepEqual(loadServerEnv({}), { port: 3000, host: "127.0.0.1" });
  });

  it("lê PORT e HOST", () => {
    assert.deepEqual(loadServerEnv({ PORT: "8080", HOST: "0.0.0.0" }), { port: 8080, host: "0.0.0.0" });
  });

  it("PORT vazia ou HOST só com espaços usam o padrão", () => {
    assert.deepEqual(loadServerEnv({ PORT: "", HOST: "   " }), { port: 3000, host: "127.0.0.1" });
  });

  it("PORT fora de 1..65535 ou não numérica lança ConfigError sem mostrar o valor", () => {
    for (const PORT of ["0", "70000", "abc", "80.5"]) {
      const e = errorOf(() => loadServerEnv({ PORT }));
      assert.deepEqual(e.variables, ["PORT"]);
      assert.match(e.message, /PORT/);
      assert.doesNotMatch(e.message, new RegExp(`"${PORT}"|: ${PORT}\\b`));
    }
  });
});

describe("loadContextEnv", () => {
  it("ausentes ou em branco: os tetos padrão", () => {
    assert.deepEqual(loadContextEnv({}), DEFAULT_CONTEXT_BUDGET);
    assert.deepEqual(
      loadContextEnv({ CONTEXT_BUDGET_SUMMARY: "", CONTEXT_BUDGET_HISTORY: "   ", CONTEXT_BUDGET_MEMORIES: undefined }),
      DEFAULT_CONTEXT_BUDGET,
    );
  });

  it("cada variável muda só o seu teto, e zero é aceito", () => {
    assert.deepEqual(
      loadContextEnv({ CONTEXT_BUDGET_SUMMARY: "100", CONTEXT_BUDGET_HISTORY: "4000", CONTEXT_BUDGET_MEMORIES: "0" }),
      { summary: 100, history: 4000, memories: 0 },
    );
    assert.deepEqual(loadContextEnv({ CONTEXT_BUDGET_SUMMARY: "50" }), { ...DEFAULT_CONTEXT_BUDGET, summary: 50 });
    assert.deepEqual(loadContextEnv({ CONTEXT_BUDGET_HISTORY: " 500 " }), { ...DEFAULT_CONTEXT_BUDGET, history: 500 });
    assert.deepEqual(loadContextEnv({ CONTEXT_BUDGET_MEMORIES: "7" }), { ...DEFAULT_CONTEXT_BUDGET, memories: 7 });
  });

  it("negativo, fracionário, texto ou fora do alcance: ConfigError com a variável, sem o valor", () => {
    for (const name of ["CONTEXT_BUDGET_SUMMARY", "CONTEXT_BUDGET_HISTORY", "CONTEXT_BUDGET_MEMORIES"]) {
      for (const value of ["-1", "1.5", "abc", "1e999", "99999999999999999999"]) {
        const e = errorOf(() => loadContextEnv({ [name]: value }));
        assert.deepEqual(e.variables, [name]);
        assert.ok(e.message.includes(`- ${name}: deve ser um inteiro a partir de 0\n`), e.message);
        assert.ok(!e.message.includes(value), e.message);
      }
    }
  });

  it("duas inválidas: a mensagem traz as duas", () => {
    const e = errorOf(() => loadContextEnv({ CONTEXT_BUDGET_SUMMARY: "muito", CONTEXT_BUDGET_MEMORIES: "-3" }));
    assert.deepEqual(e.variables, ["CONTEXT_BUDGET_SUMMARY", "CONTEXT_BUDGET_MEMORIES"]);
  });

  describe("nomes desconhecidos com o prefixo CONTEXT_BUDGET_", () => {
    const valid = "as válidas são CONTEXT_BUDGET_SUMMARY, CONTEXT_BUDGET_HISTORY e CONTEXT_BUDGET_MEMORIES";

    it("impedem a subida e listam os nomes válidos, sem o valor", () => {
      const e = errorOf(() => loadContextEnv({ CONTEXT_BUDGET_HISTORY: "300", CONTEXT_BUDGET_TOOLS: "4321" }));
      assert.deepEqual(e.variables, ["CONTEXT_BUDGET_TOOLS"]);
      assert.ok(e.message.includes(`- CONTEXT_BUDGET_TOOLS: não existe; ${valid}\n`), e.message);
      assert.ok(!e.message.includes("4321"), e.message);
    });

    it("CONTEXT_BUDGET_SYSTEM explica que as instruções nunca são cortadas", () => {
      const e = errorOf(() => loadContextEnv({ CONTEXT_BUDGET_SYSTEM: "100" }));
      assert.deepEqual(e.variables, ["CONTEXT_BUDGET_SYSTEM"]);
      assert.ok(
        e.message.includes(`- CONTEXT_BUDGET_SYSTEM: não existe, porque as instruções do sistema nunca são cortadas; ${valid}\n`),
        e.message,
      );
    });

    it("CONTEXT_BUDGET_WINDOW aponta o nome novo", () => {
      const e = errorOf(() => loadContextEnv({ CONTEXT_BUDGET_WINDOW: "1200" }));
      assert.deepEqual(e.variables, ["CONTEXT_BUDGET_WINDOW"]);
      assert.ok(e.message.includes("- CONTEXT_BUDGET_WINDOW: foi renomeada para CONTEXT_BUDGET_HISTORY\n"), e.message);
    });

    it("em branco são ignorados, e outros prefixos também", () => {
      const env = { CONTEXT_BUDGET_SYSTEM: "  ", CONTEXT_BUDGET_WINDOW: "", CONTEXT_BUDGETS: "1", OTHER_BUDGET_SYSTEM: "1" };
      assert.deepEqual(loadContextEnv(env), DEFAULT_CONTEXT_BUDGET);
    });

    it("junto com um valor inválido: a mensagem traz os dois, o inválido primeiro", () => {
      const e = errorOf(() =>
        loadContextEnv({ CONTEXT_BUDGET_SYSTEM: "100", CONTEXT_BUDGET_MEMORIES: "-3", CONTEXT_BUDGET_SUMMARY: "100" }),
      );
      assert.deepEqual(e.variables, ["CONTEXT_BUDGET_MEMORIES", "CONTEXT_BUDGET_SYSTEM"]);
    });

    it("o .env do exemplo do usuário: HISTORY vale, SYSTEM impede a subida", () => {
      const env = {
        CONTEXT_BUDGET_HISTORY: "300",
        CONTEXT_BUDGET_MEMORIES: "100",
        CONTEXT_BUDGET_SUMMARY: "100",
        CONTEXT_BUDGET_SYSTEM: "100",
      };
      assert.deepEqual(errorOf(() => loadContextEnv(env)).variables, ["CONTEXT_BUDGET_SYSTEM"]);
      const { CONTEXT_BUDGET_SYSTEM: _, ...rest } = env;
      assert.deepEqual(loadContextEnv(rest), { summary: 100, history: 300, memories: 100 });
    });
  });
});

describe("loadCorsEnv (017)", () => {
  const load = (origins?: string) => loadCorsEnv({ OPSPILOT_CORS_ORIGINS: origins });

  it("ausente ou em branco: só a tela em desenvolvimento", () => {
    for (const blank of [undefined, "", "  "]) assert.deepEqual(load(blank), [DEFAULT_CORS_ORIGIN]);
    assert.equal(DEFAULT_CORS_ORIGIN, "http://localhost:5173");
  });

  it("lista separada por vírgulas, aparada, no lugar do padrão", () => {
    assert.deepEqual(load(" https://exemplo.github.io , http://127.0.0.1:8080"), ["https://exemplo.github.io", "http://127.0.0.1:8080"]);
  });

  it("qualquer coisa que não seja uma origem exata impede a subida, com a posição e sem o valor", () => {
    const invalid = [
      "*", "null", "exemplo.com", "https://exemplo.com/", "https://exemplo.com/opspilot", "https://EXEMPLO.com",
      "https://exemplo.com:443", "ftp://exemplo.com", "file:///tmp", "https://*.exemplo.com", "https://a:b@exemplo.com", "",
    ];
    for (const item of invalid) {
      const e = errorOf(() => load(`http://localhost:5173,${item}`));
      assert.deepEqual(e.variables, ["OPSPILOT_CORS_ORIGINS"], item);
      assert.match(e.message, /OPSPILOT_CORS_ORIGINS: o item 2 /, item);
      if (item.length > 4) assert.ok(!e.message.includes(item), item);
    }
  });
});

describe("loadA2aEnv (021)", () => {
  const KEY_R = "r".repeat(32);
  const KEY_W = "W_w-0123456789abcdef0123456789abcdef";
  const server = { host: "127.0.0.1", port: 3000 };
  const load = (env: Record<string, string | undefined>) => loadA2aEnv(env, server);

  it("vazia ou ausente: desabilitado, com os padrões", () => {
    for (const blank of [undefined, "", "  "]) {
      assert.deepEqual(load({ OPSPILOT_A2A_CLIENTS: blank }), {
        clients: [],
        tasksPerHour: DEFAULT_A2A_TASKS_PER_HOUR,
        url: "http://127.0.0.1:3000/a2a",
      });
    }
    assert.equal(DEFAULT_A2A_TASKS_PER_HOUR, 30);
  });

  it("lê os clientes, aparados, e as outras variáveis", () => {
    const config = load({
      OPSPILOT_A2A_CLIENTS: ` deploy:read:${KEY_R} , orquestrador:write:${KEY_W}`,
      OPSPILOT_A2A_TASKS_PER_HOUR: "5",
      OPSPILOT_A2A_URL: "https://opspilot.exemplo.com/a2a",
    });
    assert.deepEqual(config, {
      clients: [
        { name: "deploy", permission: "read", key: KEY_R },
        { name: "orquestrador", permission: "write", key: KEY_W },
      ],
      tasksPerHour: 5,
      url: "https://opspilot.exemplo.com/a2a",
    });
  });

  it("o endereço padrão segue HOST e PORT", () => {
    assert.equal(loadA2aEnv({}, { host: "0.0.0.0", port: 8080 }).url, "http://0.0.0.0:8080/a2a");
    assert.equal(loadA2aEnv({}, { host: "::1", port: 3000 }).url, "http://[::1]:3000/a2a");
  });

  it("item fora do formato impede a subida, com a posição e sem a chave", () => {
    const invalid = [
      `deploy:admin:${KEY_R}`, // permissão desconhecida
      "deploy:read:curta", // chave curta
      `Deploy:read:${KEY_R}`, // nome com maiúscula
      `d:read:${KEY_R}`, // nome curto demais
      `deploy:read:${KEY_R}!`, // caractere fora do conjunto
      `deploy:read`, // sem chave
      `deploy:read:${KEY_R}:extra`,
      `deploy:read:${"k".repeat(257)}`,
    ];
    for (const item of invalid) {
      const error = errorOf(() => load({ OPSPILOT_A2A_CLIENTS: `outro:read:${KEY_W},${item}` }));
      assert.deepEqual(error.variables, ["OPSPILOT_A2A_CLIENTS"], item);
      assert.match(error.message, /item 2/, item);
      assert.ok(!error.message.includes(KEY_R) && !error.message.includes(KEY_W), item);
      assert.ok(!error.message.includes("curta"), item);
    }
  });

  it("nome ou chave repetidos impedem a subida, sem a chave", () => {
    const sameKey = errorOf(() => load({ OPSPILOT_A2A_CLIENTS: `a1:read:${KEY_R},b2:write:${KEY_W},c3:read:${KEY_R}` }));
    assert.match(sameKey.message, /itens 1 e 3 têm a mesma chave/);
    assert.ok(!sameKey.message.includes(KEY_R));
    const sameName = errorOf(() => load({ OPSPILOT_A2A_CLIENTS: `a1:read:${KEY_R},a1:write:${KEY_W}` }));
    assert.match(sameName.message, /itens 1 e 2 têm o mesmo nome/);
    assert.ok(!sameName.message.includes(KEY_W));
  });

  it("limite e endereço inválidos impedem a subida mesmo com o A2A desabilitado", () => {
    for (const value of ["0", "1001", "1.5", "muitas"]) {
      assert.deepEqual(errorOf(() => load({ OPSPILOT_A2A_TASKS_PER_HOUR: value })).variables, ["OPSPILOT_A2A_TASKS_PER_HOUR"]);
    }
    for (const value of ["opspilot.exemplo.com/a2a", "ftp://x/a2a", "não é url"]) {
      assert.deepEqual(errorOf(() => load({ OPSPILOT_A2A_URL: value })).variables, ["OPSPILOT_A2A_URL"]);
    }
  });
});
