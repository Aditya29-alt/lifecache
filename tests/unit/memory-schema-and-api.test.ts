import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemorySchema,
  normalizeOptionalDate,
} from "@/lib/schemas/memory";

const mockGetUser = vi.fn();
const mockInsert = vi.fn();
const mockSelect = vi.fn();
const mockSingle = vi.fn();
const mockFrom = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: mockGetUser,
    },
    from: mockFrom,
  })),
}));

describe("normalizeOptionalDate and createMemorySchema", () => {
  it("keeps unknown or empty dates as null without inventing dates", () => {
    expect(normalizeOptionalDate(undefined)).toBeNull();
    expect(normalizeOptionalDate(null)).toBeNull();
    expect(normalizeOptionalDate("")).toBeNull();
    expect(normalizeOptionalDate("   ")).toBeNull();

    const parsed = createMemorySchema.parse({
      title: "Found old sketchbook",
      description: "Recovered charcoal drawings in storage box.",
      occurredAt: "",
    });
    expect(parsed.occurredAt).toBeNull();
  });

  it("normalizes valid YYYY-MM-DD date strings to ISO UTC timestamps", () => {
    const parsed = createMemorySchema.parse({
      title: "Moved to Bengaluru",
      description: "Arrived at Indiranagar apartment in the evening.",
      occurredAt: "2026-10-14",
    });

    expect(parsed.occurredAt).toBe("2026-10-14T00:00:00.000Z");
  });

  it("rejects impossible calendar dates", () => {
    const result = createMemorySchema.safeParse({
      title: "Leap day test",
      description: "Invalid February date.",
      occurredAt: "2026-02-30",
    });

    expect(result.success).toBe(false);
  });

  it("requires non-empty trimmed title and description", () => {
    const emptyTitle = createMemorySchema.safeParse({
      title: "   ",
      description: "Valid description",
    });
    expect(emptyTitle.success).toBe(false);

    const emptyDesc = createMemorySchema.safeParse({
      title: "Valid title",
      description: "   ",
    });
    expect(emptyDesc.success).toBe(false);
  });
});

describe("POST /api/memories", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSingle.mockReset();
    mockSelect.mockReturnValue({ single: mockSingle });
    mockInsert.mockReturnValue({ select: mockSelect });
    mockFrom.mockReturnValue({ insert: mockInsert });
  });

  it("returns 401 when user is not authenticated", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: null },
      error: null,
    });

    const { POST } = await import("@/app/api/memories/route");
    const response = await POST(
      new Request("http://localhost:3000/api/memories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Test",
          description: "Test body",
        }),
      }),
    );

    expect(response.status).toBe(401);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("returns 400 for malformed JSON or invalid fields", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: "user-1" } },
      error: null,
    });

    const { POST } = await import("@/app/api/memories/route");

    const badJsonRes = await POST(
      new Request("http://localhost:3000/api/memories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{not-json",
      }),
    );
    expect(badJsonRes.status).toBe(400);

    const invalidPayloadRes = await POST(
      new Request("http://localhost:3000/api/memories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "", description: "ok" }),
      }),
    );
    expect(invalidPayloadRes.status).toBe(400);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("saves memory scoped to authenticated user_id with null occurred_start when date is omitted", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "user-abc" } },
      error: null,
    });
    const insertedRow = {
      id: "mem-1",
      user_id: "user-abc",
      title: "Team dinner",
      summary: "Celebrated prototype launch.",
      occurred_start: null,
      occurred_end: null,
      location: null,
      tags: [],
      confidence_score: null,
      created_at: "2026-12-02T18:00:00.000Z",
      updated_at: "2026-12-02T18:00:00.000Z",
    };
    mockSingle.mockResolvedValueOnce({ data: insertedRow, error: null });

    const { POST } = await import("@/app/api/memories/route");
    const response = await POST(
      new Request("http://localhost:3000/api/memories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "  Team dinner  ",
          description: "  Celebrated prototype launch.  ",
          occurredAt: null,
        }),
      }),
    );

    expect(response.status).toBe(201);
    expect(mockFrom).toHaveBeenCalledWith("memories");
    expect(mockInsert).toHaveBeenCalledWith({
      user_id: "user-abc",
      title: "Team dinner",
      summary: "Celebrated prototype launch.",
      occurred_start: null,
    });

    const body = (await response.json()) as { memory: typeof insertedRow };
    expect(body.memory).toEqual(insertedRow);
  });

  it("returns 500 when Supabase insert returns an error", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "user-abc" } },
      error: null,
    });
    mockSingle.mockResolvedValueOnce({
      data: null,
      error: { message: "RLS violation" },
    });

    const { POST } = await import("@/app/api/memories/route");
    const response = await POST(
      new Request("http://localhost:3000/api/memories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Trip",
          description: "Flight landed at midnight.",
          occurredAt: "2026-11-20",
        }),
      }),
    );

    expect(response.status).toBe(500);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe("Failed to save memory. Please try again.");
  });
});
