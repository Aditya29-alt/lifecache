import { describe, expect, it, vi } from "vitest";
import {
  getEnvReadiness,
  getPublicEnv,
  getServerEnv,
} from "@/lib/env";

vi.mock("next/server", async () => {
  const actual = await vi.importActual<typeof import("next/server")>(
    "next/server",
  );
  return {
    ...actual,
    connection: vi.fn().mockResolvedValue(undefined),
  };
});

describe("environment configuration", () => {
  it("validates valid public env configuration", () => {
    const env = getPublicEnv({
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key-value",
    });

    expect(env.NEXT_PUBLIC_SUPABASE_URL).toBe("https://example.supabase.co");
    expect(env.NEXT_PUBLIC_SUPABASE_ANON_KEY).toBe("anon-key-value");
  });

  it("rejects malformed Supabase URL", () => {
    expect(() =>
      getPublicEnv({
        NEXT_PUBLIC_SUPABASE_URL: "not-a-url",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key-value",
      }),
    ).toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
  });

  it("applies default Gemini models in server env validation", () => {
    const env = getServerEnv({
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key-value",
      GEMINI_API_KEY: "test-gemini-key",
    });

    expect(env.GEMINI_GENERATION_MODEL).toBe("gemini-2.5-flash");
    expect(env.GEMINI_EMBEDDING_MODEL).toBe("gemini-embedding-001");
    expect(env.SUPABASE_SERVICE_ROLE_KEY).toBeUndefined();
  });

  it("reports readiness booleans without exposing secret values", () => {
    const readiness = getEnvReadiness({
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
      GEMINI_API_KEY: "secret-key",
    });

    expect(readiness).toEqual({
      supabasePublicConfigured: true,
      geminiConfigured: true,
      serviceRoleConfigured: false,
    });
  });
});

describe("GET /api/health", () => {
  it("returns ok payload and readiness flags without leaking secrets", async () => {
    const originalGeminiKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "super-secret-value";

    try {
      const { GET } = await import("@/app/api/health/route");
      const response = await GET();
      expect(response.status).toBe(200);

      const body = (await response.json()) as {
        status: string;
        app: string;
        timestamp: string;
        checks: {
          supabasePublicConfigured: boolean;
          geminiConfigured: boolean;
          serviceRoleConfigured: boolean;
        };
      };

      expect(body.status).toBe("ok");
      expect(body.app).toBe("lifecache");
      expect(typeof body.timestamp).toBe("string");
      expect(body.checks.geminiConfigured).toBe(true);
      expect(JSON.stringify(body)).not.toContain("super-secret-value");
    } finally {
      if (originalGeminiKey === undefined) {
        delete process.env.GEMINI_API_KEY;
      } else {
        process.env.GEMINI_API_KEY = originalGeminiKey;
      }
    }
  });
});
