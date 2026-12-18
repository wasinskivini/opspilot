import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import {
  formatMetrics,
  formatTrace,
  HandoffTarget,
  lastText,
  partialAnswer,
  toTrace,
  TraceEvent,
} from "./trace.ts";

const ALERTS = { alerts: [{ id: "ALT-001" }] };

describe("toTrace", () => {
  it("human/ai/tool viram thought → action → observation → answer", () => {
    const trace = toTrace([
      new HumanMessage("Quais alertas estão disparando?"),
      new AIMessage({
        content: "Vou listar os alertas disparando.",
        tool_calls: [{ id: "c1", name: "list_alerts", args: { status: "firing" } }],
      }),
      new ToolMessage({ tool_call_id: "c1", name: "list_alerts", content: JSON.stringify(ALERTS) }),
      new AIMessage("Há 1 alerta disparando: ALT-001."),
    ]);
    assert.deepEqual(trace, [
      { type: "thought", text: "Vou listar os alertas disparando." },
      { type: "action", tool: "list_alerts", args: { status: "firing" } },
      { type: "observation", tool: "list_alerts", result: ALERTS },
      { type: "answer", text: "Há 1 alerta disparando: ALT-001." },
    ]);
  });

  it("AI sem texto com tool call não gera thought", () => {
    const trace = toTrace([
      new AIMessage({ content: "", tool_calls: [{ id: "c1", name: "list_alerts", args: {} }] }),
      new ToolMessage({ tool_call_id: "c1", name: "list_alerts", content: "{}" }),
    ]);
    assert.deepEqual(
      trace.map((e) => e.type),
      ["action", "observation"],
    );
  });

  it("chamadas paralelas ficam intercaladas: cada action seguida da sua observation", () => {
    const trace = toTrace([
      new AIMessage({
        content: "",
        tool_calls: [
          { id: "a", name: "open_incident", args: { service: "auth" } },
          { id: "b", name: "list_alerts", args: {} },
        ],
      }),
      new ToolMessage({ tool_call_id: "b", name: "list_alerts", content: "{}" }),
      new ToolMessage({ tool_call_id: "a", name: "open_incident", content: "{}" }),
    ]);
    assert.deepEqual(
      trace.map((e) => `${e.type}:${"tool" in e ? e.tool : ""}`),
      ["action:open_incident", "observation:open_incident", "action:list_alerts", "observation:list_alerts"],
    );
  });

  it("erro de validação do ToolNode vira observation com error", () => {
    const trace = toTrace([
      new AIMessage({ content: "", tool_calls: [{ id: "c1", name: "list_alerts", args: { status: "x" } }] }),
      new ToolMessage({
        tool_call_id: "c1",
        name: "list_alerts",
        status: "error",
        content: "Error: Received tool input did not match expected schema",
      }),
    ]);
    assert.deepEqual(trace[1], {
      type: "observation",
      tool: "list_alerts",
      error: "Error: Received tool input did not match expected schema",
    });
  });

  it("erro de domínio serializado vira observation com error code: message", () => {
    const trace = toTrace([
      new AIMessage({ content: "", tool_calls: [{ id: "c1", name: "open_incident", args: {} }] }),
      new ToolMessage({
        tool_call_id: "c1",
        name: "open_incident",
        content: JSON.stringify({ error: { code: "SERVICE_NOT_FOUND", message: "Serviço 'xyz' não existe" } }),
      }),
    ]);
    assert.deepEqual(trace[1], {
      type: "observation",
      tool: "open_incident",
      error: "SERVICE_NOT_FOUND: Serviço 'xyz' não existe",
    });
  });

  it("conteúdo em blocos é concatenado como texto", () => {
    const trace = toTrace([
      new AIMessage({ content: [{ type: "text", text: "Tudo " }, { type: "text", text: "calmo." }] }),
    ]);
    assert.deepEqual(trace, [{ type: "answer", text: "Tudo calmo." }]);
  });
});

describe("lastText", () => {
  it("devolve o texto da última mensagem de IA", () => {
    assert.equal(lastText([new HumanMessage("oi"), new AIMessage("a"), new AIMessage("b")]), "b");
    assert.equal(lastText([new HumanMessage("oi")]), "");
  });
});

