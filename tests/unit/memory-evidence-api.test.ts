import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  buildCaptureStoragePath,
  MAX_EVIDENCE_FILE_SIZE_BYTES,
  sanitizeStorageFilename,
} from "@/lib/schemas/evidence";

const MEMORY_ID = "11111111-1111-4111-8111-111111111111";
const EVIDENCE_ID = "22222222-2222-4222-8222-222222222222";
const CAPTURE_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "44444444-4444-4444-8444-444444444444";

const mockGetUser = vi.fn();
const mockGetUserMemoryById = vi.fn();
const mockStorageUpload = vi.fn();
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
        upload: mockStorageUpload,
        remove: mockStorageRemove,
        createSignedUrl: mockCreateSignedUrl,
        createSignedUrls: mockCreateSignedUrls,
      })),
    },
    from: mockFrom,
  })),
}));

function makePngFile(name = "photo.png") {
  const pngHeader = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
  ]);
  return new File([pngHeader], name, { type: "image/png" });
}

function makePdfFile(name = "receipt.pdf") {
  const pdfBytes = new TextEncoder().encode("%PDF-1.4\n%test\n");
  return new File([pdfBytes], name, { type: "application/pdf" });
}

function makeFormDataRequest(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  return new NextRequest(
    `http://localhost:3000/api/memories/${MEMORY_ID}/evidence`,
    {
      method: "POST",
      body: formData,
    },
  );
}

describe("evidence path sanitization & validation helpers", () => {
  it("strips path traversal sequences and builds strict user-scoped storage keys", () => {
    const safe = sanitizeStorageFilename(
      "../../secret/My Receipt (1).pdf",
      "application/pdf",
    );
    expect(safe).toBe("My-Receipt-1.pdf");
    expect(safe).not.toContain("..");
    expect(safe).not.toContain("/");

    const storagePath = buildCaptureStoragePath(USER_ID, CAPTURE_ID, safe);
    expect(storagePath).toBe(`${USER_ID}/${CAPTURE_ID}/My-Receipt-1.pdf`);

    expect(() =>
      buildCaptureStoragePath(USER_ID, CAPTURE_ID, "../escape.pdf"),
    ).toThrow(/Unsafe storage path/);
  });
});

