// O id do pedido em curso (015, research R6).
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, it } from "node:test";
import { currentRequestId, withRequestId } from "./request-context.ts";

describe("withRequestId", () => {
  it("vale para o que roda dentro, inclusive depois de esperas e em execuções simultâneas", async () => {
    const seen = await Promise.all(
      ["a", "b", "c"].map((id, i) =>
        withRequestId(id, async () => {
          const before = currentRequestId();
          await sleep(10 - i * 3);
          return [before, await Promise.resolve().then(currentRequestId)];
        }),
      ),
    );
    assert.deepEqual(seen, [["a", "a"], ["b", "b"], ["c", "c"]]);
    assert.equal(currentRequestId(), undefined);
  });

  it("devolve o que a função devolve, e o trabalho em segundo plano mantém o id", async () => {
    const later = withRequestId("a", () => new Promise((resolve) => setTimeout(() => resolve(currentRequestId()), 5)));
    assert.equal(withRequestId("b", () => 42), 42);
    assert.equal(await later, "a");
  });
});

describe("src/obs é folha", () => {
  it("não importa nenhuma camada", async () => {
    const { readdir, readFile } = await import("node:fs/promises");
    const dir = new URL(".", import.meta.url);
    for (const file of (await readdir(dir)).filter((f) => !f.endsWith(".test.ts"))) {
      const imports = [...(await readFile(new URL(file, dir), "utf8")).matchAll(/from "([^"]+)"/g)].map((m) => m[1]!);
      for (const path of imports) assert.match(path, /^(\.\/|node:)/, `${file} importa ${path}`);
    }
  });
});
