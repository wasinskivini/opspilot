// Conferência de segredos do refletor de aprendizado (feature 009, research R6). Não depende do modelo: é a
// segunda barreira, depois do prompt. Na dúvida, barra: perder um fato custa menos que guardar uma senha.

/** 1. Formatos conhecidos: chaves de provedores, tokens do GitHub/GitLab/Slack, AWS, Google, JWT, PEM. */
const KNOWN_FORMAT =
  /\b(?:sk|rk|pk)[-_][\w-]{16,}|\bgh[pousr]_\w{20,}|\bgithub_pat_\w{20,}|\bglpat-[\w-]{16,}|\bxox[abeprs]-[\w-]{10,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bAIza[\w-]{30,}|\beyJ[\w-]+\.[\w-]+\.[\w-]*|-----BEGIN [A-Z ]*PRIVATE KEY/g;

/** 1. Senha dentro de um endereço: `postgres://app:hunter2@host`. */
const IN_URL = /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]*:([^\s/@]+)@/gi;

/** 2. Palavra de credencial ligada a um valor: "a senha do banco é hunter2", "token: abc". */
const NAMED =
  /(?<![\p{L}\p{N}])(?:senhas?|passwords?|passwd|pwd|passphrase|tokens?|secrets?|segredos?|credencia(?:l|is)|pin|api[ _-]?keys?|chaves? (?:de api|da api|secreta|privada|de acesso)|bearer)(?![\p{L}\p{N}])[^\n.;]{0,60}?(?:\s(?:é|eh|is|são|era|=)\s+|\s*[:=]\s*)["'`]?([^\s"'`,;]+)/giu;

/** 3. Sequência longa que mistura letras e números, como um hash ou uma chave sem prefixo. */
const LONG_MIXED = /(?<![\w/.-])(?=[\w+/=-]*\d)(?=[\w+/=-]*[A-Za-z])[\w+/=-]{24,}/g;

/** Valor menor que isto, achado na mensagem, é comum demais para ser procurado no fato (ex.: "a senha é de"). */
const MIN_VALUE = 4;

function secretsIn(text: string): string[] {
  return [
    ...[...text.matchAll(KNOWN_FORMAT)].map((m) => m[0]),
    ...[...text.matchAll(IN_URL)].map((m) => m[1]!),
    ...[...text.matchAll(NAMED)].map((m) => m[1]!.replace(/[.!?]+$/, "")),
    ...[...text.matchAll(LONG_MIXED)].map((m) => m[0]),
  ];
}

/**
 * O fato parece conter um segredo, ou repete um valor secreto da mensagem de onde saiu. A mensagem entra
 * porque o modelo pode reescrever "a senha é hunter2" como "Entro no banco com hunter2".
 */
export function hasSecret(fact: string, message: string): boolean {
  return secretsIn(fact).length > 0 || secretsIn(message).some((value) => value.length >= MIN_VALUE && fact.includes(value));
}
