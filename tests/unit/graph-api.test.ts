import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const USER_ID = "44444444-4444-4444-8444-444444444444";
const ENTITY_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const {
  mockGetUser,
  mockFrom,
  mockGetUserKnowledgeGraph,
  mockGetUserGraphEntityDetail,
  mockRebuildKnowledgeGraphForUser,
} = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockFrom: vi.fn(),
  mockGetUserKnowledgeGraph: vi.fn(),
  mockGetUserGraphEntityDetail: vi.fn(),
  mockRebuildKnowledgeGraphForUser: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
  })),
}));

vi.mock("@/lib/graph/queries", async () => {
  const actual = await vi.importActual<typeof import("@/lib/graph/queries")>(
    "@/lib/graph/queries",
  );
  return {
    ...actual,
    getUserKnowledgeGraph: mockGetUserKnowledgeGraph,
    getUserGraphEntityDetail: mockGetUserGraphEntityDetail,
  };
});

vi.mock("@/lib/graph/builder", async () => {
  const actual = await vi.importActual<typeof import("@/lib/graph/builder")>(
    "@/lib/graph/builder",
  );
  return {
    ...actual,
    rebuildKnowledgeGraphForUser: mockRebuildKnowledgeGraphForUser,
  };
});

import { GET as graphGet } from "@/app/api/graph/route";
import { POST as graphRebuildPost } from "@/app/api/graph/rebuild/route";
import {
  DELETE as entityDelete,
  GET as entityGet,
  PATCH as entityPatch,
} from "@/app/api/graph/entities/[id]/route";

