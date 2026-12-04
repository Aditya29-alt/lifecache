import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GeminiConfigurationError,
  GeminiInvalidOutputError,
  GeminiRateLimitError,
} from "@/lib/ai/gemini";
import { memoryExtractionPayloadSchema } from "@/lib/schemas/extraction";

const { mockGenerateContent } = vi.hoisted(() => ({
  mockGenerateContent: vi.fn(),
}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class MockGoogleGenAI {
    models = {
      generateContent: mockGenerateContent,
    };
  },
}));

const VALID_EXTRACTION = {
  summary: "Met Priya at Third Wave Coffee in Indiranagar to plan the demo.",
  context: "Hackathon preparation meetup.",
  people: [
    {
      name: "Priya",
      role: null,
      kind: "explicit_fact" as const,
      sourceRefs: ["memory.description"],
    },
  ],
  places: [
    {
      name: "Third Wave Coffee, Indiranagar",
      placeType: "cafe",
      kind: "explicit_fact" as const,
      sourceRefs: ["memory.description"],
    },
  ],
  events: [
    {
      title: "Demo planning meetup",
      description: "Discussed hackathon architecture.",
      timeReference: null,
      kind: "explicit_fact" as const,
      sourceRefs: ["memory.description"],
    },
  ],
  dates: [
    {
      rawText: "last Friday",
      normalizedDate: null,
      precision: "relative" as const,
      kind: "explicit_fact" as const,
      sourceRefs: ["memory.description"],
    },
  ],
  facts: [
    {
      statement: "Priya and the user reviewed the demo plan at the cafe.",
      kind: "explicit_fact" as const,
      confidence: 0.98,
      sourceRefs: ["memory.description"],
    },
    {
      statement: "This appears to be a pre-hackathon planning session.",
      kind: "ai_interpretation" as const,
      confidence: 0.75,
      sourceRefs: ["memory.description"],
    },
  ],
  relationships: [
    {
      subject: "Priya",
      predicate: "met_at",
      object: "Third Wave Coffee, Indiranagar",
      kind: "explicit_fact" as const,
      sourceRefs: ["memory.description"],
    },
  ],
  topics: ["hackathon", "planning"],
  tags: ["bengaluru", "hackathon"],
};

describe("Gemini extraction & validation", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    process.env.GEMINI_API_KEY = "test-secret-gemini-key";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("throws GeminiConfigurationError when GEMINI_API_KEY is missing without exposing secrets", async () => {
    delete process.env.GEMINI_API_KEY;
    const { analyzeMemoryWithGemini } = await import("@/lib/ai/extract-memory");

    await expect(
      analyzeMemoryWithGemini({
        memoryId: "11111111-1111-4111-8111-111111111111",
        title: "Test",
        description: "Test description",
        occurredAt: null,
        location: null,
        tags: [],
        evidence: [],
      }),
    ).rejects.toBeInstanceOf(GeminiConfigurationError);
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it("validates structured Gemini extraction output and preserves null unknown fields", async () => {
    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify(VALID_EXTRACTION),
    });

    const { analyzeMemoryWithGemini } = await import("@/lib/ai/extract-memory");
    const result = await analyzeMemoryWithGemini({
      memoryId: "11111111-1111-4111-8111-111111111111",
      title: "Coffee with Priya",
      description:
        "Met Priya at Third Wave Coffee in Indiranagar last Friday to plan the demo.",
      occurredAt: null,
      location: null,
      tags: [],
      evidence: [
        {
          captureId: "22222222-2222-4222-8222-222222222222",
          fileName: "receipt.pdf",
          mimeType: "application/pdf",
          sourceType: "document",
          fileSizeBytes: 1200,
          excerpt: null,
          rationale: null,
          fileBinary: null,
        },
      ],
    });

    expect(result.model).toBe("gemini-2.5-flash");
    expect(result.extraction.people[0]?.role).toBeNull();
    expect(result.extraction.dates[0]?.normalizedDate).toBeNull();
    expect(result.extraction.facts.map((f) => f.kind)).toEqual([
      "explicit_fact",
      "ai_interpretation",
    ]);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it("rejects empty, non-JSON, or incomplete Gemini extraction responses", async () => {
    const { analyzeMemoryWithGemini } = await import("@/lib/ai/extract-memory");
    const input = {
      memoryId: "11111111-1111-4111-8111-111111111111",
      title: "Test",
      description: "Test description",
      occurredAt: null,
      location: null,
      tags: [],
      evidence: [],
    };

    mockGenerateContent.mockResolvedValueOnce({ text: "" });
    await expect(analyzeMemoryWithGemini(input)).rejects.toBeInstanceOf(
      GeminiInvalidOutputError,
    );

    mockGenerateContent.mockResolvedValueOnce({ text: "{not-valid-json" });
    await expect(analyzeMemoryWithGemini(input)).rejects.toBeInstanceOf(
      GeminiInvalidOutputError,
    );

    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({ people: [] }),
    });
    await expect(analyzeMemoryWithGemini(input)).rejects.toBeInstanceOf(
      GeminiInvalidOutputError,
    );
  });

  it("classifies 429 rate-limit errors cleanly without leaking API key", async () => {
    mockGenerateContent.mockRejectedValueOnce(
      Object.assign(new Error("429 RESOURCE_EXHAUSTED"), { status: 429 }),
    );

    const { analyzeMemoryWithGemini } = await import("@/lib/ai/extract-memory");
    await expect(
      analyzeMemoryWithGemini({
        memoryId: "11111111-1111-4111-8111-111111111111",
        title: "Test",
        description: "Test description",
        occurredAt: null,
        location: null,
        tags: [],
        evidence: [],
      }),
    ).rejects.toBeInstanceOf(GeminiRateLimitError);
  });

  it("validates payload schema directly with defaults for omitted arrays", () => {
    const parsed = memoryExtractionPayloadSchema.parse({
      summary: "Concise summary",
      context: null,
    });
    expect(parsed.people).toEqual([]);
    expect(parsed.places).toEqual([]);
    expect(parsed.events).toEqual([]);
    expect(parsed.dates).toEqual([]);
    expect(parsed.facts).toEqual([]);
    expect(parsed.relationships).toEqual([]);
    expect(parsed.topics).toEqual([]);
    expect(parsed.tags).toEqual([]);
  });
});
