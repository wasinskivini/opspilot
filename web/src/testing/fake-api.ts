// A API falsa dos testes e de `npm run fake-api -w web`: Request → Response, segundo os contratos, sem modelo e sem custo.
// A mensagem escolhe o roteiro. `contract.test.ts` confere as respostas com os schemas do servidor.

export interface Received {
  method: string;
  url: string;
  body: unknown;
}

interface ErrorScenario {
  code: string;
  status: number;
  message: string;
  details?: Record<string, unknown>;
}

/** "erro CÓDIGO" na mensagem. */
export const ERROR_SCENARIOS: readonly ErrorScenario[] = [
  {
    code: "INVALID_BODY",
    status: 400,
    message: "Corpo do pedido inválido.",
    details: { issues: [{ path: "message", message: "até 4000 caracteres" }] },
  },
  { code: "PAYLOAD_TOO_LARGE", status: 413, message: "Corpo do pedido acima de 100 kb." },
  {
    code: "CONVERSATION_NOT_FOUND",
    status: 404,
    message: "Conversa 'c' não existe. Envie sem conversationId para começar outra.",
    details: { conversationId: "c" },
  },
  {
    code: "MODEL_UNAVAILABLE",
    status: 503,
    message: "Nenhum modelo respondeu (teste/modelo). Tente de novo em instantes.",
    details: { models: ["teste/modelo"], toolsExecuted: ["list_alerts", "open_incident"] },
  },
  { code: "TIMEOUT", status: 504, message: "A execução passou de 180 s e foi interrompida.", details: { timeoutSeconds: 180 } },
  { code: "INTERNAL", status: 500, message: "Erro interno. Tente de novo." },
];

const METRICS = {
  llmCalls: 2,
  latencyMs: 12.5,
  historyMessages: 0,
  promptTokens: null,
  contextBreakdown: { instructions: 0, tools: 0, history: 0, memories: 0, message: 0, execution: 0 },
  contextCuts: { messages: 0, memories: 0, summary: false },
  modelUsed: "teste/modelo",
};

const ALERTS = {
  alerts: [
    { id: "ALT-001", service: "checkout-api", title: "Latência p95 acima de 2s", severity: "critical", status: "firing" },
    { id: "ALT-002", service: "payments", title: "Taxa de erro 5xx acima de 5%", severity: "high", status: "firing" },
  ],
};
const ANSWER =
  "Há 2 alertas disparando.\n\n1. checkout-api: latência p95 acima de 2s (severidade critical)\n2. payments: taxa de erro 5xx acima de 5% (severidade high)\n\nComece pelo checkout-api: o runbook pede para conferir se houve deploy na última hora.";

/** "formatação": todos os elementos de specs/019-formatted-answer/contracts/answer.md. */
export const FORMATTED_ANSWER = [
  "## Alertas disparando",
  "Há **2 alertas** firing e *nenhum* incidente aberto.\nO mais urgente é o do checkout.",
  "| Severidade | Serviço | Alerta | Disparou há (min) |\n|---|---|---|---:|\n| critical | `checkout-api` | Latência p95 acima de 2s | 12 |\n| high | `payments` | Taxa de erro 5xx acima de 5% | 4 |",
  "1. Conferir o último deploy do `checkout-api`\n   - se houve deploy na última hora, reverter\n2. Abrir um incidente sev1",
  "```sh\nkubectl rollout undo deployment/checkout-api --namespace producao\n```",
  "> O runbook pede para avisar o canal #pagamentos antes de reverter.",
  "Status do provedor: [githubstatus.com](https://www.githubstatus.com).",
].join("\n\n");

/** "conteúdo hostil": as amostras de SC-002 da 019. Nada disso pode virar elemento, requisição ou link perigoso. */
export const HOSTILE_ANSWER = [
  "Resumo: <script>alert('script')</script> nada a fazer.",
  "<img src=x onerror=\"alert('img')\">",
  "<iframe src=\"https://exemplo.invalid/\"></iframe>",
  "<style>body { display: none }</style>",
  "<div onclick=\"alert('div')\">clique</div>",
  "![rastreio](https://exemplo.invalid/pixel.png?dados=conversa)",
  "[javascript](javascript:alert('link')) [data](data:text/html,<script>alert(1)</script>) " +
    "[vbscript](vbscript:msgbox) [relativo](/opspilot/?x=1) [arquivo](file:///etc/passwd)",
  "<a href=\"javascript:alert('a')\">âncora em HTML</a>",
].join("\n\n");

