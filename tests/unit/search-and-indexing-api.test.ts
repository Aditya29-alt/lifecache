import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  GeminiConfigurationError,
  GeminiRateLimitError,
} from "@/lib/ai/gemini";
import { indexMemoryForSearch } from "@/lib/memories/indexing";

const USER_ID = "44444444-4444-4444-8444-444444444444";
const MEMORY_ID = "11111111-1111-4111-8111-111111111111";
const INDEX_CAPTURE_ID = "22222222-2222-4222-8222-222222222222";
const EVIDENCE_ID = "33333333-3333-4333-8333-333333333333";

const VECTOR_768 = Array.from({ length: 768 }, () => 0.05);

const {
  mockGetUser,
  mockFrom,
  mockRpc,
  mockGenerateTextEmbedding,
  mockGenerateBatchEmbeddings,
  mockGetUserMemoryById,
} = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockGenerateTextEmbedding: vi.fn(),
  mockGenerateBatchEmbeddings: vi.fn(),
  mockGetUserMemoryById: vi.fn(),
}));

vi.mock("@/lib/ai/embeddings", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ai/embeddings")>(
    "@/lib/ai/embeddings",
  );
  return {
    ...actual,
    generateTextEmbedding: mockGenerateTextEmbedding,
    generateBatchEmbeddings: mockGenerateBatchEmbeddings,
  };
});

vi.mock("@/lib/memories/queries", async () => {
  const actual = await vi.importActual<typeof import("@/lib/memories/queries")>(
    "@/lib/memories/queries",
  );
  return {
    ...actual,
    getUserMemoryById: mockGetUserMemoryById,
  };
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: mockGetUser,
    },
    from: mockFrom,
    rpc: mockRpc,
  })),
}));

import { GET as searchGet } from "@/app/api/search/route";
import { POST as embedRetryPost } from "@/app/api/memories/[id]/embed/route";

