// Store em memória: nasce com o seed e não grava nada em disco. Usado nos testes e em
// comparações descartáveis (`--store memory`).
import {
  selectAlerts,
  selectIncidents,
  selectRunbook,
  selectServices,
  withOpenedIncident,
  withResolvedIncident,
} from "./dataset.ts";
import { seedDataset } from "./seed-data.ts";
import type { OpsStore } from "./ops-store.ts";

export interface MemoryStoreOptions {
  now?: () => Date;
}

export function createMemoryStore({ now = () => new Date() }: MemoryStoreOptions = {}): OpsStore {
  let data = seedDataset();

  return {
    async listServices() {
      return selectServices(data);
    },

    async listAlerts(status) {
      return selectAlerts(data, status);
    },

    async listIncidents(filter) {
      return selectIncidents(data, filter);
    },

    async openIncident(input) {
      const result = withOpenedIncident(data, input, now());
      data = result.data;
      return result.incident;
    },

    async resolveIncident(id, summary) {
      const result = withResolvedIncident(data, id, now(), summary);
      data = result.data;
      return result.incident;
    },

    async getRunbook(service) {
      return selectRunbook(data, service);
    },

    async reset() {
      data = seedDataset();
    },
  };
}