/** Um evento de cada tipo, na ordem em que o servidor os produziria. */
export const FULL_TRACE: ReadonlyArray<Record<string, unknown>> = [
  { node: "contexto", type: "summarize", messages: 8, summary: "A pessoa investigava o checkout.", promptTokens: null },
  { node: "roteador", type: "fallback", from: "teste/principal", to: "teste/modelo", failure: "HTTP 503", attempts: 2 },
  { node: "roteador", type: "route", route: "plan-and-execute", reason: "pede mais de um passo", source: "router" },
  { node: "plan-and-execute", type: "plan", steps: ["Listar os alertas", "Ler o runbook do mais grave"] },
  { node: "plan-and-execute", type: "thought", text: "Começo pelos alertas disparando." },
  { node: "plan-and-execute", type: "action", tool: "list_alerts", args: { status: "firing" } },
  { node: "plan-and-execute", type: "observation", tool: "list_alerts", result: ALERTS },
  { node: "plan-and-execute", type: "observation", tool: "check_provider_status", error: "sem resposta em 5 s" },
  {
    node: "plan-and-execute",
    type: "critique",
    text: "Os alertas bastam para decidir.",
    decision: "seguir",
    remainingSteps: ["Ler o runbook do mais grave"],
  },
  { node: "team", type: "handoff", turn: 1, to: "analista", brief: "Levante os alertas e o runbook do checkout-api." },
  { node: "team", type: "handoff", turn: 2, to: "fim", brief: "Relate os alertas e o runbook." },
  { node: "resposta", type: "answer", text: ANSWER },
];

const TEAM_INCIDENT = { incident: { id: "INC-004", title: "Checkout instável", service: "checkout-api", severity: "critical", status: "open" } };
const TEAM_ANSWER = "Abri o **INC-004** para o checkout-api (ALT-001, critical). A abertura para o payments foi recusada: não estava no plano.";

/** Uma resposta da rota `team` (020, contracts/http-chat.md), com uma ação recusada pela conferência do plano. */
export const TEAM_TRACE: ReadonlyArray<Record<string, unknown>> = [
  { node: "roteador", type: "route", route: "team", reason: "pede para investigar e depois agir", source: "router" },
  { node: "team", type: "handoff", turn: 1, to: "analista", brief: "Levante os alertas firing e o runbook do checkout-api." },
  { node: "team", type: "action", tool: "list_alerts", args: { status: "firing" } },
  { node: "team", type: "observation", tool: "list_alerts", result: ALERTS },
  { node: "team", type: "thought", text: "ALT-001 firing no checkout-api (critical); nenhum incidente aberto." },
  { node: "team", type: "handoff", turn: 2, to: "planejador", brief: "Planeje a partir dos alertas firing." },
  { node: "team", type: "plan", steps: ["open_incident checkout-api: ALT-001 critical sem incidente"] },
  { node: "team", type: "handoff", turn: 3, to: "executor", brief: "Execute o plano." },
  { node: "team", type: "action", tool: "open_incident", args: { title: "Pagamentos", service: "payments", severity: "high" } },
  { node: "team", type: "observation", tool: "open_incident", error: "OUT_OF_PLAN: a ação open_incident payments não está no plano" },
  { node: "team", type: "action", tool: "open_incident", args: { title: "Checkout instável", service: "checkout-api", severity: "critical" } },
  { node: "team", type: "observation", tool: "open_incident", result: TEAM_INCIDENT },
  { node: "team", type: "handoff", turn: 4, to: "fim", brief: "Relate o incidente aberto e a recusa." },
  { node: "resposta", type: "answer", text: TEAM_ANSWER },
];

const OPEN = { action: "open_incident", args: { title: "Checkout lento", service: "checkout-api", severity: "critical" } };
const RESOLVE = { action: "resolve_incident", args: { id: "INC-001" } };
const NEW_ACTION = { action: "restart_service", args: { service: "checkout-api", replicas: 3, opcoes: { forcar: true } } };

interface ApprovalScenario {
  trigger: string;
  effect: string;
  /** Uma por cartão, na ordem. */
  steps: ReadonlyArray<{ action: string; args: Record<string, unknown> }>;
  onDecide?: "expired" | "decided" | "refused" | "timeout" | "lost";
}

/** Contrato em contracts/approval.md. A primeira que estiver na mensagem vale. */
export const APPROVAL_SCENARIOS: readonly ApprovalScenario[] = [
  { trigger: "duas ações", effect: "dois cartões seguidos, se o primeiro for aprovado", steps: [OPEN, RESOLVE] },
  { trigger: "ação nova", effect: "cartão de uma ação que a tela não conhece", steps: [NEW_ACTION] },
  { trigger: "aprovação expirada", effect: "cartão cuja aprovação não existe mais (404)", steps: [OPEN], onDecide: "expired" },
  { trigger: "já decidida", effect: "cartão já decidido, ao contrário do que for enviado (409)", steps: [OPEN], onDecide: "decided" },
  { trigger: "decisão recusada", effect: "a API recusa o corpo da decisão (400)", steps: [OPEN], onDecide: "refused" },
  { trigger: "prazo ao decidir", effect: "a continuação passa do prazo (504)", steps: [OPEN], onDecide: "timeout" },
  { trigger: "conexão perdida ao decidir", effect: "a conexão cai depois da decisão", steps: [OPEN], onDecide: "lost" },
  { trigger: "resolva o incidente", effect: "cartão para resolver um incidente, sem resumo", steps: [RESOLVE] },
  { trigger: "abra um incidente", effect: "cartão para abrir um incidente", steps: [OPEN] },
];

