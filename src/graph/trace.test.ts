// Trace do /chat no grafo de produção (013, data-model.md "RouteDecision", "RouteEvent" e "ChatTraceEvent").
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SummarizeEvent } from "../agents/summary.ts";
import type { TraceEvent } from "../agents/trace.ts";
import {
  attributeNodes,
  ChatTraceEvent,
  CLIENT_REASON,
  FALLBACK_REASON,
  NODES,
  REASON_MAX,
  RouteDecision,
  RouteEvent,
} from "./trace.ts";

const SUMMARIZE: SummarizeEvent = { type: "summarize", messages: 8, summary: "- decisão A", promptTokens: null };
const BY_ROUTER: RouteDecision = { route: "plan-and-execute", reason: "várias etapas", source: "router" };
const SWITCH = { from: "p/principal", to: "p/reserva", failure: "HTTP 503", attempts: 2 };
const EVENTS: TraceEvent[] = [
  { type: "plan", steps: ["Listar"] },
  { type: "action", tool: "list_alerts", args: {} },
  { type: "observation", tool: "list_alerts", result: { alerts: [] } },
  { type: "answer", text: "nenhum alerta" },
];

describe("RouteDecision e RouteEvent", () => {
  it("aceitam as três origens; failure só com fallback, e sempre com ele", () => {
    assert.ok(RouteDecision.safeParse(BY_ROUTER).success);
    assert.ok(RouteDecision.safeParse({ route: "react", reason: CLIENT_REASON, source: "client" }).success);
    const fallback = { route: "react", reason: FALLBACK_REASON, source: "fallback", failure: "TIMEOUT" };
    assert.ok(RouteDecision.safeParse(fallback).success);
    assert.ok(RouteEvent.safeParse({ type: "route", ...fallback }).success);

    assert.ok(!RouteDecision.safeParse({ ...fallback, failure: undefined }).success, "fallback sem failure");
    assert.ok(!RouteDecision.safeParse({ ...BY_ROUTER, failure: "TIMEOUT" }).success, "failure sem fallback");
    assert.ok(!RouteDecision.safeParse({ ...BY_ROUTER, source: "cliente" }).success);
    assert.ok(!RouteEvent.safeParse({ type: "route", ...BY_ROUTER, failure: "x" }).success);
  });

  it("motivo de 1 a 200 caracteres; rota não vazia", () => {
    assert.equal(REASON_MAX, 200);
    assert.ok(RouteDecision.safeParse({ ...BY_ROUTER, reason: "x".repeat(200) }).success);
    assert.ok(!RouteDecision.safeParse({ ...BY_ROUTER, reason: "x".repeat(201) }).success);
    assert.ok(!RouteDecision.safeParse({ ...BY_ROUTER, reason: "" }).success);
    assert.ok(!RouteDecision.safeParse({ ...BY_ROUTER, route: "" }).success);
  });

  it("motivos fixos e nós em português", () => {
    assert.equal(CLIENT_REASON, "pedida no campo strategy");
    assert.equal(FALLBACK_REASON, "rota padrão: o roteador falhou");
    assert.deepEqual(NODES, { context: "contexto", router: "roteador", response: "resposta" });
  });
});

describe("ChatTraceEvent", () => {
  it("handoff (020): com node, e com as mesmas regras de failure e brief", () => {
    const handoff = { type: "handoff", node: "team", turn: 1, to: "fim", brief: "", failure: "parse" };
    assert.ok(ChatTraceEvent.safeParse(handoff).success);
    assert.ok(!ChatTraceEvent.safeParse({ ...handoff, to: "executor" }).success);
    assert.ok(!ChatTraceEvent.safeParse({ ...handoff, failure: undefined }).success);
    assert.ok(!ChatTraceEvent.safeParse({ ...handoff, node: undefined }).success);
  });

  it("todo evento precisa de node não vazio, inclusive summarize e route", () => {
    for (const event of [SUMMARIZE, { type: "route", ...BY_ROUTER }, ...EVENTS]) {
      assert.ok(ChatTraceEvent.safeParse({ ...event, node: "x" }).success, event.type);
      assert.ok(!ChatTraceEvent.safeParse(event).success, `${event.type} sem node`);
      assert.ok(!ChatTraceEvent.safeParse({ ...event, node: "" }).success, `${event.type} com node vazio`);
    }
  });

  it("fallback: modelos, tipo de 1 a 100 caracteres e 1 ou 2 tentativas, com node (014)", () => {
    const event = { type: "fallback", node: "react", ...SWITCH };
    const ok = (over: object) => ChatTraceEvent.safeParse({ ...event, ...over }).success;
    assert.ok(ok({}) && ok({ attempts: 1, failure: "TIMEOUT" }) && ok({ failure: "x".repeat(100) }));
    for (const bad of [{ attempts: 0 }, { attempts: 3 }, { attempts: 1.5 }, { failure: "" }, { failure: "x".repeat(101) }]) assert.ok(!ok(bad), JSON.stringify(bad));
    for (const bad of [{ from: "" }, { to: "" }, { node: "" }, { from: undefined }, { node: undefined }]) assert.ok(!ok(bad), JSON.stringify(bad));
  });

  it("route com failure sem fallback é recusado também no trace", () => {
    const event = { type: "route", ...BY_ROUTER, failure: "TIMEOUT", node: "roteador" };
    assert.ok(!ChatTraceEvent.safeParse(event).success);
  });
});

