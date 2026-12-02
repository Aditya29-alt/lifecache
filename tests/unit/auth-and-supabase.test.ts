import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  isAuthPath,
  isProtectedPath,
  sanitizeRedirectPath,
} from "@/lib/supabase/auth-routes";

const mockGetUser = vi.fn();

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(() => ({
    auth: {
      getUser: mockGetUser,
    },
  })),
}));

describe("auth route helpers", () => {
  it("identifies protected workspace paths", () => {
    expect(isProtectedPath("/timeline")).toBe(true);
    expect(isProtectedPath("/memories/123")).toBe(true);
    expect(isProtectedPath("/capture")).toBe(true);
    expect(isProtectedPath("/ask")).toBe(true);
    expect(isProtectedPath("/")).toBe(false);
    expect(isProtectedPath("/login")).toBe(false);
  });

  it("identifies guest auth routes", () => {
    expect(isAuthPath("/login")).toBe(true);
    expect(isAuthPath("/signup")).toBe(true);
    expect(isAuthPath("/timeline")).toBe(false);
  });

  it("sanitizes redirect targets to prevent open redirects", () => {
    expect(sanitizeRedirectPath(undefined)).toBe("/timeline");
    expect(sanitizeRedirectPath("")).toBe("/timeline");
    expect(sanitizeRedirectPath("https://evil.example.com")).toBe("/timeline");
    expect(sanitizeRedirectPath("//evil.example.com")).toBe("/timeline");
    expect(sanitizeRedirectPath("/capture?tab=upload")).toBe(
      "/capture?tab=upload",
    );
  });
});

describe("proxy route protection", () => {
  it("redirects unauthenticated users from /timeline to /login with next param", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    mockGetUser.mockResolvedValueOnce({ data: { user: null } });

    const { proxy } = await import("@/proxy");
    const request = new NextRequest("http://localhost:3000/timeline?view=all");
    const response = await proxy(request);

    expect(response.status).toBe(307);
    const location = response.headers.get("location");
    expect(location).toContain("/login");
    expect(location).toContain("next=%2Ftimeline%3Fview%3Dall");
  });

  it("redirects authenticated users from /login to /timeline", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "user-123", email: "user@example.com" } },
    });

    const { proxy } = await import("@/proxy");
    const request = new NextRequest("http://localhost:3000/login");
    const response = await proxy(request);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/timeline",
    );
  });

  it("allows unauthenticated users on public landing page", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    mockGetUser.mockResolvedValueOnce({ data: { user: null } });

    const { proxy } = await import("@/proxy");
    const request = new NextRequest("http://localhost:3000/");
    const response = await proxy(request);

    expect(response.status).toBe(200);
  });
});

describe("admin client guard", () => {
  it("throws a clear error when SUPABASE_SERVICE_ROLE_KEY is missing", async () => {
    const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const originalAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const originalGemini = process.env.GEMINI_API_KEY;
    const originalServiceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;

    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    process.env.GEMINI_API_KEY = "gemini-key";
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    try {
      const { createAdminClient } = await import("@/lib/supabase/server");
      expect(() => createAdminClient()).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
    } finally {
      if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
      if (originalAnon === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = originalAnon;
      if (originalGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = originalGemini;
      if (originalServiceRole === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = originalServiceRole;
    }
  });
});
