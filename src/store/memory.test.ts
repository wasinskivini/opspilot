import { createMemoryStore } from "./memory.ts";
import { describeStoreContract } from "./testing/store-contract.ts";

describeStoreContract("MemoryStore", {
  setup: async (now) => createMemoryStore({ now }),
});
