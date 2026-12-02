import { z } from "zod";

/** Public environment variables safe for browser and server use. */
export const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z
    .string()
    .trim()
    .url("NEXT_PUBLIC_SUPABASE_URL must be a valid URL"),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z
    .string()
    .trim()
    .min(1, "NEXT_PUBLIC_SUPABASE_ANON_KEY is required"),
});

/** Server-only environment variables that must never be exposed to clients. */
export const serverEnvSchema = publicEnvSchema.extend({
  GEMINI_API_KEY: z.string().trim().min(1, "GEMINI_API_KEY is required"),
  SUPABASE_SERVICE_ROLE_KEY: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined)),
  GEMINI_GENERATION_MODEL: z
    .string()
    .trim()
    .min(1)
    .default("gemini-2.5-flash"),
  GEMINI_EMBEDDING_MODEL: z
    .string()
    .trim()
    .min(1)
    .default("gemini-embedding-001"),
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;
export type ServerEnv = z.infer<typeof serverEnvSchema>;

function formatValidationIssues(issues: z.ZodIssue[]): string {
  return issues
    .map((issue) => {
      const path = issue.path.join(".") || "env";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}

/**
 * Validates and returns public Supabase configuration.
 * Throws a descriptive error if required public variables are missing or malformed.
 */
export function getPublicEnv(
  source: Record<string, string | undefined> = {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  },
): PublicEnv {
  const parsed = publicEnvSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(
      `Invalid public environment configuration: ${formatValidationIssues(parsed.error.issues)}`,
    );
  }
  return parsed.data;
}

/**
 * Validates and returns full server-side environment configuration.
 * Enforces a hard runtime guard against accidental client-side execution.
 */
export function getServerEnv(
  source: Record<string, string | undefined> = process.env,
): ServerEnv {
  if (typeof window !== "undefined") {
    throw new Error("getServerEnv() cannot be called in a browser context.");
  }

  const parsed = serverEnvSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(
      `Invalid server environment configuration: ${formatValidationIssues(parsed.error.issues)}`,
    );
  }
  return parsed.data;
}

export interface EnvReadiness {
  supabasePublicConfigured: boolean;
  geminiConfigured: boolean;
  serviceRoleConfigured: boolean;
}

/**
 * Checks whether required runtime integrations are configured without exposing values.
 */
export function getEnvReadiness(
  source: Record<string, string | undefined> = process.env,
): EnvReadiness {
  const supabasePublicConfigured = publicEnvSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: source.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: source.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  }).success;

  const geminiConfigured =
    typeof source.GEMINI_API_KEY === "string" &&
    source.GEMINI_API_KEY.trim().length > 0;

  const serviceRoleConfigured =
    typeof source.SUPABASE_SERVICE_ROLE_KEY === "string" &&
    source.SUPABASE_SERVICE_ROLE_KEY.trim().length > 0;

  return {
    supabasePublicConfigured,
    geminiConfigured,
    serviceRoleConfigured,
  };
}
