import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  GeminiConfigurationError,
  GeminiInvalidOutputError,
  GeminiRateLimitError,
} from "@/lib/ai/gemini";

const MEMORY_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "44444444-4444-4444-8444-444444444444";
const EXTRACTION_ID = "55555555-5555-4555-8555-555555555555";

const {
  mockGetUser,
  mockGetUserMemoryById,
  mockAnalyzeMemoryWithGemini,
  mockGetGeminiServerClient,
  mockFrom,
  mockStorageDownload,
} = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockGetUserMemoryById: vi.fn(),
  mockAnalyzeMemoryWithGemini: vi.fn(),
  mockGetGeminiServerClient: vi.fn(),
  mockFrom: vi.fn(),
  mockStorageDownload: vi.fn(),
}));

vi.mock("@/lib/memories/queries", async () => {
  const actual = await vi.importActual<typeof import("@/lib/memories/queries")>(
    "@/lib/memories/queries",
  );
  return {
    ...actual,
    getUserMemoryById: mockGetUserMemoryById,
  };
});

vi.mock("@/lib/ai/gemini", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ai/gemini")>(
    "@/lib/ai/gemini",
  );
  return {
    ...actual,
    getGeminiServerClient: mockGetGeminiServerClient,
  };
});

vi.mock("@/lib/ai/extract-memory", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ai/extract-memory")>(
    "@/lib/ai/extract-memory",
  );
  return {
    ...actual,
    analyzeMemoryWithGemini: mockAnalyzeMemoryWithGemini,
  };
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: mockGetUser,
    },
    storage: {
      from: vi.fn(() => ({
        download: mockStorageDownload,
      })),
    },
    from: mockFrom,
  })),
}));

const SAMPLE_MEMORY = {
  id: MEMORY_ID,
  user_id: USER_ID,
  title: "Hackathon Day 1",
  summary: "Set up Next.js and Supabase with Ananya in Bengaluru.",
  occurred_start: "2026-12-02T00:00:00.000Z",
  occurred_end: null,
  location: null,
  tags: [],
  confidence_score: null,
  metadata: {},
  created_at: "2026-12-02T10:00:00.000Z",
  updated_at: "2026-12-02T10:00:00.000Z",
};

const SAMPLE_EXTRACTION = {
  summary: "Set up Next.js and Supabase with Ananya in Bengaluru.",
  context: "Project kickoff.",
  people: [
    {
      name: "Ananya",
      role: null,
      kind: "explicit_fact" as const,
      sourceRefs: ["memory.description"],
    },
  ],
  places: [
    {
      name: "Bengaluru",
      placeType: "city",
      kind: "explicit_fact" as const,
      sourceRefs: ["memory.description"],
    },
  ],
  events: [
    {
      title: "Project setup",
      description: "Configured Next.js and Supabase.",
      timeReference: "2026-12-02",
      kind: "explicit_fact" as const,
      sourceRefs: ["memory.description", "memory.date"],
    },
  ],
  dates: [
    {
      rawText: "2026-12-02",
      normalizedDate: "2026-12-02",
      precision: "exact_day" as const,
      kind: "explicit_fact" as const,
      sourceRefs: ["memory.date"],
    },
  ],
  facts: [
    {
      statement: "Next.js and Supabase were configured with Ananya.",
      kind: "explicit_fact" as const,
      confidence: 0.99,
      sourceRefs: ["memory.description"],
    },
  ],
  relationships: [
    {
      subject: "Ananya",
      predicate: "collaborated_in",
      object: "Bengaluru",
      kind: "explicit_fact" as const,
      sourceRefs: ["memory.description"],
    },
  ],
  topics: ["software engineering"],
  tags: ["nextjs", "supabase", "bengaluru"],
};

