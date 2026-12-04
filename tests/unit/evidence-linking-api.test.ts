import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { listMemoryEvidenceWithUrls } from "@/lib/memories/evidence";

const MEMORY_ID = "11111111-1111-4111-8111-111111111111";
const EVIDENCE_ID = "22222222-2222-4222-8222-222222222222";
const CAPTURE_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "44444444-4444-4444-8444-444444444444";

const mockGetUser = vi.fn();
const mockGetUserMemoryById = vi.fn();
const mockStorageRemove = vi.fn();
const mockCreateSignedUrl = vi.fn();
const mockCreateSignedUrls = vi.fn();
const mockFrom = vi.fn();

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
    storage: {
      from: vi.fn(() => ({
        remove: mockStorageRemove,
        createSignedUrl: mockCreateSignedUrl,
        createSignedUrls: mockCreateSignedUrls,
      })),
    },
    from: mockFrom,
  })),
}));

function makeJsonLinkRequest(body: unknown) {
  return new NextRequest(
    `http://localhost:3000/api/memories/${MEMORY_ID}/evidence`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}

describe("Feature 6: Evidence linking via POST /api/memories/[id]/evidence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStorageRemove.mockResolvedValue({ data: [], error: null });
    mockCreateSignedUrl.mockResolvedValue({
      data: { signedUrl: "https://storage.example.com/signed-link" },
      error: null,
    });
  });

  it("links an existing owned capture to a memory without exposing storage_path", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValueOnce({
      id: MEMORY_ID,
      user_id: USER_ID,
      occurred_start: "2026-10-14T00:00:00.000Z",
    });

    const storagePath = `${USER_ID}/${CAPTURE_ID}/boarding-pass.pdf`;

    mockFrom.mockImplementation((table: string) => {
      if (table === "captures") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: CAPTURE_ID,
                    user_id: USER_ID,
                    title: "boarding-pass.pdf",
                    mime_type: "application/pdf",
                    file_size_bytes: 2048,
                    source_type: "document",
                    storage_path: storagePath,
                    created_at: "2026-12-03T00:00:00.000Z",
                  },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }

      if (table === "memory_evidence") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  maybeSingle: vi
                    .fn()
                    .mockResolvedValue({ data: null, error: null }),
                }),
              }),
            }),
          }),
          insert: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data: {
                  id: EVIDENCE_ID,
                  memory_id: MEMORY_ID,
                  capture_id: CAPTURE_ID,
                  excerpt: "Seat 14A",
                  rationale: "Flight ticket",
                  created_at: "2026-12-03T01:00:00.000Z",
                },
                error: null,
              }),
            }),
          }),
        };
      }

      return {};
    });

    const { POST } = await import("@/app/api/memories/[id]/evidence/route");
    const response = await POST(
      makeJsonLinkRequest({
        captureId: CAPTURE_ID,
        excerpt: "Seat 14A",
        rationale: "Flight ticket",
      }),
      { params: Promise.resolve({ id: MEMORY_ID }) },
    );

    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      evidence: Record<string, unknown>;
    };
    expect(body.evidence.evidenceId).toBe(EVIDENCE_ID);
    expect(body.evidence.captureId).toBe(CAPTURE_ID);
    expect(body.evidence.fileAvailable).toBe(true);
    expect(body.evidence.signedUrl).toBe(
      "https://storage.example.com/signed-link",
    );
    expect(body.evidence.storagePath).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain(storagePath);
  });

  it("prevents linking another user's capture (404)", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValueOnce({
      id: MEMORY_ID,
      user_id: USER_ID,
      occurred_start: null,
    });

    const memoryEvidenceInsert = vi.fn();
    mockFrom.mockImplementation((table: string) => {
      if (table === "captures") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi
                  .fn()
                  .mockResolvedValue({ data: null, error: null }),
              }),
            }),
          }),
        };
      }
      if (table === "memory_evidence") {
        return { insert: memoryEvidenceInsert };
      }
      return {};
    });

    const { POST } = await import("@/app/api/memories/[id]/evidence/route");
    const response = await POST(
      makeJsonLinkRequest({ captureId: CAPTURE_ID }),
      { params: Promise.resolve({ id: MEMORY_ID }) },
    );

    expect(response.status).toBe(404);
    expect(memoryEvidenceInsert).not.toHaveBeenCalled();
  });

  it("prevents duplicate evidence relationships with 409", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValueOnce({
      id: MEMORY_ID,
      user_id: USER_ID,
      occurred_start: null,
    });

    const memoryEvidenceInsert = vi.fn();
    mockFrom.mockImplementation((table: string) => {
      if (table === "captures") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: CAPTURE_ID,
                    user_id: USER_ID,
                    title: "receipt.pdf",
                    mime_type: "application/pdf",
                    file_size_bytes: 100,
                    source_type: "document",
                    storage_path: `${USER_ID}/${CAPTURE_ID}/receipt.pdf`,
                    created_at: "2026-12-03T00:00:00.000Z",
                  },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === "memory_evidence") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: { id: EVIDENCE_ID },
                    error: null,
                  }),
                }),
              }),
            }),
          }),
          insert: memoryEvidenceInsert,
        };
      }
      return {};
    });

    const { POST } = await import("@/app/api/memories/[id]/evidence/route");
    const response = await POST(
      makeJsonLinkRequest({ captureId: CAPTURE_ID }),
      { params: Promise.resolve({ id: MEMORY_ID }) },
    );

    expect(response.status).toBe(409);
    expect(memoryEvidenceInsert).not.toHaveBeenCalled();
  });

  it("maps database unique-constraint race conditions (23505) to 409", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValueOnce({
      id: MEMORY_ID,
      user_id: USER_ID,
      occurred_start: null,
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "captures") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: CAPTURE_ID,
                    user_id: USER_ID,
                    title: "receipt.pdf",
                    mime_type: "application/pdf",
                    file_size_bytes: 100,
                    source_type: "document",
                    storage_path: `${USER_ID}/${CAPTURE_ID}/receipt.pdf`,
                    created_at: "2026-12-03T00:00:00.000Z",
                  },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === "memory_evidence") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  maybeSingle: vi
                    .fn()
                    .mockResolvedValue({ data: null, error: null }),
                }),
              }),
            }),
          }),
          insert: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data: null,
                error: { code: "23505", message: "duplicate key value" },
              }),
            }),
          }),
        };
      }
      return {};
    });

    const { POST } = await import("@/app/api/memories/[id]/evidence/route");
    const response = await POST(
      makeJsonLinkRequest({ captureId: CAPTURE_ID }),
      { params: Promise.resolve({ id: MEMORY_ID }) },
    );

    expect(response.status).toBe(409);
  });
});

