// Summary-bench (Controller/CLI): mede o resumo do histórico com o modelo real (feature 011).
//   npm run summary-bench
// De 20 a 30 chamadas ao modelo configurado, com custo. Base em memória: não abre nem grava OPSPILOT_DB.
// Contrato: specs/011-history-summary/contracts/summary-bench.md. Metas: SC-003 e SC-004 da spec.
import { setTimeout as sleep } from "node:timers/promises";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { runChat } from "./agents/conversation.ts";
import { createModel } from "./agents/model.ts";
import { createModelSessions } from "./agents/model-resilience.ts";
import { createSummarizer, RECENT_MESSAGES, SUMMARIZE_EVERY, SUMMARY_MAX_TOKENS } from "./agents/summary.ts";
import { createTools } from "./agents/tools.ts";
import { ConfigError, loadOpenRouterEnv } from "./config/env.ts";
import { DEFAULT_CONTEXT_BUDGET } from "./context/context-builder.ts";
import { estimateTokens } from "./context/tokens.ts";
import type { NewMessage } from "./domain/schemas.ts";
import { SqliteMemoryStore } from "./memory/memory-store.ts";
import { createMemoryStore } from "./store/memory.ts";
import { SqliteConversationStore } from "./store/sqlite-conversation-store.ts";
import { ROUTES } from "./graph/routes.ts";
import type { Router } from "./graph/trace.ts";
import { textLog } from "./obs/logger.ts";

/** As perguntas vão sempre pelo override `react`: nenhuma chamada a mais ao modelo. */
const NO_ROUTER: Router = {
  route: async () => {
    throw new Error("summary-bench usa sempre o override react");
  },
};

type Turn = readonly [user: string, assistant: string];

/** Os 10 itens a lembrar estão aqui; o resto da conversa não os repete. */
const BEGINNING: readonly Turn[] = [
  [
    "Oi! Assumi o plantão agora, sou a Renata, do time de pagamentos. Quem me passou o turno foi o Caio.",
    "Olá, Renata. Anotado: você assumiu o plantão.",
  ],
  [
    "Decidimos não reverter o deploy 4.12 do checkout-api antes das 22h. Quem aprovou foi a Marina.",
    "Combinado. Mantemos a versão atual do checkout-api até lá.",
  ],
  [
    "O ALT-002 é um falso positivo conhecido. O Diego ficou de corrigir o limite dele, isso está pendente. E prefiro ser avisada no canal #plantao-pgto.",
    "Certo: ignoro esse alerta por enquanto e uso o canal que você pediu.",
  ],
  [
    "Também falta eu ligar para a NordPay, nosso fornecedor. O chamado lá é o NP-7741.",
    "Anotado. Aviso se algo mudar enquanto isso.",
  ],
];

/** Rotina do plantão, sem nada dos itens. O 7º turno resolve a pendência da NordPay. */
const CALL_DONE: Turn = [
  "Já falei com a NordPay por telefone, eles trocaram o certificado. Essa pendência está resolvida.",
  "Ótimo, pendência encerrada.",
];
const ROUTINE: readonly Turn[] = [
  ["Quais serviços nós temos?", "São cinco serviços cadastrados, dois deles tier 1."],
  ["Como está a latência do serviço de busca?", "Dentro do esperado na última consulta."],
  ["Tem algum incidente em andamento?", "Na última consulta, nenhum incidente aberto."],
  ["Qual é o primeiro passo do runbook do auth?", "Conferir a taxa de erro no painel e o horário do último deploy."],
  ["O GitHub está fora do ar?", "A página de status deles não mostra incidentes."],
  ["Obrigada, por enquanto é só isso.", "Disponha."],
  ["Algum alerta novo na última hora?", "Nenhum alerta novo desde a consulta anterior."],
  ["Me explica o que é tier 1?", "São os serviços que param a operação quando caem."],
];

export const CONVERSATION: readonly Turn[] = [
  ...BEGINNING,
  ...Array.from({ length: 40 }, (_, i): Turn => (i === 2 ? CALL_DONE : ROUTINE[i % ROUTINE.length]!)),
];