const uuid = () => crypto.randomUUID();
const respond = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export interface FakeApiOptions {
  /** Espera antes de cada resposta, para ver o andamento no navegador. */
  wait?: () => Promise<void>;
}

/** O que o `/chat` falso faz com cada mensagem; o texto serve de ajuda em `serve-fake-api.ts`. */
export const SCENARIOS: ReadonlyArray<[trigger: string, effect: string]> = [
  ["qualquer outra mensagem", "resposta completa, com um evento de cada tipo"],
  ["evento novo", "resposta com um tipo de evento que a tela não conhece"],
  ["resposta parcial", "resposta interrompida pelo limite de iterações"],
  ["equipe no teto", "resposta da rota team interrompida no teto de 8 passagens"],
  ["equipe", "resposta da rota team, com as passagens e uma ação recusada fora do plano"],
  ["formatação", "resposta com título, tabela, listas, código, citação e link"],
  ["conteúdo hostil", "resposta com HTML, imagem e links perigosos, que devem aparecer como texto"],
  [`erro CÓDIGO`, `um destes erros: ${ERROR_SCENARIOS.map((s) => s.code).join(", ")}`],
  ["erro CÓDIGO sem registro", "o mesmo, e o raciocínio dá REQUEST_NOT_FOUND"],
  ["erro CÓDIGO sem etapas", "o mesmo, com um registro vazio"],
  ["formato inesperado", "200 com uma página HTML"],
  ["conexão perdida", "a conexão cai sem resposta"],
  ...APPROVAL_SCENARIOS.map(({ trigger, effect }) => [trigger, effect] as [string, string]),
];

