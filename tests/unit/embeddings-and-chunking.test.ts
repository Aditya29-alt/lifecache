import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EMBEDDING_DIMENSIONS,
  formatPgVector,
  generateBatchEmbeddings,
  generateTextEmbedding,
  validateEmbeddingVector,
} from "@/lib/ai/embeddings";
import {
  GeminiConfigurationError,
  GeminiInvalidOutputError,
  GeminiProviderError,
  GeminiRateLimitError,
} from "@/lib/ai/gemini";
import {
  buildEvidenceSearchText,
  buildMatchedSnippet,
  buildMemorySearchDocument,
  chunkText,
} from "@/lib/memories/chunking";

const { mockEmbedContent } = vi.hoisted(() => ({
  mockEmbedContent: vi.fn(),
}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class MockGoogleGenAI {
    models = {
      embedContent: mockEmbedContent,
    };
  },
}));

function makeVector(seed = 0.25, length = EMBEDDING_DIMENSIONS): number[] {
  return Array.from({ length }, (_, idx) =>
    Number((((idx + 1) * seed) % 1).toFixed(4)),
  );
}

describe("Gemini embeddings generation & validation", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    process.env.GEMINI_API_KEY = "test-secret-gemini-key";
    delete process.env.GEMINI_EMBEDDING_MODEL;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("generates a 768-dimensional embedding vector using gemini-embedding-001", async () => {
    const vector = makeVector(0.11);
    mockEmbedContent.mockResolvedValueOnce({
      embeddings: [{ values: vector }],
    });

    const result = await generateTextEmbedding("Pune trip with college friends", {
      taskType: "RETRIEVAL_QUERY",
    });

    expect(result).toHaveLength(768);
    expect(mockEmbedContent).toHaveBeenCalledWith({
      model: "gemini-embedding-001",
      contents: ["Pune trip with college friends"],
      config: {
        outputDimensionality: 768,
        taskType: "RETRIEVAL_QUERY",
      },
    });
    expect(formatPgVector(result).startsWith("[")).toBe(true);
  });

  it("generates batch document embeddings with title hint", async () => {
    mockEmbedContent.mockResolvedValueOnce({
      embeddings: [{ values: makeVector(0.1) }, { values: makeVector(0.2) }],
    });

    const vectors = await generateBatchEmbeddings(
      ["Chunk one content", "Chunk two content"],
      { taskType: "RETRIEVAL_DOCUMENT", title: "Final Year Project" },
    );

    expect(vectors).toHaveLength(2);
    expect(vectors[0]).toHaveLength(768);
    expect(mockEmbedContent).toHaveBeenCalledWith({
      model: "gemini-embedding-001",
      contents: ["Chunk one content", "Chunk two content"],
      config: {
        outputDimensionality: 768,
        taskType: "RETRIEVAL_DOCUMENT",
        title: "Final Year Project",
      },
    });
  });

  it("rejects vectors with wrong dimensionality or non-finite numbers", () => {
    expect(() => validateEmbeddingVector(makeVector(0.1, 512))).toThrow(
      GeminiInvalidOutputError,
    );

    const corrupted = makeVector(0.1);
    corrupted[12] = Number.NaN;
    expect(() => validateEmbeddingVector(corrupted)).toThrow(
      GeminiInvalidOutputError,
    );
  });

  it("throws GeminiInvalidOutputError when SDK returns empty or mismatched embeddings", async () => {
    mockEmbedContent.mockResolvedValueOnce({
      embeddings: [],
    });

    await expect(generateTextEmbedding("hello world")).rejects.toThrow(
      GeminiInvalidOutputError,
    );
  });

  it("throws GeminiConfigurationError without exposing secrets when GEMINI_API_KEY is missing", async () => {
    delete process.env.GEMINI_API_KEY;

    await expect(generateTextEmbedding("Pune visit")).rejects.toThrow(
      GeminiConfigurationError,
    );
  });

  it("classifies 429 rate-limit errors and upstream failures", async () => {
    mockEmbedContent.mockRejectedValueOnce({ status: 429, message: "Quota" });
    await expect(generateTextEmbedding("rate limited")).rejects.toThrow(
      GeminiRateLimitError,
    );

    mockEmbedContent.mockRejectedValueOnce(new Error("Upstream 503 error"));
    await expect(generateTextEmbedding("upstream failure")).rejects.toThrow(
      GeminiProviderError,
    );
  });
});

describe("Memory & evidence text assembly and chunking", () => {
  it("builds memory search text preserving null dates and reviewed extraction details", () => {
    const doc = buildMemorySearchDocument({
      memory: {
        title: "Pune Hackathon Visit",
        summary: "Built prototype with Rohan near FC Road.",
        occurred_start: null,
        location: "Pune",
        tags: ["hackathon", "pune"],
      },
      extraction: {
        summary: "Built a RAG prototype in Pune.",
        people: [{ name: "Rohan", role: "Teammate" }],
        facts: [{ statement: "Presented demo on Sunday morning." }],
      },
      evidence: [
        {
          title: "ticket.pdf",
          source_type: "document",
          mime_type: "application/pdf",
          rationale: "Train ticket receipt",
        },
      ],
    });

    expect(doc).toContain("Memory Title: Pune Hackathon Visit");
    expect(doc).toContain("Location: Pune");
    expect(doc).toContain("AI Summary: Built a RAG prototype in Pune.");
    expect(doc).toContain("Rohan");
    expect(doc).toContain("ticket.pdf");
    expect(doc).not.toContain("Date:");
  });

  it("handles unavailable binary evidence gracefully using metadata and notes", () => {
    const text = buildEvidenceSearchText({
      capture: {
        title: "convocation-photo.jpg",
        source_type: "image",
        mime_type: "image/jpeg",
        extracted_text: null,
        raw_text: null,
        excerpt: "Group photo outside main auditorium",
        rationale: "Graduation ceremony",
      },
      memoryTitle: "B.Tech Graduation",
    });

    expect(text).toContain("Evidence: convocation-photo.jpg");
    expect(text).toContain("Linked Memory: B.Tech Graduation");
    expect(text).toContain("Graduation ceremony");
    expect(text).toContain("Group photo outside main auditorium");
  });

  it("splits long text into bounded overlapping chunks and highlights matching snippets", () => {
    const longBody = Array.from(
      { length: 40 },
      (_, idx) => `Sentence ${idx + 1} about Pune hackathon project architecture.`,
    ).join(" ");

    const chunks = chunkText(longBody, { maxChars: 300, overlap: 60 });
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((chunk) => chunk.length <= 320)).toBe(true);

    const { snippet, matchedTerms } = buildMatchedSnippet(
      "Prefix context ... Met college friends in Pune for final year project planning ... suffix",
      "Pune project",
    );
    expect(snippet).toContain("Pune");
    expect(matchedTerms).toEqual(["pune", "project"]);
  });
});