describe("formatTrace", () => {
  it("numera com 2 dígitos e alinha o tipo em 11 colunas", () => {
    const out = formatTrace([
      { type: "thought", text: "Vou listar os alertas disparando." },
      { type: "action", tool: "list_alerts", args: { status: "firing" } },
      { type: "observation", tool: "list_alerts", result: { alerts: [] } },
      { type: "answer", text: "Nenhum alerta." },
    ]);
    assert.equal(
      out,
      [
        "[01] thought     | Vou listar os alertas disparando.",
        '[02] action      | list_alerts {"status":"firing"}',
        '[03] observation | list_alerts → {"alerts":[]}',
        "[04] answer      | Nenhum alerta.",
      ].join("\n"),
    );
  });

  it("observation com erro mostra ERRO", () => {
    assert.equal(
      formatTrace([{ type: "observation", tool: "resolve_incident", error: "INCIDENT_NOT_FOUND: x" }]),
      "[01] observation | resolve_incident → ERRO: INCIDENT_NOT_FOUND: x",
    );
  });

  it("observation é truncada em 200 caracteres com …", () => {
    const line = formatTrace([{ type: "observation", tool: "list_alerts", result: "x".repeat(500) }]);
    const body = line.slice("[01] observation | ".length);
    assert.equal(body.length, 200);
    assert.ok(body.endsWith("…"));
    assert.ok(body.startsWith("list_alerts → xxx"));
  });

  it("plan numera os passos e critique mostra quantos restam", () => {
    const out = formatTrace([
      { type: "plan", steps: ["Listar alertas disparando", "Resumir por severidade"] },
      { type: "critique", text: "Passo 1 ok.", remainingSteps: ["Resumir por severidade"] },
      { type: "plan", steps: [] },
    ]);
    assert.equal(
      out,
      [
        "[01] plan        | 1) Listar alertas disparando 2) Resumir por severidade",
        "[02] critique    | Passo 1 ok. (restam 1 passos)",
        "[03] plan        | (sem passos)",
      ].join("\n"),
    );
  });

  it("critique com decisão mostra a decisão antes do texto", () => {
    assert.equal(
      formatTrace([
        { type: "critique", text: "Trocar b por c.", decision: "ajustar", remainingSteps: ["c"] },
        { type: "critique", text: "Pronto.", decision: "encerrar", remainingSteps: [] },
      ]),
      [
        "[01] critique    | ajustar: Trocar b por c. (restam 1 passos)",
        "[02] critique    | encerrar: Pronto. (restam 0 passos)",
      ].join("\n"),
    );
  });

  it("critique da reflexão mostra o veredito e não mostra passos restantes", () => {
    assert.equal(
      formatTrace([
        { type: "critique", text: "Falta o ALT-003 (auth).", verdict: "reprovada", remainingSteps: [] },
        { type: "critique", text: "A resposta bate com as observações.", verdict: "aprovada", remainingSteps: [] },
        { type: "critique", text: "", verdict: "aprovada", remainingSteps: [] },
      ]),
      [
        "[01] critique    | reprovada: Falta o ALT-003 (auth).",
        "[02] critique    | aprovada: A resposta bate com as observações.",
        "[03] critique    | aprovada",
      ].join("\n"),
    );
  });

  it("TraceEvent aceita critique com verdict e recusa verdict desconhecido", () => {
    const ok = { type: "critique", text: "ok", verdict: "aprovada", remainingSteps: [] };
    assert.deepEqual(TraceEvent.parse(ok), ok);
    assert.throws(() => TraceEvent.parse({ ...ok, verdict: "talvez" }));
  });

  it("texto com várias linhas vira uma linha só", () => {
    assert.equal(
      formatTrace([{ type: "answer", text: "Alertas:\n- ALT-001\n\n- ALT-002" }]),
      "[01] answer      | Alertas: - ALT-001 - ALT-002",
    );
  });

  it("a numeração passa de 9 para 10", () => {
    const events: TraceEvent[] = Array.from({ length: 10 }, (_, i) => ({ type: "thought", text: `t${i}` }));
    assert.ok(formatTrace(events).split("\n")[9]!.startsWith("[10] thought     | t9"));
  });
});

