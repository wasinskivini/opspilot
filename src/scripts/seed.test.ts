import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSeedArgs, SeedUsageError } from "./seed.ts";

describe("parseSeedArgs", () => {
  it("sem argumentos: aplica o seed na base de OPSPILOT_DB", () => {
    assert.deepEqual(parseSeedArgs([]), {});
  });

  it("qualquer flag ou argumento é rejeitado, apontando para OPSPILOT_DB", () => {
    for (const argv of [["--store", "sqlite"], ["--store=json"], ["--foo"], ["x"]]) {
      assert.throws(
        () => parseSeedArgs(argv),
        (e: unknown) =>
          e instanceof SeedUsageError &&
          /não aceita flags/.test(e.message) &&
          /OPSPILOT_DB/.test(e.message),
        `argv: ${argv.join(" ")}`,
      );
    }
  });

  it("a mensagem nomeia o que veio", () => {
    assert.throws(() => parseSeedArgs(["--store", "sqlite"]), /"--store"/);
    assert.throws(() => parseSeedArgs(["x"]), /"x"/);
  });
});