describe("POST /api/memories/[id]/analyze", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetGeminiServerClient.mockReturnValue({
      ai: {},
      generationModel: "gemini-2.5-flash",
    });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("returns 401 when unauthenticated", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null });

    const { POST } = await import("@/app/api/memories/[id]/analyze/route");
    const response = await POST(
      new NextRequest(`http://localhost:3000/api/memories/${MEMORY_ID}/analyze`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: MEMORY_ID }) },
    );

    expect(response.status).toBe(401);
    expect(mockAnalyzeMemoryWithGemini).not.toHaveBeenCalled();
  });

  it("returns 400 for invalid memory UUID", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });

    const { POST } = await import("@/app/api/memories/[id]/analyze/route");
    const response = await POST(
      new NextRequest("http://localhost:3000/api/memories/bad-id/analyze", {
        method: "POST",
      }),
      { params: Promise.resolve({ id: "bad-id" }) },
    );

    expect(response.status).toBe(400);
    expect(mockAnalyzeMemoryWithGemini).not.toHaveBeenCalled();
  });

  it("returns 404 when memory belongs to another user or does not exist", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValueOnce(null);

    const { POST } = await import("@/app/api/memories/[id]/analyze/route");
    const response = await POST(
      new NextRequest(`http://localhost:3000/api/memories/${MEMORY_ID}/analyze`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: MEMORY_ID }) },
    );

    expect(response.status).toBe(404);
    expect(mockFrom).not.toHaveBeenCalled();
    expect(mockAnalyzeMemoryWithGemini).not.toHaveBeenCalled();
  });

  it("returns 503 when Gemini API key is missing without writing extraction rows", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValueOnce(SAMPLE_MEMORY);
    mockGetGeminiServerClient.mockImplementationOnce(() => {
      throw new GeminiConfigurationError("GEMINI_API_KEY is missing.");
    });

    const { POST } = await import("@/app/api/memories/[id]/analyze/route");
    const response = await POST(
      new NextRequest(`http://localhost:3000/api/memories/${MEMORY_ID}/analyze`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: MEMORY_ID }) },
    );

    expect(response.status).toBe(503);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("persists extraction via upsert(onConflict: memory_id) even when evidence Storage files are unavailable, and supports repeated analysis without duplicates", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValue(SAMPLE_MEMORY);
    mockStorageDownload.mockRejectedValue(new Error("Storage unavailable"));
    mockAnalyzeMemoryWithGemini.mockResolvedValue({
      model: "gemini-2.5-flash",
      extraction: SAMPLE_EXTRACTION,
    });

    const upsertCalls: Array<{
      payload: Record<string, unknown>;
      options: unknown;
    }> = [];

    mockFrom.mockImplementation((table: string) => {
      if (table === "memory_evidence") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                order: vi.fn().mockResolvedValue({
                  data: [
                    {
                      id: "ev-1",
                      capture_id: "cap-1",
                      excerpt: "Day 1 checklist",
                      rationale: null,
                    },
                  ],
                  error: null,
                }),
              }),
            }),
          }),
        };
      }

      if (table === "captures") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              in: vi.fn().mockResolvedValue({
                data: [
                  {
                    id: "cap-1",
                    title: "notes.pdf",
                    mime_type: "application/pdf",
                    file_size_bytes: 512,
                    source_type: "document",
                    storage_path: `${USER_ID}/cap-1/notes.pdf`,
                  },
                ],
                error: null,
              }),
            }),
          }),
        };
      }

      if (table === "memory_extractions") {
        return {
          upsert: vi.fn(
            (payload: Record<string, unknown>, options: unknown) => {
              upsertCalls.push({ payload, options });
              return {
                error: null,
                select: vi.fn().mockReturnValue({
                  single: vi.fn().mockResolvedValue({
                    data: {
                      id: EXTRACTION_ID,
                      user_id: USER_ID,
                      memory_id: MEMORY_ID,
                      status: "completed",
                      review_status: "pending_review",
                      model: "gemini-2.5-flash",
                      extraction: SAMPLE_EXTRACTION,
                      error_message: null,
                      analyzed_at: "2026-12-03T12:00:00.000Z",
                      reviewed_at: null,
                      created_at: "2026-12-03T12:00:00.000Z",
                      updated_at: "2026-12-03T12:00:00.000Z",
                    },
                    error: null,
                  }),
                }),
              };
            },
          ),
        };
      }

      return {};
    });

    const { POST } = await import("@/app/api/memories/[id]/analyze/route");

    const firstRes = await POST(
      new NextRequest(`http://localhost:3000/api/memories/${MEMORY_ID}/analyze`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: MEMORY_ID }) },
    );
    expect(firstRes.status).toBe(200);

    const secondRes = await POST(
      new NextRequest(`http://localhost:3000/api/memories/${MEMORY_ID}/analyze`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: MEMORY_ID }) },
    );
    expect(secondRes.status).toBe(200);

    expect(
      upsertCalls.every(
        (c) =>
          (c.options as { onConflict?: string })?.onConflict === "memory_id" &&
          c.payload.user_id === USER_ID,
      ),
    ).toBe(true);

    const geminiInput = mockAnalyzeMemoryWithGemini.mock.calls[0]?.[0] as {
      evidence: Array<{ fileBinary: unknown }>;
    };
    expect(geminiInput.evidence[0]?.fileBinary).toBeNull();
  });

  it("maps GeminiInvalidOutputError to 502 and GeminiRateLimitError to 429 while recording failed status", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValue(SAMPLE_MEMORY);

    const upsertPayloads: Array<Record<string, unknown>> = [];
    mockFrom.mockImplementation((table: string) => {
      if (table === "memory_evidence") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                order: vi.fn().mockResolvedValue({ data: [], error: null }),
              }),
            }),
          }),
        };
      }
      if (table === "memory_extractions") {
        return {
          upsert: vi.fn((payload: Record<string, unknown>) => {
            upsertPayloads.push(payload);
            return { error: null };
          }),
        };
      }
      return {};
    });

    const { POST } = await import("@/app/api/memories/[id]/analyze/route");

    mockAnalyzeMemoryWithGemini.mockRejectedValueOnce(
      new GeminiInvalidOutputError("Malformed JSON"),
    );
    const badOutputRes = await POST(
      new NextRequest(`http://localhost:3000/api/memories/${MEMORY_ID}/analyze`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: MEMORY_ID }) },
    );
    expect(badOutputRes.status).toBe(502);

    mockAnalyzeMemoryWithGemini.mockRejectedValueOnce(
      new GeminiRateLimitError(),
    );
    const rateLimitRes = await POST(
      new NextRequest(`http://localhost:3000/api/memories/${MEMORY_ID}/analyze`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: MEMORY_ID }) },
    );
    expect(rateLimitRes.status).toBe(429);

    expect(upsertPayloads.some((p) => p.status === "failed")).toBe(true);
  });
});

