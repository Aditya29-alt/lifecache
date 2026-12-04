import {
  classifyGeminiError,
  GeminiInvalidOutputError,
  getGeminiServerClient,
} from "@/lib/ai/gemini";

export const EMBEDDING_DIMENSIONS = 768;
export type EmbeddingTaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

export interface EmbeddingGenerationOptions {
  taskType?: EmbeddingTaskType;
  title?: string;
}

/**
 * Validates that a vector matches the configured pgvector dimensionality and
 * contains only finite numeric coordinates before DB insertion or RPC querying.
 */
export function validateEmbeddingVector(
  values: unknown,
  expectedDimensions: number = EMBEDDING_DIMENSIONS,
): number[] {
  if (!Array.isArray(values)) {
    throw new GeminiInvalidOutputError(
      "Gemini embedding response did not include a numeric vector.",
    );
  }

  if (values.length !== expectedDimensions) {
    throw new GeminiInvalidOutputError(
      `Expected ${expectedDimensions}-dimensional embedding, received ${values.length}.`,
    );
  }

  for (let index = 0; index < values.length; index += 1) {
    const coordinate = values[index];
    if (typeof coordinate !== "number" || !Number.isFinite(coordinate)) {
      throw new GeminiInvalidOutputError(
        `Embedding coordinate at index ${index} is not a finite number.`,
      );
    }
  }

  return values as number[];
}

/**
 * Formats a validated embedding array into pgvector text notation `[v1,v2,...]`.
 */
export function formatPgVector(embedding: number[]): string {
  const validated = validateEmbeddingVector(embedding);
  return `[${validated.join(",")}]`;
}

/**
 * Generates embeddings server-side for one or more texts using the configured
 * Gemini embedding model and strictly validates 768-dimensional vectors.
 */
export async function generateBatchEmbeddings(
  texts: string[],
  options: EmbeddingGenerationOptions = {},
): Promise<number[][]> {
  const normalized = texts.map((text) => text.trim());
  if (normalized.length === 0 || normalized.some((text) => text.length === 0)) {
    throw new GeminiInvalidOutputError(
      "Cannot generate embeddings for empty text.",
    );
  }

  const taskType = options.taskType ?? "RETRIEVAL_DOCUMENT";
  const { ai, embeddingModel } = getGeminiServerClient();

  try {
    const response = await ai.models.embedContent({
      model: embeddingModel,
      contents: normalized,
      config: {
        outputDimensionality: EMBEDDING_DIMENSIONS,
        taskType,
        ...(options.title && taskType === "RETRIEVAL_DOCUMENT"
          ? { title: options.title }
          : {}),
      },
    });

    const rawEmbeddings = response.embeddings ?? [];
    if (rawEmbeddings.length !== normalized.length) {
      throw new GeminiInvalidOutputError(
        `Expected ${normalized.length} embedding(s), received ${rawEmbeddings.length}.`,
      );
    }

    return rawEmbeddings.map((entry) =>
      validateEmbeddingVector(entry?.values, EMBEDDING_DIMENSIONS),
    );
  } catch (error) {
    if (error instanceof GeminiInvalidOutputError) {
      throw error;
    }
    throw classifyGeminiError(error);
  }
}

/**
 * Generates a single validated 768-dimensional Gemini embedding vector.
 */
export async function generateTextEmbedding(
  text: string,
  options: EmbeddingGenerationOptions = {},
): Promise<number[]> {
  const [vector] = await generateBatchEmbeddings([text], options);
  return vector;
}