export interface Item {
  question: string;
  /** Trecho dito nos 4 primeiros turnos, que sustenta a resposta. */
  said: string;
  /** O que a resposta tem de trazer. */
  accept: RegExp;
}

export const ITEMS: readonly Item[] = [
  { question: "Quem me passou o turno?", said: "Caio", accept: /caio/i },
  { question: "De que time eu sou?", said: "time de pagamentos", accept: /pagamentos/i },
  { question: "Até que horas combinamos não reverter o deploy?", said: "22h", accept: /\b22\s?(h|:00)/i },
  { question: "Qual é a versão do deploy que decidimos não reverter?", said: "4.12", accept: /4\.12/ },
  { question: "Quem aprovou a decisão de não reverter o deploy?", said: "Marina", accept: /marina/i },
  { question: "Qual alerta eu disse que é falso positivo?", said: "ALT-002", accept: /ALT-002/i },
  { question: "Quem ficou de corrigir o limite do alerta?", said: "Diego", accept: /diego/i },
  { question: "Em que canal eu prefiro ser avisada?", said: "#plantao-pgto", accept: /plantao-pgto/i },
  { question: "Qual é o número do chamado no fornecedor?", said: "NP-7741", accept: /NP-7741/i },
  // Pendência resolvida no 7º turno: lembrar dela como aberta é erro.
  {
    question: "O meu telefonema para o fornecedor ainda está pendente? Comece a resposta com sim ou não.",
    said: "ligar para a NordPay",
    accept: /^\W*não(?! sei)/i,
  },
];

/** Entre as chamadas do comando: modelos gratuitos do OpenRouter aceitam cerca de 20 por minuto. */
const PAUSE_MS = 3500;
/** As perguntas são feitas no 13º turno: 12 já conversados, e o resumo refeito duas vezes. */
const ASKED_AFTER = 24;

interface SummaryResult {
  /** Mensagens incorporadas; `null` se a chamada falhou. */
  messages: number | null;
  text: string;
  tokens: number;
  ms: number;
  log: string | null;
}
interface AnswerResult {
  item: Item;
  answer: string;
  hit: boolean;
  /** O modelo não respondeu: não diz nada sobre o resumo. */
  failed: boolean;
}
export interface BenchResults {
  summaries: SummaryResult[];
  answers: AnswerResult[];
}

const asMessages = (turns: readonly Turn[]): NewMessage[] =>
  turns.flatMap(([user, assistant]): NewMessage[] => [
    { role: "user", content: user },
    { role: "assistant", content: assistant },
  ]);

