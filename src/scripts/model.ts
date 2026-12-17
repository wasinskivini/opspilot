// Baixa e confere o modelo de proximidade da memória (feature 008, research R4): npm run model
// Depois disso, o primeiro pedido com userId não espera o download, e `npm test` roda o teste semântico.
import { resolve } from "node:path";
import { createEmbed, loadModel, MODEL_CACHE_DIR, MODEL_ID } from "../memory/embeddings.ts";
import { displayPath } from "../store/paths.ts";

async function main(argv: string[]): Promise<number> {
  if (argv.length > 0) {
    console.error(`argumento inesperado "${argv[0]}"\nuso: npm run model`);
    return 2;
  }
  console.log(`Carregando ${MODEL_ID} (na primeira vez, baixa cerca de 130 MB)...`);
  try {
    await loadModel();
    // De novo, só do cache: é assim que o servidor e os testes vão carregar, mesmo sem rede.
    const vector = await createEmbed(() => loadModel({ localOnly: true }))("teste");
    console.log(`modelo ok: ${vector.length} posições, em ${displayPath(resolve(MODEL_CACHE_DIR))}`);
    return 0;
  } catch (e) {
    console.error(`não foi possível obter o modelo: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
