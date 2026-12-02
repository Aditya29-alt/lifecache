import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  formatMemoryEventDate,
  partitionMemoriesByDate,
} from "@/lib/memories/queries";
import type { Memory } from "@/lib/supabase/types";

const mockGetUser = vi.fn();
const mockFrom = vi.fn();
const mockSelect = vi.fn();
const mockEq = vi.fn();
const mockOrder = vi.fn();
const mockRange = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: mockGetUser,
    },
    from: mockFrom,
  })),
}));

function makeMemory(overrides: Partial<Memory> = {}): Memory {
  return {
    id: "mem-1",
    user_id: "user-123",
    title: "Default Memory",
    summary: "Memory summary",
    occurred_start: "2026-10-14T00:00:00.000Z",
    occurred_end: null,
    location: null,
    tags: [],
    confidence_score: null,
    metadata: {},
    created_at: "2026-12-01T10:00:00.000Z",
    updated_at: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("GET /api/memories", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockRange.mockReset();
    mockOrder.mockReset();
    mockEq.mockReset();
    mockSelect.mockReset();
    mockFrom.mockReset();

    const queryBuilder = {
      eq: mockEq,
      order: mockOrder,
      range: mockRange,
    };

    mockEq.mockReturnValue(queryBuilder);
    mockOrder.mockReturnValue(queryBuilder);
    mockSelect.mockReturnValue(queryBuilder);
    mockFrom.mockReturnValue({ select: mockSelect });
  });

  it("returns 401 for unauthorized requests without querying Supabase", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: null },
      error: null,
    });

    const { GET } = await import("@/app/api/memories/route");
    const response = await GET(
      new NextRequest("http://localhost:3000/api/memories"),
    );

    expect(response.status).toBe(401);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("returns 400 for invalid pagination parameters", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "user-123" } },
      error: null,
    });

    const { GET } = await import("@/app/api/memories/route");
    const response = await GET(
      new NextRequest("http://localhost:3000/api/memories?page=0&limit=100"),
    );

    expect(response.status).toBe(400);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("enforces user isolation, chronological ordering, and pagination for authenticated users", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "user-owner-99" } },
      error: null,
    });

    const rows = [
      makeMemory({
        id: "mem-dated-new",
        user_id: "user-owner-99",
        occurred_start: "2026-11-10T00:00:00.000Z",
      }),
      makeMemory({
        id: "mem-undated",
        user_id: "user-owner-99",
        occurred_start: null,
        created_at: "2026-12-02T09:00:00.000Z",
      }),
    ];

    mockRange.mockResolvedValueOnce({
      data: rows,
      error: null,
      count: 14,
    });

    const { GET } = await import("@/app/api/memories/route");
    const response = await GET(
      new NextRequest("http://localhost:3000/api/memories?page=2&limit=5"),
    );

    expect(response.status).toBe(200);
    expect(mockFrom).toHaveBeenCalledWith("memories");
    expect(mockSelect).toHaveBeenCalledWith(expect.any(String), {
      count: "exact",
    });
    expect(mockEq).toHaveBeenCalledWith("user_id", "user-owner-99");
    expect(mockOrder).toHaveBeenNthCalledWith(1, "occurred_start", {
      ascending: false,
      nullsFirst: false,
    });
    expect(mockOrder).toHaveBeenNthCalledWith(2, "created_at", {
      ascending: false,
    });
    expect(mockRange).toHaveBeenCalledWith(5, 9);

    const body = (await response.json()) as {
      memories: Memory[];
      pagination: {
        page: number;
        limit: number;
        total: number;
        totalPages: number;
        hasMore: boolean;
      };
    };

    expect(body.memories).toEqual(rows);
    expect(body.pagination).toEqual({
      page: 2,
      limit: 5,
      total: 14,
      totalPages: 3,
      hasMore: true,
    });
  });

  it("handles empty results cleanly", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "user-empty" } },
      error: null,
    });
    mockRange.mockResolvedValueOnce({
      data: [],
      error: null,
      count: 0,
    });

    const { GET } = await import("@/app/api/memories/route");
    const response = await GET(
      new NextRequest("http://localhost:3000/api/memories"),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      memories: Memory[];
      pagination: {
        page: number;
        limit: number;
        total: number;
        totalPages: number;
        hasMore: boolean;
      };
    };
    expect(body.memories).toEqual([]);
    expect(body.pagination).toEqual({
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 0,
      hasMore: false,
    });
  });

  it("returns 500 without leaking raw database error details", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: "user-err" } },
      error: null,
    });
    mockRange.mockResolvedValueOnce({
      data: null,
      error: { message: "relation public.memories does not exist" },
      count: null,
    });

    const { GET } = await import("@/app/api/memories/route");
    const response = await GET(
      new NextRequest("http://localhost:3000/api/memories"),
    );

    expect(response.status).toBe(500);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe("Failed to load memories. Please try again.");
    expect(JSON.stringify(body)).not.toContain("relation public.memories");
  });
});

describe("memory date partitioning and formatting helpers", () => {
  it("separates dated and undated memories while preserving order", () => {
    const datedNew = makeMemory({
      id: "d1",
      occurred_start: "2026-11-01T00:00:00.000Z",
    });
    const datedOld = makeMemory({
      id: "d2",
      occurred_start: "2025-05-01T00:00:00.000Z",
    });
    const undated = makeMemory({
      id: "u1",
      occurred_start: null,
    });

    const partitioned = partitionMemoriesByDate([datedNew, datedOld, undated]);
    expect(partitioned.dated.map((m) => m.id)).toEqual(["d1", "d2"]);
    expect(partitioned.undated.map((m) => m.id)).toEqual(["u1"]);
  });

  it("returns null when formatting an unknown event date", () => {
    expect(formatMemoryEventDate(null)).toBeNull();
    expect(formatMemoryEventDate("2026-10-14T00:00:00.000Z")).toBe(
      "Oct 14, 2026",
    );
  });
});
