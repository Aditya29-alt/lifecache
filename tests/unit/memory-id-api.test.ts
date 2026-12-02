import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const VALID_MEMORY_ID = "11111111-1111-4111-8111-111111111111";

const mockGetUser = vi.fn();
const mockFrom = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();
const mockEqId = vi.fn();
const mockEqUser = vi.fn();
const mockSelect = vi.fn();
const mockMaybeSingle = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: mockGetUser,
    },
    from: mockFrom,
  })),
}));

function makeContext(id: string) {
  return {
    params: Promise.resolve({ id }),
  };
}

describe("PATCH /api/memories/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockMaybeSingle.mockReset();
    mockSelect.mockReturnValue({ maybeSingle: mockMaybeSingle });
    mockEqUser.mockReturnValue({ select: mockSelect });
    mockEqId.mockReturnValue({ eq: mockEqUser });
    mockUpdate.mockReturnValue({ eq: mockEqId });
    mockFrom.mockReturnValue({ update: mockUpdate, delete: mockDelete });
  });

  it("returns 401 when unauthenticated", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null });

    const { PATCH } = await import("@/app/api/memories/[id]/route");
    const response = await PATCH(
      new NextRequest(`http://localhost:3000/api/memories/${VALID_MEMORY_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Updated" }),
      }),
      makeContext(VALID_MEMORY_ID),
    );

    expect(response.status).toBe(401);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("returns 400 for an invalid memory UUID", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "user-1" } },
      error: null,
    });

    const { PATCH } = await import("@/app/api/memories/[id]/route");
    const response = await PATCH(
      new NextRequest("http://localhost:3000/api/memories/not-a-uuid", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Updated" }),
      }),
      makeContext("not-a-uuid"),
    );

    expect(response.status).toBe(400);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("returns 400 for malformed JSON, empty update object, or invalid fields", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: "user-1" } },
      error: null,
    });

    const { PATCH } = await import("@/app/api/memories/[id]/route");

    const badJson = await PATCH(
      new NextRequest(`http://localhost:3000/api/memories/${VALID_MEMORY_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: "{bad",
      }),
      makeContext(VALID_MEMORY_ID),
    );
    expect(badJson.status).toBe(400);

    const emptyUpdate = await PATCH(
      new NextRequest(`http://localhost:3000/api/memories/${VALID_MEMORY_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
      makeContext(VALID_MEMORY_ID),
    );
    expect(emptyUpdate.status).toBe(400);

    const badDate = await PATCH(
      new NextRequest(`http://localhost:3000/api/memories/${VALID_MEMORY_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ occurredAt: "2026-02-30" }),
      }),
      makeContext(VALID_MEMORY_ID),
    );
    expect(badDate.status).toBe(400);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("updates partial fields without clearing omitted occurred_start", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "user-owner" } },
      error: null,
    });

    const updatedRow = {
      id: VALID_MEMORY_ID,
      user_id: "user-owner",
      title: "Revised Title",
      summary: "Original summary",
      occurred_start: "2026-10-14T00:00:00.000Z",
      occurred_end: null,
      location: null,
      tags: [],
      confidence_score: null,
      metadata: {},
      created_at: "2026-12-01T10:00:00.000Z",
      updated_at: "2026-12-02T10:00:00.000Z",
    };
    mockMaybeSingle.mockResolvedValueOnce({ data: updatedRow, error: null });

    const { PATCH } = await import("@/app/api/memories/[id]/route");
    const response = await PATCH(
      new NextRequest(`http://localhost:3000/api/memories/${VALID_MEMORY_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "  Revised Title  " }),
      }),
      makeContext(VALID_MEMORY_ID),
    );

    expect(response.status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledWith({ title: "Revised Title" });
    expect(mockEqId).toHaveBeenCalledWith("id", VALID_MEMORY_ID);
    expect(mockEqUser).toHaveBeenCalledWith("user_id", "user-owner");
  });

  it("preserves unknown date as null when explicitly cleared", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "user-owner" } },
      error: null,
    });

    mockMaybeSingle.mockResolvedValueOnce({
      data: {
        id: VALID_MEMORY_ID,
        user_id: "user-owner",
        title: "Updated",
        summary: "Updated details",
        occurred_start: null,
      },
      error: null,
    });

    const { PATCH } = await import("@/app/api/memories/[id]/route");
    const response = await PATCH(
      new NextRequest(`http://localhost:3000/api/memories/${VALID_MEMORY_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Updated",
          description: "Updated details",
          occurredAt: null,
        }),
      }),
      makeContext(VALID_MEMORY_ID),
    );

    expect(response.status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledWith({
      title: "Updated",
      summary: "Updated details",
      occurred_start: null,
    });
  });

  it("returns 404 when memory belongs to another user or does not exist", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "other-user" } },
      error: null,
    });
    mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null });

    const { PATCH } = await import("@/app/api/memories/[id]/route");
    const response = await PATCH(
      new NextRequest(`http://localhost:3000/api/memories/${VALID_MEMORY_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Hijack Attempt" }),
      }),
      makeContext(VALID_MEMORY_ID),
    );

    expect(response.status).toBe(404);
    expect(mockEqUser).toHaveBeenCalledWith("user_id", "other-user");
  });

  it("returns 500 when Supabase update fails", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "user-owner" } },
      error: null,
    });
    mockMaybeSingle.mockResolvedValueOnce({
      data: null,
      error: { message: "connection timeout" },
    });

    const { PATCH } = await import("@/app/api/memories/[id]/route");
    const response = await PATCH(
      new NextRequest(`http://localhost:3000/api/memories/${VALID_MEMORY_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "New Title" }),
      }),
      makeContext(VALID_MEMORY_ID),
    );

    expect(response.status).toBe(500);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe("Failed to update memory. Please try again.");
  });
});