describe("attributeNodes", () => {
  it("contexto, roteador, a rota e resposta, nessa ordem", () => {
    const trace = attributeNodes({ summarize: SUMMARIZE, decision: BY_ROUTER, events: EVENTS });
    assert.deepEqual(
      trace.map((e) => [e.node, e.type]),
      [
        ["contexto", "summarize"],
        ["roteador", "route"],
        ["plan-and-execute", "plan"],
        ["plan-and-execute", "action"],
        ["plan-and-execute", "observation"],
        ["resposta", "answer"],
      ],
    );
    assert.deepEqual(trace[1], { node: "roteador", type: "route", ...BY_ROUTER });
    assert.deepEqual(trace.slice(2).map(({ node: _, ...e }) => e), EVENTS);
    for (const event of trace) assert.ok(ChatTraceEvent.safeParse(event).success);
  });

  it("a troca de modelo é o primeiro evento da etapa em que aconteceu (014)", () => {
    const at = (node: string, summarize: SummarizeEvent | null = SUMMARIZE) =>
      attributeNodes({ summarize, decision: BY_ROUTER, events: EVENTS, fallback: { ...SWITCH, node } }).map((e) => `${e.node}:${e.type}`);
    const rest = ["plan-and-execute:plan", "plan-and-execute:action", "plan-and-execute:observation", "resposta:answer"];
    assert.deepEqual(at("contexto"), ["contexto:fallback", "contexto:summarize", "roteador:route", ...rest]);
    assert.deepEqual(at("contexto", null), ["contexto:fallback", "roteador:route", ...rest]);
    assert.deepEqual(at("roteador"), ["contexto:summarize", "roteador:fallback", "roteador:route", ...rest]);
    assert.deepEqual(at("plan-and-execute"), ["contexto:summarize", "roteador:route", "plan-and-execute:fallback", ...rest]);

    const [event] = attributeNodes({ summarize: null, decision: BY_ROUTER, events: EVENTS, fallback: { ...SWITCH, node: "roteador" } });
    assert.deepEqual(event, { type: "fallback", ...SWITCH, node: "roteador" });
    assert.ok(ChatTraceEvent.safeParse(event).success);
  });

  it("sem resumo, começa pelo route", () => {
    const trace = attributeNodes({ summarize: null, decision: BY_ROUTER, events: EVENTS });
    assert.deepEqual(trace.map((e) => e.node).slice(0, 2), ["roteador", "plan-and-execute"]);
  });

  it("um answer reprovado fica com a rota; só o último vai para resposta", () => {
    const reflected: TraceEvent[] = [
      { type: "answer", text: "rascunho" },
      { type: "critique", text: "errado", verdict: "reprovada", remainingSteps: [] },
      { type: "answer", text: "final" },
    ];
    const decision: RouteDecision = { route: "reflection", reason: "conferir", source: "router" };
    const trace = attributeNodes({ summarize: null, decision, events: reflected });
    assert.deepEqual(trace.map((e) => e.node), ["roteador", "reflection", "reflection", "resposta"]);
  });

  it("o último answer vai para resposta mesmo com a crítica que o aprovou depois dele", () => {
    const approved: TraceEvent[] = [
      { type: "answer", text: "final" },
      { type: "critique", text: "", verdict: "aprovada", remainingSteps: [] },
    ];
    const decision: RouteDecision = { route: "reflection", reason: "conferir", source: "router" };
    const trace = attributeNodes({ summarize: null, decision, events: approved });
    assert.deepEqual(trace.map((e) => [e.node, e.type]), [["roteador", "route"], ["resposta", "answer"], ["reflection", "critique"]]);
  });

  it("sem nenhum answer, nada vai para resposta", () => {
    const events: TraceEvent[] = [{ type: "thought", text: "pensando" }];
    const trace = attributeNodes({ summarize: null, decision: BY_ROUTER, events });
    assert.deepEqual(trace.map((e) => e.node), ["roteador", "plan-and-execute"]);
  });

  it("o node das estratégias é a rota da decisão, venha ela de onde vier", () => {
    const decision: RouteDecision = { route: "react", reason: FALLBACK_REASON, source: "fallback", failure: "Error" };
    const trace = attributeNodes({ summarize: null, decision, events: EVENTS });
    assert.deepEqual(trace.map((e) => e.node), ["roteador", "react", "react", "react", "resposta"]);
  });
});

describe("attributeNodes: andamento parcial, de um pedido que falhou (015)", () => {
  const nodes = (trace: ChatTraceEvent[]) => trace.map((e) => `${e.node}:${e.type}`);

  it("sem rota decidida: só o summarize e a troca do contexto ou do roteador", () => {
    const at = (node: string, summarize: SummarizeEvent | null = SUMMARIZE) =>
      nodes(attributeNodes({ summarize, decision: null, events: [], fallback: { ...SWITCH, node } }));
    assert.deepEqual(nodes(attributeNodes({ summarize: null, decision: null, events: [] })), []);
    assert.deepEqual(at("contexto"), ["contexto:fallback", "contexto:summarize"]);
    assert.deepEqual(at("roteador"), ["contexto:summarize", "roteador:fallback"]);
    assert.deepEqual(at("roteador", null), ["roteador:fallback"]);
  });

  it("com rota e sem resposta entregue: o answer da estratégia fica com a rota", () => {
    const trace = attributeNodes({ summarize: null, decision: BY_ROUTER, events: EVENTS, delivered: false });
    assert.deepEqual(nodes(trace).slice(1), EVENTS.map((e) => `plan-and-execute:${e.type}`));
    for (const event of trace) assert.ok(ChatTraceEvent.safeParse(event).success);
  });

  it("estratégia que não terminou: o route e a troca dela", () => {
    const trace = attributeNodes({
      summarize: null,
      decision: BY_ROUTER,
      events: [],
      fallback: { ...SWITCH, node: "plan-and-execute" },
      delivered: false,
    });
    assert.deepEqual(nodes(trace), ["roteador:route", "plan-and-execute:fallback"]);
  });
});
