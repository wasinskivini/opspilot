// ScriptedModel cujas respostas esperam o teste, para simular análises lentas ou paradas.
import { ScriptedModel } from "./scripted-model.ts";

/** Cada chamada espera por `gates[i]`, se houver, antes de responder o passo i do roteiro. */
export class GatedModel extends ScriptedModel {
  readonly gates: Array<Promise<void> | undefined> = [];
  #calls = 0;
  override async _generate(...args: Parameters<ScriptedModel["_generate"]>) {
    const call = this.#calls++;
    const answer = super._generate(...args);
    answer.catch(() => {}); // o erro é de quem espera, depois do portão
    await this.gates[call];
    return answer;
  }
}

/** Promessa liberada pelo teste. */
export function gate(): { open: () => void; promise: Promise<void> } {
  let open = () => {};
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { open, promise };
}
