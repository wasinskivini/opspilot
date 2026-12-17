// Representação numérica de textos, calculada nesta máquina (feature 008, research R1 e R3). Nenhum texto
// sai daqui: só o download do modelo, uma vez, usa a rede.
//
// Importar este módulo não carrega a biblioteca nem o modelo: quem não usa memória não paga por ela.

/** Posições do vetor do modelo. Igual ao CHECK da tabela `memories` (384 × 4 bytes). */
export const EMBEDDING_SIZE = 384;

/**
 * Multilíngue: o all-MiniLM-L6-v2 não entende português o bastante (research R1). A revisão e o formato
 * são fixos porque os limites de memory-store.ts só valem para estes pesos. Trocar o modelo exige
 * recalcular os vetores já gravados.
 */
export const MODEL_ID = "Xenova/paraphrase-multilingual-MiniLM-L12-v2";
const MODEL_REVISION = "2c4055b12046f11709e9df2c122e59ffbdc2f900";
const MODEL_DTYPE = "q8";

/** O padrão da biblioteca fica em node_modules e some num `npm ci`. `data/` é ignorada pelo git. */
export const MODEL_CACHE_DIR = "./data/models";

/** Texto → vetor de 384 números com norma 1: o produto escalar de dois deles é a similaridade. */
export type Embed = (text: string) => Promise<Float32Array>;

/** O que usamos do pipeline `feature-extraction`. */
export type Extractor = (
  text: string,
  options: { pooling: "mean"; normalize: true },
) => Promise<{ data: ArrayLike<number> }>;

/** A pasta da revisão dentro do cache, usada como um modelo local. */
const CACHED_MODEL = `${MODEL_ID}/${MODEL_REVISION}`;

/**
 * Carrega o modelo do cache, sem tocar na rede; se faltar, baixa (cerca de 130 MB), salvo com `localOnly`.
 *
 * O caminho comum da biblioteca (`pipeline` com `revision`) consulta o huggingface.co em toda carga, mesmo
 * com o modelo em cache e com `local_files_only`: sem rede, a memória sairia do ar (research R4).
 * @throws ModelFileNotFoundError com `localOnly`, se o modelo não estiver no cache
 */
export async function loadModel({ localOnly = false }: { localOnly?: boolean } = {}): Promise<Extractor> {
  const { env, ModelFileNotFoundError, pipeline } = await import("@huggingface/transformers");
  env.cacheDir = MODEL_CACHE_DIR;
  env.localModelPath = MODEL_CACHE_DIR;

  const fromCache = async () => {
    env.allowLocalModels = true;
    env.allowRemoteModels = false;
    const extractor = await pipeline("feature-extraction", CACHED_MODEL, { dtype: MODEL_DTYPE, local_files_only: true });
    // Download interrompido: a biblioteca monta o pipeline mesmo sem o tokenizer, e ele só falha no uso.
    if (!extractor.tokenizer) throw new ModelFileNotFoundError("tokenizer ausente no cache do modelo");
    return extractor;
  };
  const download = () => {
    // Ligado, ele acharia o config.json da `main` no cache e não gravaria o da revisão.
    env.allowLocalModels = false;
    env.allowRemoteModels = true;
    return pipeline("feature-extraction", MODEL_ID, { dtype: MODEL_DTYPE, revision: MODEL_REVISION });
  };

  const extractor = await fromCache().catch((error: unknown) => {
    if (localOnly || !(error instanceof ModelFileNotFoundError)) throw error;
    return download();
  });
  return async (text, options) => {
    const { data } = await extractor(text, options);
    return { data: data as Float32Array };
  };
}

/**
 * Carga única e preguiçosa: chamadas simultâneas esperam a mesma promessa. Uma carga que falha é
 * descartada, e a chamada seguinte tenta de novo.
 */
export function createEmbed(load: () => Promise<Extractor>): Embed {
  let loading: Promise<Extractor> | undefined;
  return async (text) => {
    loading ??= load().catch((error: unknown) => {
      loading = undefined;
      throw error;
    });
    const extractor = await loading;
    const { data } = await extractor(text, { pooling: "mean", normalize: true });
    if (data.length !== EMBEDDING_SIZE) {
      throw new Error(`o modelo devolveu ${data.length} posições; esperava ${EMBEDDING_SIZE}`);
    }
    return Float32Array.from(data); // cópia: o buffer é da biblioteca
  };
}

/** Singleton do processo. */
export const embed: Embed = createEmbed(loadModel);