describe("GET /api/search semantic hybrid search", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGenerateTextEmbedding.mockResolvedValue(VECTOR_768);
  });

  it("returns 401 when caller is unauthenticated", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: null },
      error: null,
    });

    const request = new NextRequest(
      "http://localhost:3000/api/search?q=Pune%20visit",
    );
    const response = await searchGet(request);
    expect(response.status).toBe(401);
  });

  it("returns 400 on empty query, overlong query, or invalid date range", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: USER_ID } },
      error: null,
    });

    const emptyReq = new NextRequest("http://localhost:3000/api/search?q=%20%20");
    expect((await searchGet(emptyReq)).status).toBe(400);

    const longQuery = "a".repeat(501);
    const longReq = new NextRequest(
      `http://localhost:3000/api/search?q=${longQuery}`,
    );
    expect((await searchGet(longReq)).status).toBe(400);

    const badDatesReq = new NextRequest(
      "http://localhost:3000/api/search?q=pune&startDate=2026-10-01&endDate=2026-01-01",
    );
    expect((await searchGet(badDatesReq)).status).toBe(400);
  });

  it("executes pgvector + FTS RPC search, hydrates owned memories, and never exposes storage paths", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });

    mockRpc.mockResolvedValueOnce({
      data: [
        {
          chunk_id: "chunk-1",
          capture_id: INDEX_CAPTURE_ID,
          chunk_index: 0,
          content: "Pune trip near FC Road with Rohan during final year.",
          occurred_at: "2024-02-15T00:00:00.000Z",
          capture_title: "Pune Weekend",
          source_type: "note",
          storage_path: null,
          semantic_score: 0.84,
          lexical_score: 0.45,
          combined_score: 0.72,
        },
        {
          chunk_id: "chunk-2",
          capture_id: EVIDENCE_ID,
          chunk_index: 0,
          content: "Train ticket Pune Junction PDF evidence",
          occurred_at: "2024-02-15T00:00:00.000Z",
          capture_title: "train-ticket.pdf",
          source_type: "document",
          storage_path: `${USER_ID}/${EVIDENCE_ID}/secret-path.pdf`,
          semantic_score: 0.65,
          lexical_score: 0.3,
          combined_score: 0.54,
        },
      ],
      error: null,
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "memory_evidence") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              in: vi.fn().mockResolvedValue({
                data: [
                  {
                    id: "link-1",
                    memory_id: MEMORY_ID,
                    capture_id: INDEX_CAPTURE_ID,
                    excerpt: null,
                    rationale: "memory_semantic_index",
                  },
                  {
                    id: "link-2",
                    memory_id: MEMORY_ID,
                    capture_id: EVIDENCE_ID,
                    excerpt: "Pune ticket",
                    rationale: "Travel receipt",
                  },
                ],
                error: null,
              }),
            })),
          })),
        };
      }

      if (table === "memories") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              in: vi.fn().mockResolvedValue({
                data: [
                  {
                    id: MEMORY_ID,
                    title: "Pune Weekend",
                    summary: "Visited friends near FC Road.",
                    occurred_start: "2024-02-15T00:00:00.000Z",
                    location: "Pune",
                    tags: ["travel", "friends"],
                  },
                ],
                error: null,
              }),
            })),
          })),
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    });

    const request = new NextRequest(
      "http://localhost:3000/api/search?q=Pune%20with%20friends",
    );
    const response = await searchGet(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mockGenerateTextEmbedding).toHaveBeenCalledWith(
      "Pune with friends",
      { taskType: "RETRIEVAL_QUERY" },
    );
    expect(mockRpc).toHaveBeenCalledWith(
      "search_evidence_chunks",
      expect.objectContaining({
        query_text: "Pune with friends",
        match_count: 24,
      }),
    );

    expect(body.total).toBe(1);
    expect(body.results[0]).toMatchObject({
      memoryId: MEMORY_ID,
      title: "Pune Weekend",
      matchingChunkCount: 2,
    });
    expect(body.results[0].matchedEvidence).toHaveLength(1);
    expect(body.results[0].matchedEvidence[0].title).toBe("train-ticket.pdf");
    expect(JSON.stringify(body)).not.toContain("secret-path.pdf");
  });

  it("isolates cross-user results when memory_evidence returns no owned links", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });

    mockRpc.mockResolvedValueOnce({
      data: [
        {
          chunk_id: "foreign-chunk",
          capture_id: "99999999-9999-4999-8999-999999999999",
          chunk_index: 0,
          content: "Someone else's secret note",
          occurred_at: null,
          capture_title: "Private",
          source_type: "note",
          storage_path: null,
          semantic_score: 0.9,
          lexical_score: 0.5,
          combined_score: 0.8,
        },
      ],
      error: null,
    });

    mockFrom.mockImplementationOnce(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          in: vi.fn().mockResolvedValue({ data: [], error: null }),
        })),
      })),
    }));

    const request = new NextRequest("http://localhost:3000/api/search?q=secret");
    const response = await searchGet(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.results).toEqual([]);
  });

  it("maps Gemini failures safely to 429 and 503", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: USER_ID } },
      error: null,
    });

    mockGenerateTextEmbedding.mockRejectedValueOnce(
      new GeminiRateLimitError("Rate limited"),
    );
    const rateLimited = await searchGet(
      new NextRequest("http://localhost:3000/api/search?q=pune"),
    );
    expect(rateLimited.status).toBe(429);

    mockGenerateTextEmbedding.mockRejectedValueOnce(
      new GeminiConfigurationError("Missing GEMINI_API_KEY"),
    );
    const misconfigured = await searchGet(
      new NextRequest("http://localhost:3000/api/search?q=pune"),
    );
    expect(misconfigured.status).toBe(503);
  });
});