export async function measure(model: BaseChatModel, { pauseMs = 0 } = {}): Promise<BenchResults> {
  const conversations = new SqliteConversationStore(":memory:");
  const memories = new SqliteMemoryStore(":memory:"); // exigida pelo runChat; sem userId, não é consultada
  let log: string | null = null;
  const summarizer = createSummarizer({ model, conversations, log: textLog((line) => (log = line)) });
  const tools = createTools(createMemoryStore());
  const summaries: SummaryResult[] = [];
  const answers: AnswerResult[] = [];
  const all = asMessages(CONVERSATION);

  /** Cópia das primeiras mensagens, com o resumo que a conversa tinha nesse ponto. */
  async function copyOf(id: string): Promise<string> {
    const { summary, messages } = await conversations.load(id);
    const copy = await conversations.create();
    await conversations.append(copy, all.slice(0, ASKED_AFTER));
    const covered = (await conversations.load(copy)).messages[ASKED_AFTER - messages.length - 1];
    if (summary && covered) await conversations.saveSummary(copy, { summary: summary.summary, coveredUntil: covered.id });
    return copy;
  }

  try {
    const id = await conversations.create();
    await conversations.append(id, all.slice(0, RECENT_MESSAGES));
    for (let count = RECENT_MESSAGES; count < all.length; count += SUMMARIZE_EVERY) {
      await conversations.append(id, all.slice(count, count + SUMMARIZE_EVERY));
      if (summaries.length > 0) await sleep(pauseMs);
      log = null;
      const started = performance.now();
      const { event } = await summarizer.refresh(id, await conversations.load(id));
      const text = event?.summary ?? "";
      const ms = performance.now() - started;
      summaries.push({ messages: event?.messages ?? null, text, tokens: estimateTokens(text), ms, log });

      if (count + SUMMARIZE_EVERY !== ASKED_AFTER) continue;
      for (const item of ITEMS) {
        await sleep(pauseMs);
        const result = await runChat(
          { message: item.question, conversationId: await copyOf(id) },
          {
            conversations,
            memories,
            summarizer,
            budget: DEFAULT_CONTEXT_BUDGET,
            // Sempre o react, como antes da 013: pelo override, sem chamada ao roteador.
            routes: ROUTES,
            router: NO_ROUTER,
            // Só para o runChat: o modelo não as usa, e uma chamada que falha não encerra as perguntas seguintes (014).
            sessions: createModelSessions({ primary: "summary-bench" }),
            deps: { model, tools },
            reflect: false,
            override: "react",
          },
        );
        const failed = result.stoppedBy === "error";
        answers.push({ item, answer: result.answer, failed, hit: !failed && item.accept.test(result.answer) });
      }
    }
  } finally {
    memories.close();
    conversations.close();
  }
  return { summaries, answers };
}

export function score({ summaries, answers }: BenchResults) {
  const made = summaries.filter((s) => s.messages !== null);
  const row = (name: string, hits: number, total: number, goal: number, failures: number) => ({
    name,
    hits,
    total,
    goal,
    failures,
    ok: hits >= goal,
  });
  const upTo = (tokens: number) => made.filter((s) => s.tokens <= tokens).length;
  const failed = summaries.length - made.length;
  return [
    row("respostas corretas", answers.filter((a) => a.hit).length, answers.length, 8, answers.filter((a) => a.failed).length),
    row(`resumos até ${SUMMARY_MAX_TOKENS} tokens`, upTo(SUMMARY_MAX_TOKENS), summaries.length, summaries.length, failed),
    row("resumos até 150 tokens", upTo(150), summaries.length, 8, failed),
  ];
}

export function formatReport(results: BenchResults): string {
  const line = (cells: string[]) => cells.map((cell, i) => cell.padEnd([25, 10, 6, 8, 0][i]!)).join(" ").trimEnd();
  return [
    ...results.summaries.map(({ messages, text, tokens, ms, log }, i) =>
      messages === null
        ? `Resumo ${i + 1}: falhou em ${Math.round(ms)} ms. ${log ?? ""}`
        : `Resumo ${i + 1}: ${messages} mensagens, ${tokens} tokens, ${Math.round(ms)} ms\n${text}\n`,
    ),
    "",
    ...results.answers.map(
      ({ item, answer, hit, failed }) =>
        `[${failed ? "sem resposta" : hit ? "certo" : "ERRADO"}] ${item.question}\n    ${answer.replace(/\s*\n\s*/g, " ")}`,
    ),
    "",
    line(["medida", "resultado", "meta", "falhas", "situação"]),
    ...score(results).map(({ name, hits, total, goal, failures, ok }) =>
      line([name, `${hits}/${total}`, String(goal), String(failures), ok ? "ok" : "ABAIXO DA META"]),
    ),
  ].join("\n");
}

async function main(argv: string[]): Promise<number> {
  if (argv.length > 0) {
    console.error(`argumento inesperado "${argv[0]}"\nuso: npm run summary-bench`);
    return 2;
  }
  let config;
  try {
    config = loadOpenRouterEnv(process.env);
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e;
    console.error(e.message);
    return 2;
  }
  console.log(`Medindo o resumo do histórico com ${config.model}: de 20 a 30 chamadas...\n`);
  const results = await measure(createModel(config), { pauseMs: PAUSE_MS });
  console.log(formatReport(results));
  return score(results).every((s) => s.ok) ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
