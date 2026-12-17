// Callback do LangChain que anota as chamadas ao modelo, só para testes.
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";

export class CallObserver extends BaseCallbackHandler {
  name = "call-observer";
  /** Ids das chamadas, na ordem. */
  readonly started: string[] = [];
  readonly ended: string[] = [];
  readonly #failure: Error | undefined;

  /** Com `failure`, todo evento lança. */
  constructor(failure?: Error) {
    super();
    this.awaitHandlers = true;
    this.#failure = failure;
  }

  override handleChatModelStart(_model: unknown, _messages: unknown, runId: string): void {
    this.started.push(runId);
    if (this.#failure) throw this.#failure;
  }

  override handleLLMEnd(_output: unknown, runId: string): void {
    this.ended.push(runId);
    if (this.#failure) throw this.#failure;
  }
}