describe("POST /api/memories/[id]/evidence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStorageUpload.mockResolvedValue({ data: { path: "ok" }, error: null });
    mockStorageRemove.mockResolvedValue({ data: [], error: null });
    mockCreateSignedUrl.mockResolvedValue({
      data: { signedUrl: "https://storage.example.com/signed-url" },
      error: null,
    });
  });

  it("rejects unauthenticated uploads with 401", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null });

    const { POST } = await import("@/app/api/memories/[id]/evidence/route");
    const response = await POST(makeFormDataRequest(makePngFile()), {
      params: Promise.resolve({ id: MEMORY_ID }),
    });

    expect(response.status).toBe(401);
    expect(mockStorageUpload).not.toHaveBeenCalled();
  });

  it("blocks cross-user upload attempts with 404", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValueOnce(null);

    const { POST } = await import("@/app/api/memories/[id]/evidence/route");
    const response = await POST(makeFormDataRequest(makePngFile()), {
      params: Promise.resolve({ id: MEMORY_ID }),
    });

    expect(response.status).toBe(404);
    expect(mockStorageUpload).not.toHaveBeenCalled();
  });

  it("rejects unsupported MIME types and spoofed file headers with 400", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValue({
      id: MEMORY_ID,
      user_id: USER_ID,
      occurred_start: "2026-10-14T00:00:00.000Z",
    });

    const { POST } = await import("@/app/api/memories/[id]/evidence/route");

    const htmlFile = new File(["<script>alert(1)</script>"], "evil.html", {
      type: "text/html",
    });
    const badMimeRes = await POST(makeFormDataRequest(htmlFile), {
      params: Promise.resolve({ id: MEMORY_ID }),
    });
    expect(badMimeRes.status).toBe(400);

    const spoofedPng = new File(["not-a-real-png"], "fake.png", {
      type: "image/png",
    });
    const spoofRes = await POST(makeFormDataRequest(spoofedPng), {
      params: Promise.resolve({ id: MEMORY_ID }),
    });
    expect(spoofRes.status).toBe(400);
    expect(mockStorageUpload).not.toHaveBeenCalled();
  });

  it("rejects oversized files exceeding 25 MB with 400", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValueOnce({
      id: MEMORY_ID,
      user_id: USER_ID,
      occurred_start: null,
    });

    const bigFile = new File(["x"], "huge.pdf", { type: "application/pdf" });
    Object.defineProperty(bigFile, "size", {
      value: MAX_EVIDENCE_FILE_SIZE_BYTES + 1,
    });

    const { POST } = await import("@/app/api/memories/[id]/evidence/route");
    const response = await POST(makeFormDataRequest(bigFile), {
      params: Promise.resolve({ id: MEMORY_ID }),
    });

    expect(response.status).toBe(400);
    expect(mockStorageUpload).not.toHaveBeenCalled();
  });

  it("uploads a valid PNG image to private Storage and links memory_evidence", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValueOnce({
      id: MEMORY_ID,
      user_id: USER_ID,
      occurred_start: "2026-10-14T00:00:00.000Z",
    });

    const captureInsert = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: {
            id: CAPTURE_ID,
            title: "holiday-photo.png",
            mime_type: "image/png",
            file_size_bytes: 10,
            source_type: "image",
            storage_path: `${USER_ID}/${CAPTURE_ID}/holiday-photo.png`,
            created_at: "2026-12-03T00:00:00.000Z",
          },
          error: null,
        }),
      }),
    });

    const evidenceInsert = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: {
            id: EVIDENCE_ID,
            memory_id: MEMORY_ID,
            capture_id: CAPTURE_ID,
            created_at: "2026-12-03T00:00:00.000Z",
          },
          error: null,
        }),
      }),
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "captures") return { insert: captureInsert };
      if (table === "memory_evidence") return { insert: evidenceInsert };
      return {};
    });

    const { POST } = await import("@/app/api/memories/[id]/evidence/route");
    const response = await POST(
      makeFormDataRequest(makePngFile("holiday photo.png")),
      { params: Promise.resolve({ id: MEMORY_ID }) },
    );

    expect(response.status).toBe(201);
    expect(mockStorageUpload).toHaveBeenCalledWith(
      expect.stringMatching(
        new RegExp(`^${USER_ID}/[0-9a-f-]+/holiday-photo\\.png$`),
      ),
      expect.any(Uint8Array),
      { contentType: "image/png", upsert: false },
    );

    const body = (await response.json()) as {
      evidence: {
        evidenceId: string;
        sourceType: string;
        signedUrl: string;
      };
    };
    expect(body.evidence.evidenceId).toBe(EVIDENCE_ID);
    expect(body.evidence.sourceType).toBe("image");
    expect(body.evidence.signedUrl).toBe(
      "https://storage.example.com/signed-url",
    );
  });

  it("uploads a valid PDF document with source_type document", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValueOnce({
      id: MEMORY_ID,
      user_id: USER_ID,
      occurred_start: null,
    });

    const captureInsert = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: {
            id: CAPTURE_ID,
            title: "flight-ticket.pdf",
            mime_type: "application/pdf",
            file_size_bytes: 15,
            source_type: "document",
            storage_path: `${USER_ID}/${CAPTURE_ID}/flight-ticket.pdf`,
            created_at: "2026-12-03T00:00:00.000Z",
          },
          error: null,
        }),
      }),
    });

    const evidenceInsert = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: {
            id: EVIDENCE_ID,
            memory_id: MEMORY_ID,
            capture_id: CAPTURE_ID,
            created_at: "2026-12-03T00:00:00.000Z",
          },
          error: null,
        }),
      }),
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "captures") return { insert: captureInsert };
      if (table === "memory_evidence") return { insert: evidenceInsert };
      return {};
    });

    const { POST } = await import("@/app/api/memories/[id]/evidence/route");
    const response = await POST(
      makeFormDataRequest(makePdfFile("flight-ticket.pdf")),
      { params: Promise.resolve({ id: MEMORY_ID }) },
    );

    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      evidence: { sourceType: string; mimeType: string };
    };
    expect(body.evidence.sourceType).toBe("document");
    expect(body.evidence.mimeType).toBe("application/pdf");
  });

  it("returns 500 without writing DB records if Storage upload fails", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValueOnce({
      id: MEMORY_ID,
      user_id: USER_ID,
      occurred_start: null,
    });
    mockStorageUpload.mockResolvedValueOnce({
      data: null,
      error: { message: "bucket quota exceeded" },
    });

    const { POST } = await import("@/app/api/memories/[id]/evidence/route");
    const response = await POST(makeFormDataRequest(makePdfFile()), {
      params: Promise.resolve({ id: MEMORY_ID }),
    });

    expect(response.status).toBe(500);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("cleans up uploaded Storage file if captures DB insert fails", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValueOnce({
      id: MEMORY_ID,
      user_id: USER_ID,
      occurred_start: null,
    });

    mockFrom.mockImplementation(() => ({
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: null,
            error: { message: "DB error" },
          }),
        }),
      }),
    }));

    const { POST } = await import("@/app/api/memories/[id]/evidence/route");
    const response = await POST(makeFormDataRequest(makePdfFile("notes.pdf")), {
      params: Promise.resolve({ id: MEMORY_ID }),
    });

    expect(response.status).toBe(500);
    expect(mockStorageRemove).toHaveBeenCalledTimes(1);
    expect(mockStorageRemove).toHaveBeenCalledWith([
      expect.stringMatching(new RegExp(`^${USER_ID}/[0-9a-f-]+/notes\\.pdf$`)),
    ]);
  });

  it("cleans up BOTH captures row and Storage file if memory_evidence link insert fails", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockGetUserMemoryById.mockResolvedValueOnce({
      id: MEMORY_ID,
      user_id: USER_ID,
      occurred_start: null,
    });

    const mockDeleteEqUser = vi.fn().mockResolvedValue({ error: null });
    const mockDeleteEqId = vi
      .fn()
      .mockReturnValue({ eq: mockDeleteEqUser });

    mockFrom.mockImplementation((table: string) => {
      if (table === "captures") {
        return {
          insert: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data: { id: CAPTURE_ID },
                error: null,
              }),
            }),
          }),
          delete: vi.fn().mockReturnValue({ eq: mockDeleteEqId }),
        };
      }
      if (table === "memory_evidence") {
        return {
          insert: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data: null,
                error: { message: "link failed" },
              }),
            }),
          }),
        };
      }
      return {};
    });

    const { POST } = await import("@/app/api/memories/[id]/evidence/route");
    const response = await POST(makeFormDataRequest(makePngFile("pic.png")), {
      params: Promise.resolve({ id: MEMORY_ID }),
    });

    expect(response.status).toBe(500);
    expect(mockDeleteEqId).toHaveBeenCalledWith("id", CAPTURE_ID);
    expect(mockDeleteEqUser).toHaveBeenCalledWith("user_id", USER_ID);
    expect(mockStorageRemove).toHaveBeenCalledTimes(1);
  });
});

