// O `ChatOpenAI` real com a rede trocada, só para testes: mostra o corpo que o provedor receberia e devolve um
// roteiro de respostas.
import { ChatOpenAI } from "@langchain/openai";

/** Uma resposta do provedor. Sem `promptTokens`, ela não informa o uso. */
export interface ProviderReply {
  /** A mensagem do modelo, ou o texto do erro quando `status` não é 200. */
  message: unknown;
  promptTokens?: number;
  status?: number;
}

/** O que interessa do corpo enviado. */
export interface SentBody {
  messages: Array<{
    role: string;
    content?: string | null;
    tool_calls?: Array<{ function: { name: string; arguments: string } }>;
  }>;
  tools?: unknown[];
}

/** Mensagem só com texto. */
export const textMessage = (content: string) => ({ role: "assistant", content });

/** Mensagem com uma chamada de ferramenta. `args` em texto vai como está (JSON quebrado). */
export const toolCallMessage = (name: string, args: unknown, content: string | null = null) => ({
  role: "assistant",
  content,
  tool_calls: [
    { type: "function", function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) } },
  ],
});

/** Ids únicos por resposta, como num provedor real: com ids repetidos, o LangGraph junta as mensagens. */
export function responseBody({ message, promptTokens, status = 200 }: ProviderReply, call: number): unknown {
  if (status !== 200) return { error: { message, code: status } };
  const usage =
    promptTokens === undefined
      ? {}
      : { usage: { prompt_tokens: promptTokens, completion_tokens: 1, total_tokens: promptTokens + 1 } };
  const { tool_calls: calls } = message as { tool_calls?: object[] };
  const unique = calls ? { tool_calls: calls.map((c, i) => ({ ...c, id: `call-${call}-${i}` })) } : {};
  const choices = [{ index: 0, finish_reason: "stop", message: { ...(message as object), ...unique } }];
  return { id: `reply-${call}`, object: "chat.completion", created: 1, model: "m", choices, ...usage };
}

/** Responde na ordem do roteiro; quando ele acaba, repete a última resposta. */
export function fakeOpenAi(...script: ProviderReply[]): { model: ChatOpenAI; bodies: SentBody[] } {
  const bodies: SentBody[] = [];
  const fakeFetch = async (_url: unknown, init?: RequestInit) => {
    const reply = script[Math.min(bodies.length, script.length - 1)];
    if (reply === undefined) throw new Error("fakeOpenAi: roteiro vazio");
    bodies.push(JSON.parse(String(init?.body)) as SentBody);
    return new Response(JSON.stringify(responseBody(reply, bodies.length)), {
      status: reply.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  };
  const model = new ChatOpenAI({
    apiKey: "x",
    model: "m",
    maxRetries: 0,
    configuration: { baseURL: "http://127.0.0.1:1/v1", fetch: fakeFetch },
  });
  return { model, bodies };
}
