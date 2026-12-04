import { GoogleGenAI } from "@google/genai";
import { getServerEnv } from "@/lib/env";

export class GeminiConfigurationError extends Error {
  constructor(message = "Gemini API key is not configured on the server.") {
    super(message);
    this.name = "GeminiConfigurationError";
  }
}

export class GeminiRateLimitError extends Error {
  constructor(
    message = "Gemini API rate limit reached. Please retry shortly.",
  ) {
    super(message);
    this.name = "GeminiRateLimitError";
  }
}

export class GeminiInvalidOutputError extends Error {
  constructor(
    message = "Gemini returned an invalid or incomplete extraction response.",
  ) {
    super(message);
    this.name = "GeminiInvalidOutputError";
  }
}

export class GeminiProviderError extends Error {
  constructor(
    message = "Gemini AI request failed due to a provider error. Please retry.",
  ) {
    super(message);
    this.name = "GeminiProviderError";
  }
}

/**
 * Instantiates a server-only Google Gen AI SDK client using validated server env.
 * Never callable from browser contexts and never leaks API keys in errors.
 */
export function getGeminiServerClient(): {
  ai: GoogleGenAI;
  generationModel: string;
  embeddingModel: string;
} {
  if (typeof window !== "undefined") {
    throw new GeminiConfigurationError(
      "Gemini client cannot be initialized in a browser context.",
    );
  }

  let env: ReturnType<typeof getServerEnv>;
  try {
    env = getServerEnv();
  } catch {
    throw new GeminiConfigurationError(
      "GEMINI_API_KEY is missing or server environment configuration is invalid.",
    );
  }

  return {
    ai: new GoogleGenAI({ apiKey: env.GEMINI_API_KEY }),
    generationModel: env.GEMINI_GENERATION_MODEL,
    embeddingModel: env.GEMINI_EMBEDDING_MODEL,
  };
}

/**
 * Normalizes unknown SDK/HTTP errors from Gemini into safe, typed domain errors
 * without exposing API keys or internal headers.
 */
export function classifyGeminiError(error: unknown): Error {
  if (
    error instanceof GeminiConfigurationError ||
    error instanceof GeminiRateLimitError ||
    error instanceof GeminiInvalidOutputError ||
    error instanceof GeminiProviderError
  ) {
    return error;
  }

  const status =
    typeof error === "object" && error !== null && "status" in error
      ? (error as { status?: unknown }).status
      : undefined;

  const rawMessage = error instanceof Error ? error.message : String(error);
  const lower = rawMessage.toLowerCase();

  if (
    status === 429 ||
    lower.includes("429") ||
    lower.includes("resource_exhausted") ||
    lower.includes("rate limit") ||
    lower.includes("quota")
  ) {
    return new GeminiRateLimitError();
  }

  if (
    status === 401 ||
    status === 403 ||
    lower.includes("api key not valid") ||
    lower.includes("permission_denied")
  ) {
    return new GeminiConfigurationError(
      "Gemini API credentials were rejected by the provider.",
    );
  }

  return new GeminiProviderError();
}