describe("DELETE /api/memories/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockMaybeSingle.mockReset();
    mockSelect.mockReturnValue({ maybeSingle: mockMaybeSingle });
    mockEqUser.mockReturnValue({ select: mockSelect });
    mockEqId.mockReturnValue({ eq: mockEqUser });
    mockDelete.mockReturnValue({ eq: mockEqId });
    mockFrom.mockReturnValue({ delete: mockDelete, update: mockUpdate });
  });

  it("returns 401 when unauthenticated", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null });

    const { DELETE } = await import("@/app/api/memories/[id]/route");
    const response = await DELETE(
      new NextRequest(`http://localhost:3000/api/memories/${VALID_MEMORY_ID}`, {
        method: "DELETE",
      }),
      makeContext(VALID_MEMORY_ID),
    );

    expect(response.status).toBe(401);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("returns 400 for an invalid memory UUID", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "user-1" } },
      error: null,
    });

    const { DELETE } = await import("@/app/api/memories/[id]/route");
    const response = await DELETE(
      new NextRequest("http://localhost:3000/api/memories/bad-id", {
        method: "DELETE",
      }),
      makeContext("bad-id"),
    );

    expect(response.status).toBe(400);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("deletes memory owned by the authenticated user", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "user-owner" } },
      error: null,
    });
    mockMaybeSingle.mockResolvedValueOnce({
      data: { id: VALID_MEMORY_ID },
      error: null,
    });

    const { DELETE } = await import("@/app/api/memories/[id]/route");
    const response = await DELETE(
      new NextRequest(`http://localhost:3000/api/memories/${VALID_MEMORY_ID}`, {
        method: "DELETE",
      }),
      makeContext(VALID_MEMORY_ID),
    );

    expect(response.status).toBe(200);
    expect(mockFrom).toHaveBeenCalledWith("memories");
    expect(mockEqId).toHaveBeenCalledWith("id", VALID_MEMORY_ID);
    expect(mockEqUser).toHaveBeenCalledWith("user_id", "user-owner");
    const body = (await response.json()) as { deletedId: string };
    expect(body.deletedId).toBe(VALID_MEMORY_ID);
  });

  it("returns 404 when attempting to delete another user's memory", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "attacker-user" } },
      error: null,
    });
    mockMaybeSingle.mockResolvedValueOnce({ data: null, error: null });

    const { DELETE } = await import("@/app/api/memories/[id]/route");
    const response = await DELETE(
      new NextRequest(`http://localhost:3000/api/memories/${VALID_MEMORY_ID}`, {
        method: "DELETE",
      }),
      makeContext(VALID_MEMORY_ID),
    );

    expect(response.status).toBe(404);
    expect(mockEqUser).toHaveBeenCalledWith("user_id", "attacker-user");
  });

  it("returns 500 on database error", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "user-owner" } },
      error: null,
    });
    mockMaybeSingle.mockResolvedValueOnce({
      data: null,
      error: { message: "foreign key violation" },
    });

    const { DELETE } = await import("@/app/api/memories/[id]/route");
    const response = await DELETE(
      new NextRequest(`http://localhost:3000/api/memories/${VALID_MEMORY_ID}`, {
        method: "DELETE",
      }),
      makeContext(VALID_MEMORY_ID),
    );

    expect(response.status).toBe(500);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe("Failed to delete memory. Please try again.");
  });
});