describe("Feature 6: Shared capture preservation, signed URLs, and missing files", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStorageRemove.mockResolvedValue({ data: [], error: null });
  });

  it("keeps capture and Storage file intact when removing a link still referenced by another memory", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });

    const capturesDelete = vi.fn();
    let evidenceSelectCall = 0;

    mockFrom.mockImplementation((table: string) => {
      if (table === "memory_evidence") {
        return {
          select: vi.fn().mockImplementation(() => {
            evidenceSelectCall += 1;
            if (evidenceSelectCall === 1) {
              return {
                eq: vi.fn().mockReturnValue({
                  eq: vi.fn().mockReturnValue({
                    eq: vi.fn().mockReturnValue({
                      maybeSingle: vi.fn().mockResolvedValue({
                        data: { id: EVIDENCE_ID, capture_id: CAPTURE_ID },
                        error: null,
                      }),
                    }),
                  }),
                }),
              };
            }
            return {
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockResolvedValue({ count: 1, error: null }),
              }),
            };
          }),
          delete: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  select: vi.fn().mockReturnValue({
                    maybeSingle: vi.fn().mockResolvedValue({
                      data: { id: EVIDENCE_ID },
                      error: null,
                    }),
                  }),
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
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: CAPTURE_ID,
                    storage_path: `${USER_ID}/${CAPTURE_ID}/shared.png`,
                  },
                  error: null,
                }),
              }),
            }),
          }),
          delete: capturesDelete,
        };
      }

      return {};
    });

    const { DELETE } = await import(
      "@/app/api/memories/[id]/evidence/[evidenceId]/route"
    );
    const response = await DELETE(
      new NextRequest(
        `http://localhost:3000/api/memories/${MEMORY_ID}/evidence/${EVIDENCE_ID}`,
        { method: "DELETE" },
      ),
      { params: Promise.resolve({ id: MEMORY_ID, evidenceId: EVIDENCE_ID }) },
    );

    expect(response.status).toBe(200);
    expect(capturesDelete).not.toHaveBeenCalled();
    expect(mockStorageRemove).not.toHaveBeenCalled();
  });

  it("generates download signed URL for owned capture and returns 404 when file is missing in Storage", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: USER_ID } },
      error: null,
    });

    const storagePath = `${USER_ID}/${CAPTURE_ID}/invoice.pdf`;
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                id: CAPTURE_ID,
                user_id: USER_ID,
                title: "invoice.pdf",
                storage_path: storagePath,
              },
              error: null,
            }),
          }),
        }),
      }),
    });

    mockCreateSignedUrl.mockResolvedValueOnce({
      data: { signedUrl: "https://storage.example.com/download-url" },
      error: null,
    });

    const { GET } = await import("@/app/api/captures/[captureId]/url/route");
    const okRes = await GET(
      new NextRequest(
        `http://localhost:3000/api/captures/${CAPTURE_ID}/url?download=1`,
      ),
      { params: Promise.resolve({ captureId: CAPTURE_ID }) },
    );

    expect(okRes.status).toBe(200);
    expect(mockCreateSignedUrl).toHaveBeenCalledWith(storagePath, 3600, {
      download: "invoice.pdf",
    });

    mockCreateSignedUrl.mockResolvedValueOnce({
      data: null,
      error: { message: "Object not found" },
    });

    const missingRes = await GET(
      new NextRequest(`http://localhost:3000/api/captures/${CAPTURE_ID}/url`),
      { params: Promise.resolve({ captureId: CAPTURE_ID }) },
    );
    expect(missingRes.status).toBe(404);
  });

  it("marks unavailable files gracefully in listMemoryEvidenceWithUrls", async () => {
    const missingPath = `${USER_ID}/${CAPTURE_ID}/missing.png`;

    const fakeSupabase = {
      from: vi.fn((table: string) => {
        if (table === "memory_evidence") {
          return {
            select: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                in: vi.fn().mockReturnValue({
                  order: vi.fn().mockResolvedValue({
                    data: [
                      {
                        id: EVIDENCE_ID,
                        memory_id: MEMORY_ID,
                        capture_id: CAPTURE_ID,
                        excerpt: null,
                        rationale: null,
                        created_at: "2026-12-03T00:00:00.000Z",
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
                      id: CAPTURE_ID,
                      title: "missing.png",
                      mime_type: "image/png",
                      file_size_bytes: 512,
                      source_type: "image",
                      storage_path: missingPath,
                      created_at: "2026-12-03T00:00:00.000Z",
                    },
                  ],
                  error: null,
                }),
              }),
            }),
          };
        }
        return {};
      }),
      storage: {
        from: vi.fn(() => ({
          createSignedUrls: vi.fn().mockResolvedValue({
            data: [{ path: missingPath, signedUrl: null, error: "not found" }],
            error: null,
          }),
        })),
      },
    } as unknown as Parameters<typeof listMemoryEvidenceWithUrls>[0];

    const items = await listMemoryEvidenceWithUrls(
      fakeSupabase,
      USER_ID,
      MEMORY_ID,
    );

    expect(items).toHaveLength(1);
    expect(items[0]?.fileAvailable).toBe(false);
    expect(items[0]?.signedUrl).toBeNull();
    expect("storagePath" in (items[0] ?? {})).toBe(false);
  });

  it("lists user captures via GET /api/captures without exposing storage_path", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });

    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            order: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue({
                data: [
                  {
                    id: CAPTURE_ID,
                    title: "ticket.pdf",
                    mime_type: "application/pdf",
                    file_size_bytes: 1024,
                    source_type: "document",
                    created_at: "2026-12-03T00:00:00.000Z",
                  },
                ],
                error: null,
              }),
            }),
          }),
        }),
      }),
    });

    const { GET } = await import("@/app/api/captures/route");
    const response = await GET();

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      captures: Record<string, unknown>[];
    };
    expect(body.captures).toHaveLength(1);
    expect(body.captures[0]?.captureId).toBe(CAPTURE_ID);
    expect(body.captures[0]?.storagePath).toBeUndefined();
  });
});
