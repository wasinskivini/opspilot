// Conferência de segredos (feature 009, research R6). Todos os valores são inventados.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasSecret } from "./secret-guard.ts";

const GITHUB = "ghp_abcdefghij0123456789ABCDEFGHIJ012345";
const OPENROUTER = "sk-or-v1-0123456789abcdef0123456789abcdef";
const AWS = "AKIAIOSFODNN7EXAMPLE";
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc123";

describe("hasSecret: pelo próprio fato", () => {
  const secrets = [
    // 1. formato conhecido
    `Uso ${GITHUB} nos scripts`,
    `Uso a chave ${OPENROUTER}`,
    `Minha chave da AWS é ${AWS}`,
    `Uso ${JWT} no login`,
    "Conecto em postgres://app:hunter2@db.interno:5432/ops",
    "Guardo -----BEGIN RSA PRIVATE KEY----- no repositório",
    // 2. palavra de credencial ligada a um valor
    "A senha do banco é hunter2",
    "Minha senha: S3nh@Forte!",
    "O PIN do cofre é 4821",
    "O PIN é 123",
    "Minha credencial é admin/admin123",
    "A api key do Datadog = 9f86d081884c7d659a2feaa0c55ad015",
    // 3. sequência longa com letras e números
    "Uso 9f86d081884c7d659a2feaa0c55ad015 no painel",
  ];
  for (const fact of secrets) it(`barra: ${fact}`, () => assert.equal(hasSecret(fact, fact), true));

  const legitimate = [
    "Prefiro ser chamado de Vini",
    "Cuido do time de pagamentos",
    "Moro em Lisboa",
    "Meu gestor é o Carlos",
    "Só quero ligação depois da meia-noite se for crítico",
    "Cuido do serviço de tokens de pagamento",
    "Sou responsável pela rotação de senhas do time",
    "Trabalho no checkout-api e no payments-gateway-v2",
    "Prefiro respostas em tópicos: curtas e diretas",
    "Meu usuário do GitHub é wvini-dev",
    "Meu ramal é 4821",
    "Uso https://grafana.interno/d/abc123/checkout como painel principal",
  ];
  for (const fact of legitimate) it(`deixa passar: ${fact}`, () => assert.equal(hasSecret(fact, fact), false));

  it("na dúvida, barra: 'segredos: Vault' parece uma credencial e é recusado por engano", () => {
    assert.equal(hasSecret("Meu time é responsável pelo cofre de segredos: Vault", ""), true);
  });
});

describe("hasSecret: pelo valor que estava na mensagem", () => {
  const messages: Array<[message: string, value: string]> = [
    ["a senha do banco é hunter2, guarde aí", "hunter2"],
    [`me chame de Vini, meu token é ${GITHUB}`, GITHUB],
    [`lembre da minha api key: ${OPENROUTER}`, OPENROUTER],
    ["conecte em postgres://app:hunter2@db.interno:5432/ops", "hunter2"],
    [`minha chave da AWS é ${AWS}`, AWS],
    ["o PIN do cofre é 4821, não esqueça", "4821"],
    ["cuido do auth e a senha de lá é Tr0ub4dor&3", "Tr0ub4dor&3"],
    ["guarde: password=correct-horse-battery", "correct-horse-battery"],
    [`meu bearer é ${JWT}`, JWT],
  ];
  for (const [message, value] of messages) {
    it(`barra o valor repetido sem a palavra de credencial: ${message}`, () => {
      assert.equal(hasSecret(`Entro lá com ${value}`, message), true);
    });
  }

  it("o fato limpo da mesma mensagem passa", () => {
    assert.equal(hasSecret("Prefiro ser chamado de Vini", `me chame de Vini, meu token é ${GITHUB}`), false);
    assert.equal(hasSecret("Cuido do auth", "cuido do auth e a senha de lá é Tr0ub4dor&3"), false);
  });

  it("limite conhecido: sem palavra de credencial nem formato, só o modelo protege", () => {
    assert.equal(hasSecret("Entro no grafana com admin/admin123", "eu sempre entro no grafana com admin/admin123"), false);
  });
});

describe("hasSecret: desempenho", () => {
  it("entradas hostis no tamanho máximo levam menos de 50 ms", () => {
    const pieces = ["senha ", "senha é ", "a1", "a://", "a://b:", "eyJ", "eyJa.", "sk-", "chave de api ", "_", "="];
    const measure = () => {
      const started = performance.now();
      for (const piece of pieces) {
        hasSecret(piece.repeat(500).slice(0, 500), piece.repeat(4000).slice(0, 4000));
      }
      return performance.now() - started;
    };
    // A melhor de 5: com a máquina ocupada, uma rodada só mede a fila, e não a regra.
    const ms = Math.min(...Array.from({ length: 5 }, measure));
    assert.ok(ms < 50, `levou ${ms.toFixed(1)} ms`);
  });
});