describe("PATCH /api/memories/[id]/analyze (review & RLS isolation)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks cross-user review updates with 404", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "other-user" } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValueOnce(null);

    const { PATCH } = await import("@/app/api/memories/[id]/analyze/route");
    const response = await PATCH(
      new NextRequest(`http://localhost:3000/api/memories/${MEMORY_ID}/analyze`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          extraction: SAMPLE_EXTRACTION,
          reviewStatus: "accepted",
        }),
      }),
      { params: Promise.resolve({ id: MEMORY_ID }) },
    );

    expect(response.status).toBe(404);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("saves reviewed extraction and applies tags & location scoped to authenticated user", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValueOnce(SAMPLE_MEMORY);

    const extractionEqUser = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        maybeSingle: vi.fn().mockResolvedValue({
          data: {
            id: EXTRACTION_ID,
            user_id: USER_ID,
            memory_id: MEMORY_ID,
            status: "completed",
            review_status: "edited",
            model: "gemini-2.5-flash",
            extraction: SAMPLE_EXTRACTION,
            error_message: null,
            analyzed_at: "2026-12-03T12:00:00.000Z",
            reviewed_at: "2026-12-03T12:05:00.000Z",
            created_at: "2026-12-03T12:00:00.000Z",
            updated_at: "2026-12-03T12:05:00.000Z",
          },
          error: null,
        }),
      }),
    });

    const memoryUpdateEqUser = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        maybeSingle: vi.fn().mockResolvedValue({
          data: {
            ...SAMPLE_MEMORY,
            tags: SAMPLE_EXTRACTION.tags,
            location: "Bengaluru",
          },
          error: null,
        }),
      }),
    });
    const memoryUpdate = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({ eq: memoryUpdateEqUser }),
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "memory_extractions") {
        return {
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({ eq: extractionEqUser }),
          }),
        };
      }
      if (table === "memories") {
        return { update: memoryUpdate };
      }
      return {};
    });

    const { PATCH } = await import("@/app/api/memories/[id]/analyze/route");
    const response = await PATCH(
      new NextRequest(`http://localhost:3000/api/memories/${MEMORY_ID}/analyze`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          extraction: SAMPLE_EXTRACTION,
          reviewStatus: "edited",
          applyToMemory: {
            updateTags: true,
            updateLocation: true,
            updateSummary: false,
          },
        }),
      }),
      { params: Promise.resolve({ id: MEMORY_ID }) },
    );

    expect(response.status).toBe(200);
    expect(extractionEqUser).toHaveBeenCalledWith("user_id", USER_ID);
    expect(memoryUpdate).toHaveBeenCalledWith({
      tags: ["nextjs", "supabase", "bengaluru"],
      location: "Bengaluru",
    });
    expect(memoryUpdateEqUser).toHaveBeenCalledWith("user_id", USER_ID);
  });
});