describe("DELETE /api/memories/[id]/evidence/[evidenceId] & signed URLs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStorageRemove.mockResolvedValue({ data: [], error: null });
    mockCreateSignedUrl.mockResolvedValue({
      data: { signedUrl: "https://storage.example.com/fresh-signed-url" },
      error: null,
    });
  });

  it("blocks cross-user signed URL access with 404", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
      }),
    });

    const { GET } = await import("@/app/api/captures/[captureId]/url/route");
    const response = await GET(
      new NextRequest(`http://localhost:3000/api/captures/${CAPTURE_ID}/url`),
      { params: Promise.resolve({ captureId: CAPTURE_ID }) },
    );

    expect(response.status).toBe(404);
    expect(mockCreateSignedUrl).not.toHaveBeenCalled();
  });

  it("deletes unreferenced capture and Storage object when removing evidence", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });

    const storagePath = `${USER_ID}/${CAPTURE_ID}/receipt.pdf`;
    let evidenceSelectCount = 0;

    mockFrom.mockImplementation((table: string) => {
      if (table === "memory_evidence") {
        return {
          select: vi.fn().mockImplementation(() => {
            evidenceSelectCount += 1;
            if (evidenceSelectCount === 1) {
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
                eq: vi.fn().mockResolvedValue({ count: 0, error: null }),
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
                  data: { id: CAPTURE_ID, storage_path: storagePath },
                  error: null,
                }),
              }),
            }),
          }),
          delete: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ error: null }),
            }),
          }),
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
    expect(mockStorageRemove).toHaveBeenCalledWith([storagePath]);
  });
});