describe("Memory embedding indexing, duplicate prevention & retry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reuses existing index capture, avoids duplicate chunks, and persists failed status safely on Gemini outage", async () => {
    const captureUpdates: Array<Record<string, unknown>> = [];
    const chunkUpserts: Array<unknown> = [];
    const prunedEqCalls: number[] = [];

    const mockSupabase = {
      from: vi.fn((table: string) => {
        if (table === "memories") {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn(() => ({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: {
                      id: MEMORY_ID,
                      user_id: USER_ID,
                      title: "Final Year Project",
                      summary: "Built distributed KV store in Go.",
                      occurred_start: null,
                      location: "Campus Lab",
                      tags: ["systems"],
                    },
                    error: null,
                  }),
                })),
              })),
            })),
          };
        }

        if (table === "memory_extractions") {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn(() => ({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: {
                      status: "completed",
                      review_status: "accepted",
                      extraction: {
                        summary: "Capstone systems engineering project.",
                        facts: [{ statement: "Implemented Raft consensus." }],
                      },
                    },
                    error: null,
                  }),
                })),
              })),
            })),
          };
        }

        if (table === "memory_evidence") {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn((_col: string, val: string) => {
                  if (val === MEMORY_ID) {
                    return {
                      eq: vi.fn(() => ({
                        maybeSingle: vi.fn().mockResolvedValue({
                          data: { capture_id: INDEX_CAPTURE_ID },
                          error: null,
                        }),
                      })),
                      then: (resolve: (v: unknown) => void) =>
                        resolve({ data: [], error: null }),
                    };
                  }
                  return Promise.resolve({ data: [], error: null });
                }),
              })),
            })),
          };
        }

        if (table === "captures") {
          return {
            update: vi.fn((payload: Record<string, unknown>) => {
              captureUpdates.push(payload);
              return {
                eq: vi.fn(() => ({
                  eq: vi.fn().mockResolvedValue({ error: null }),
                })),
              };
            }),
          };
        }

        if (table === "evidence_chunks") {
          return {
            upsert: vi.fn((rows: unknown) => {
              chunkUpserts.push(rows);
              return Promise.resolve({ error: null });
            }),
            delete: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn(() => ({
                  gte: vi.fn((_col: string, idx: number) => {
                    prunedEqCalls.push(idx);
                    return Promise.resolve({ error: null });
                  }),
                })),
              })),
            })),
          };
        }

        throw new Error(`Unexpected table ${table}`);
      }),
    };

    mockGenerateBatchEmbeddings.mockResolvedValueOnce([VECTOR_768]);

    const okResult = await indexMemoryForSearch(
      mockSupabase as never,
      USER_ID,
      MEMORY_ID,
    );

    expect(okResult.status).toBe("ready");
    expect(okResult.captureId).toBe(INDEX_CAPTURE_ID);
    expect(okResult.indexedChunks).toBe(1);
    expect(chunkUpserts).toHaveLength(1);
    expect(prunedEqCalls).toEqual([1]);
    expect(
      captureUpdates.some((u) => u.processing_status === "ready"),
    ).toBe(true);

    // Now simulate Gemini failure: indexing records failed status cleanly without throwing.
    mockGenerateBatchEmbeddings.mockRejectedValueOnce(
      new GeminiRateLimitError("Too many requests"),
    );

    const failResult = await indexMemoryForSearch(
      mockSupabase as never,
      USER_ID,
      MEMORY_ID,
    );

    expect(failResult.status).toBe("failed");
    expect(failResult.error).toContain("rate-limited");
    expect(
      captureUpdates.some((u) => u.processing_status === "failed"),
    ).toBe(true);
  });

  it("POST /api/memories/[id]/embed rejects unauthorized and cross-user requests cleanly", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    const unauthRes = await embedRetryPost(
      new NextRequest(`http://localhost:3000/api/memories/${MEMORY_ID}/embed`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: MEMORY_ID }) },
    );
    expect(unauthRes.status).toBe(401);

    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValueOnce(null);
    const missingRes = await embedRetryPost(
      new NextRequest(`http://localhost:3000/api/memories/${MEMORY_ID}/embed`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: MEMORY_ID }) },
    );
    expect(missingRes.status).toBe(404);
  });
});