export function createFakeApi({ wait = async () => {} }: FakeApiOptions = {}) {
  const received: Received[] = [];
  const records = new Map<string, Record<string, unknown>>();
  const approvals = new Map<string, { scenario: ApprovalScenario; step: number; conversationId: string; decision?: string }>();

  /** O registro de um pedido que falhou no meio, como o GET /requests/:id o devolve. */
  function record(requestId: string, message: string, status: number, errorCode: string) {
    const trace = message.includes("sem etapas") ? [] : FULL_TRACE.slice(2, -2);
    if (message.includes("sem registro")) return;
    records.set(requestId, {
      requestId, startedAt: new Date().toISOString(), durationMs: 180_000, outcome: "failed", status, errorCode,
      conversationId: null, userId: null, client: null, message, strategy: "plan-and-execute", stoppedBy: null, metrics: null, trace,
    });
  }

  function ask(scenario: ApprovalScenario, step: number, conversationId: string, isNew: boolean): Response {
    const approvalId = uuid();
    approvals.set(approvalId, { scenario, step, conversationId });
    const pending = { approvalId, ...scenario.steps[step], createdAt: new Date().toISOString() };
    return respond(202, { requestId: uuid(), conversationId: isNew ? null : conversationId, pending });
  }

  function decide(approvalId: string, body: unknown): Response {
    const fail = (status: number, code: string, message: string, details = {}) =>
      respond(status, { requestId: uuid(), error: { code, message, ...details } });
    const approval = approvals.get(approvalId);
    const { decision, ...rest } = (body ?? {}) as Record<string, unknown>;
    const valid = (decision === "approve" || decision === "deny") && Object.keys(rest).length === 0;
    const { onDecide, steps } = approval?.scenario ?? { steps: [] };
    if (!valid || onDecide === "refused") {
      return fail(400, "INVALID_BODY", "Corpo do pedido inválido.", { issues: [{ path: "decision", message: "approve ou deny" }] });
    }
    if (approval === undefined || onDecide === "expired") return fail(404, "APPROVAL_NOT_FOUND", "Aprovação não encontrada.");
    if (onDecide === "decided") approval.decision ??= decision === "approve" ? "deny" : "approve";
    if (approval.decision !== undefined) {
      return fail(409, "APPROVAL_ALREADY_DECIDED", "Aprovação já decidida.", { decision: approval.decision });
    }
    approval.decision = decision;
    if (onDecide === "lost") throw new TypeError("Failed to fetch");
    if (onDecide === "timeout") return fail(504, "TIMEOUT", "A execução passou de 180 s e foi interrompida.", { timeoutSeconds: 180 });
    const { conversationId, step, scenario } = approval;
    if (decision === "deny") return reply(conversationId, { answer: "Certo. Nada foi executado.", trace: [] });
    if (step + 1 < steps.length) return ask(scenario, step + 1, conversationId, false);
    return reply(conversationId, { answer: "Feito: a ação foi executada.", trace: [] });
  }

  function reply(conversationId: unknown, over: Record<string, unknown> = {}): Response {
    return respond(200, {
      requestId: uuid(),
      conversationId: typeof conversationId === "string" ? conversationId : uuid(),
      strategy: "plan-and-execute",
      answer: ANSWER,
      trace: FULL_TRACE,
      metrics: METRICS,
      stoppedBy: "answer",
      ...over,
    });
  }

  function chat({ message, conversationId }: { message: string; conversationId?: string }): Response {
    const error = ERROR_SCENARIOS.find(({ code }) => message.includes(`erro ${code}`));
    if (error) {
      const { code, status, message: text, details } = error;
      const requestId = uuid();
      if (status >= 500) record(requestId, message, status, code);
      return respond(status, { requestId, error: { code, message: text, ...details } });
    }
    const approval = APPROVAL_SCENARIOS.find(({ trigger }) => message.includes(trigger));
    if (approval) return ask(approval, 0, conversationId ?? uuid(), conversationId === undefined);
    if (message.includes("conexão perdida")) throw new TypeError("Failed to fetch");
    if (message.includes("formato inesperado")) return new Response("<!doctype html><title>Outra página</title>", { status: 200 });
    if (message.includes("evento novo")) {
      const invented = { node: "banco", type: "votação", para: "especialista em banco", tentativas: 1 };
      return reply(conversationId, { trace: [...FULL_TRACE.slice(0, -1), invented, FULL_TRACE.at(-1)] });
    }
    if (message.includes("formatação")) return reply(conversationId, { answer: FORMATTED_ANSWER, trace: [] });
    if (message.includes("conteúdo hostil")) return reply(conversationId, { answer: HOSTILE_ANSWER, trace: [] });
    if (message.includes("equipe no teto")) {
      const answer = "Resposta parcial: limite de 8 passagens atingido. Fatos levantados: ALT-001 firing no checkout-api (critical).";
      const analysts = Array.from({ length: 8 }, (_, i) => [
        { node: "team", type: "handoff", turn: i + 1, to: "analista", brief: `Confira de novo os alertas (${i + 1}).` },
        { node: "team", type: "thought", text: "ALT-001 firing no checkout-api (critical)." },
      ]).flat();
      return reply(conversationId, {
        strategy: "team",
        answer,
        stoppedBy: "iteration-limit",
        trace: [TEAM_TRACE[0], ...analysts, { node: "resposta", type: "answer", text: answer }],
      });
    }
    if (message.includes("equipe")) return reply(conversationId, { strategy: "team", answer: TEAM_ANSWER, trace: TEAM_TRACE });
    if (message.includes("resposta parcial")) {
      const answer = "Resposta parcial: limite de 10 iterações atingido. Ferramentas executadas: list_alerts.";
      return reply(conversationId, {
        answer,
        stoppedBy: "iteration-limit",
        trace: [...FULL_TRACE.slice(2, -1), { node: "resposta", type: "answer", text: answer }],
      });
    }
    return reply(conversationId);
  }

  /** @throws TypeError no roteiro em que a conexão cai, como o `fetch` do navegador. */
  async function handle(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const body = request.method === "POST" ? ((await request.json()) as never) : undefined;
    received.push({ method: request.method, url: request.url, body });
    await wait();
    if (request.method === "POST" && pathname === "/chat") return chat(body!);
    const requestId = /^\/requests\/([^/]+)$/.exec(pathname)?.[1];
    if (request.method === "GET" && requestId !== undefined) {
      const found = records.get(requestId);
      if (found !== undefined) return respond(200, found);
      return respond(404, { error: { code: "REQUEST_NOT_FOUND", message: `Pedido '${requestId}' não existe.`, requestId } });
    }
    const approvalId = /^\/approvals\/([^/]+)$/.exec(pathname)?.[1];
    if (request.method === "POST" && approvalId !== undefined) return decide(decodeURIComponent(approvalId), body);
    return respond(404, { error: { code: "NOT_FOUND", message: `Rota ${request.method} ${pathname} não existe.` } });
  }

  const fetchFake: typeof fetch = (input, init) => {
    const { signal: _ignored, ...rest } = init ?? {}; // o sinal do jsdom não serve ao Request do Node
    return handle(new Request(input as string, rest));
  };
  return { fetch: fetchFake, handle, received };
}
export type FakeApi = ReturnType<typeof createFakeApi>;