describe("formatMetrics", () => {
  it("imprime llmCalls, latencyMs arredondado e stoppedBy", () => {
    assert.equal(
      formatMetrics({ metrics: { llmCalls: 2, latencyMs: 1830.4 }, stoppedBy: "answer" }),
      "metrics | llmCalls=2 latencyMs=1830 stoppedBy=answer",
    );
  });
});

describe("formatMetrics com reflexão", () => {
  it("acrescenta approved e regenerations só quando há reflection", () => {
    const metrics = { llmCalls: 5, latencyMs: 10 };
    assert.equal(
      formatMetrics({ metrics, stoppedBy: "answer", reflection: { approved: true, regenerations: 1 } }),
      "metrics | llmCalls=5 latencyMs=10 stoppedBy=answer approved=yes regenerations=1",
    );
    assert.equal(
      formatMetrics({ metrics, stoppedBy: "answer", reflection: { approved: false, regenerations: 2 } }),
      "metrics | llmCalls=5 latencyMs=10 stoppedBy=answer approved=no regenerations=2",
    );
    assert.equal(
      formatMetrics({ metrics, stoppedBy: "iteration-limit", reflection: { approved: null, regenerations: 0 } }),
      "metrics | llmCalls=5 latencyMs=10 stoppedBy=iteration-limit approved=- regenerations=0",
    );
  });
});

describe("partialAnswer", () => {
  it("resume ferramentas e última observação, sem chamar o modelo", () => {
    const text = partialAnswer("Limite de 1 iteração atingido.", [
      { type: "action", tool: "list_alerts", args: {} },
      { type: "observation", tool: "list_alerts", result: { alerts: [] } },
    ]);
    assert.equal(
      text,
      'Limite de 1 iteração atingido. Ferramentas executadas: list_alerts. Última observação: list_alerts → {"alerts":[]}',
    );
  });

  it("sem ferramentas diz isso", () => {
    assert.equal(partialAnswer("Falhou.", []), "Falhou. Nenhuma ferramenta foi executada.");
  });
});

describe("handoff (020, data-model.md Handoff e HandoffEvent)", () => {
  const ok = (event: object) => TraceEvent.safeParse(event).success;
  const base = { type: "handoff", turn: 1, to: "analista", brief: "levante os alertas do checkout-api" };

  it("aceita os quatro destinos e turnos de 1 a 8", () => {
    for (const to of HandoffTarget.options) assert.ok(ok({ ...base, to }), to);
    assert.deepEqual(HandoffTarget.options, ["analista", "planejador", "executor", "fim"]);
    assert.ok(ok({ ...base, turn: 8 }));
  });

  it("recusa turno fora de 1 a 8, destino desconhecido e brief vazio sem falha", () => {
    assert.ok(!ok({ ...base, turn: 0 }));
    assert.ok(!ok({ ...base, turn: 9 }));
    assert.ok(!ok({ ...base, turn: 1.5 }));
    assert.ok(!ok({ ...base, to: "redator" }));
    assert.ok(!ok({ ...base, brief: "" }));
  });

  it("failure só com to fim, e brief vazio só com failure", () => {
    assert.ok(ok({ ...base, to: "fim", brief: "", failure: "parse" }));
    assert.ok(!ok({ ...base, to: "analista", brief: "", failure: "parse" }));
    assert.ok(!ok({ ...base, to: "fim", brief: "", failure: "" }));
    assert.ok(ok({ ...base, to: "fim", brief: "relate o que foi feito" }));
  });

  it("formatTrace: turno, destino e brief em uma linha; com falha, o tipo", () => {
    assert.equal(
      formatTrace([{ type: "handoff", turn: 2, to: "planejador", brief: "planeje\na partir dos fatos" }]),
      "[01] handoff     | 2 → planejador: planeje a partir dos fatos",
    );
    assert.equal(
      formatTrace([{ type: "handoff", turn: 3, to: "fim", brief: "", failure: "parse" }]),
      "[01] handoff     | 3 → fim (falha do supervisor: parse)",
    );
  });
});