describe("Knowledge Graph API routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects unauthenticated requests across graph endpoints with 401", async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });

    expect(
      (await graphGet(new NextRequest("http://localhost:3000/api/graph"))).status,
    ).toBe(401);
    expect((await graphRebuildPost()).status).toBe(401);
    expect(
      (
        await entityGet(
          new NextRequest(`http://localhost:3000/api/graph/entities/${ENTITY_ID}`),
          { params: Promise.resolve({ id: ENTITY_ID }) },
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await entityPatch(
          new NextRequest(`http://localhost:3000/api/graph/entities/${ENTITY_ID}`, {
            method: "PATCH",
            body: JSON.stringify({ canonicalName: "Priya" }),
          }),
          { params: Promise.resolve({ id: ENTITY_ID }) },
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await entityDelete(
          new NextRequest(`http://localhost:3000/api/graph/entities/${ENTITY_ID}`, {
            method: "DELETE",
          }),
          { params: Promise.resolve({ id: ENTITY_ID }) },
        )
      ).status,
    ).toBe(401);
  });

  it("validates query filters and returns authenticated user's graph with filters", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: USER_ID } },
      error: null,
    });

    const badFilter = await graphGet(
      new NextRequest("http://localhost:3000/api/graph?type=invalid_type"),
    );
    expect(badFilter.status).toBe(400);

    mockGetUserKnowledgeGraph.mockResolvedValueOnce({
      nodes: [
        {
          id: ENTITY_ID,
          entityType: "person",
          canonicalName: "Priya Sharma",
          description: "Teammate",
          epistemicKind: "explicit_fact",
          confidence: 0.9,
          aliases: ["Priya"],
          memoryCount: 1,
          memories: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              title: "Hackathon",
              occurredStart: null,
            },
          ],
          sourceRefs: ["memory.description"],
          matchedFilter: true,
          createdAt: "2026-12-04T00:00:00.000Z",
          updatedAt: "2026-12-04T00:00:00.000Z",
        },
      ],
      edges: [],
      stats: {
        totalEntities: 1,
        totalRelationships: 0,
        explicitCount: 1,
        inferredCount: 0,
        reviewedExtractionsCount: 1,
      },
    });

    const okRes = await graphGet(
      new NextRequest("http://localhost:3000/api/graph?type=person&q=Priya"),
    );
    const body = await okRes.json();

    expect(okRes.status).toBe(200);
    expect(mockGetUserKnowledgeGraph).toHaveBeenCalledWith(
      expect.anything(),
      USER_ID,
      { type: "person", q: "Priya" },
    );
    expect(body.graph.nodes[0].canonicalName).toBe("Priya Sharma");
  });

  it("enforces ownership (404) and invalid UUID (400) on entity detail", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: USER_ID } },
      error: null,
    });

    const badId = await entityGet(
      new NextRequest("http://localhost:3000/api/graph/entities/not-a-uuid"),
      { params: Promise.resolve({ id: "not-a-uuid" }) },
    );
    expect(badId.status).toBe(400);

    mockGetUserGraphEntityDetail.mockResolvedValueOnce(null);
    const foreignRes = await entityGet(
      new NextRequest(`http://localhost:3000/api/graph/entities/${ENTITY_ID}`),
      { params: Promise.resolve({ id: ENTITY_ID }) },
    );
    expect(foreignRes.status).toBe(404);
  });

  it("updates entity name, type, and aliases via PATCH /api/graph/entities/[id]", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: USER_ID } },
      error: null,
    });

    const eqUserUpdate = vi.fn().mockResolvedValue({ error: null });
    const eqIdUpdate = vi.fn(() => ({ eq: eqUserUpdate }));

    mockFrom.mockImplementation((table: string) => {
      if (table === "kg_entities") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: ENTITY_ID,
                    user_id: USER_ID,
                    entity_type: "person",
                    canonical_name: "Priya",
                    normalized_name: "priya",
                  },
                  error: null,
                }),
              })),
            })),
          })),
          update: vi.fn(() => ({ eq: eqIdUpdate })),
        };
      }
      if (table === "kg_entity_aliases") {
        return {
          delete: vi.fn(() => ({
            eq: vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ error: null }) })),
          })),
          upsert: vi.fn().mockResolvedValue({ error: null }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    mockGetUserGraphEntityDetail.mockResolvedValueOnce({
      entity: {
        id: ENTITY_ID,
        entityType: "person",
        canonicalName: "Priya Sharma",
        description: "Lead Engineer",
        epistemicKind: "explicit_fact",
        confidence: 0.9,
        aliases: ["Priya"],
        memoryCount: 1,
        memories: [],
        sourceRefs: [],
        matchedFilter: true,
        createdAt: "2026-12-04T00:00:00.000Z",
        updatedAt: "2026-12-04T00:00:00.000Z",
      },
      outgoingRelationships: [],
      incomingRelationships: [],
    });

    const res = await entityPatch(
      new NextRequest(`http://localhost:3000/api/graph/entities/${ENTITY_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          canonicalName: "Priya Sharma",
          description: "Lead Engineer",
          aliases: ["Priya"],
        }),
      }),
      { params: Promise.resolve({ id: ENTITY_ID }) },
    );

    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.detail.entity.canonicalName).toBe("Priya Sharma");
    expect(body.detail.entity.aliases).toEqual(["Priya"]);
  });

  it("blocks deleting referenced entity with 409 unless force=true is passed", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: USER_ID } },
      error: null,
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "kg_entities") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: { id: ENTITY_ID },
                  error: null,
                }),
              })),
            })),
          })),
          delete: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                select: vi.fn(() => ({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: { id: ENTITY_ID },
                    error: null,
                  }),
                })),
              })),
            })),
          })),
        };
      }
      if (table === "kg_entity_mentions") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn().mockResolvedValue({ count: 2, error: null }),
            })),
          })),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const blockedRes = await entityDelete(
      new NextRequest(`http://localhost:3000/api/graph/entities/${ENTITY_ID}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: ENTITY_ID }) },
    );
    expect(blockedRes.status).toBe(409);

    const forcedRes = await entityDelete(
      new NextRequest(
        `http://localhost:3000/api/graph/entities/${ENTITY_ID}?force=true`,
        { method: "DELETE" },
      ),
      { params: Promise.resolve({ id: ENTITY_ID }) },
    );
    expect(forcedRes.status).toBe(200);
    expect((await forcedRes.json()).deletedEntityId).toBe(ENTITY_ID);
  });

  it("POST /api/graph/rebuild returns rebuild summary and updated graph", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: { id: USER_ID } },
      error: null,
    });

    mockRebuildKnowledgeGraphForUser.mockResolvedValueOnce({
      processedMemories: 2,
      syncedMemories: 2,
      failedMemories: 0,
      totalEntities: 5,
      totalRelationships: 4,
      errors: [],
    });
    mockGetUserKnowledgeGraph.mockResolvedValueOnce({
      nodes: [],
      edges: [],
      stats: {
        totalEntities: 5,
        totalRelationships: 4,
        explicitCount: 4,
        inferredCount: 1,
        reviewedExtractionsCount: 2,
      },
    });

    const res = await graphRebuildPost();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.summary.syncedMemories).toBe(2);
    expect(body.graph.stats.totalRelationships).toBe(4);
  });
});
