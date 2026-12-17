// Ferramenta de memória do agente (features 008 e 009, specs/009-learning-reflector/contracts/learning.md).
// Criada a cada pedido com userId e somada às de `createTools`, que não muda: arena, bench e MCP continuam
// sem ela. Não há ferramenta para gravar: isso é do refletor de aprendizado (learning.ts).
//
// O usuário fica na closure, fora do schema: o modelo não consegue informá-lo nem trocá-lo, mesmo que a
// mensagem peça (008, research R9).
import { tool, type StructuredToolInterface } from "@langchain/core/tools";
import { z } from "zod";
import { MemoryId } from "../domain/schemas.ts";
import type { MemoryStore } from "../memory/memory-store.ts";
import { opText, runOp } from "./ops-tool-defs.ts";

const ForgetInput = z.object({ id: MemoryId.describe("Id do fato no formato MEM-NNN, ex.: MEM-001") });
const ForgetOutput = z.object({ forgotten: MemoryId });

export function createMemoryTools(memories: MemoryStore, userId: string): StructuredToolInterface[] {
  const forgetPreference = tool(
    async ({ id }) =>
      opText(
        await runOp(ForgetOutput, async () => {
          await memories.forget(userId, id);
          return { forgotten: id };
        }),
      ),
    {
      name: "forget_preference",
      // As duas últimas frases são o único aviso ao agente de que existe aprendizado (009, research R7).
      description:
        "Apaga definitivamente uma preferência ou um fato guardado sobre a pessoa, pelo id MEM-NNN. Use quando " +
        "ela pedir para esquecer algo ou corrigir um fato listado no pedido. Não use com id inventado: use os " +
        "ids dos fatos listados no pedido; se o fato não estiver entre eles, diga que não o encontrou. Não use " +
        "para encerrar incidentes (use resolve_incident). Não há ferramenta para guardar: o que a pessoa conta " +
        "de duradouro é guardado automaticamente depois da resposta. Então não diga que já guardou nem que não " +
        "consegue guardar.",
      schema: ForgetInput,
    },
  );

  return [forgetPreference];
}
