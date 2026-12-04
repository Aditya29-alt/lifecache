import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  areNamesAmbiguousCandidate,
  extractMemoryGraphContributions,
  normalizeEntityName,
  normalizeRelationshipType,
} from "@/lib/graph/normalize";
import {
  cleanupMemoryFromKnowledgeGraph,
  pruneAndRecalculateGraphForUser,
  syncMemoryToKnowledgeGraph,
} from "@/lib/graph/builder";

const USER_ID = "44444444-4444-4444-8444-444444444444";
const MEMORY_ID = "11111111-1111-4111-8111-111111111111";
const EXTRACTION_ID = "55555555-5555-4555-8555-555555555555";
const PRIYA_SHARMA_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const HACKATHON_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const { mockResolveAmbiguousEntity } = vi.hoisted(() => ({
  mockResolveAmbiguousEntity: vi.fn(),
}));

vi.mock("@/lib/ai/resolve-entities", () => ({
  resolveAmbiguousEntityWithGemini: mockResolveAmbiguousEntity,
}));

describe("Knowledge Graph normalization & conservative entity matching", () => {
  it("normalizes canonical entity names and standard relationship predicates", () => {
    expect(normalizeEntityName("  Priya   Sharma! ")).toBe("priya sharma");
    expect(normalizeRelationshipType("worked at")).toBe("WORKED_AT");
    expect(normalizeRelationshipType("met_with")).toBe("KNOWS");
    expect(normalizeRelationshipType("happened at")).toBe("OCCURRED_AT");
    expect(normalizeRelationshipType("custom predicate")).toBe(
      "CUSTOM_PREDICATE",
    );
  });

  it("never flags distinct multi-token people with similar names as merge candidates", () => {
    expect(areNamesAmbiguousCandidate("Priya Sharma", "Priya Verma")).toBe(
      false,
    );
    expect(areNamesAmbiguousCandidate("Rohan Mehta", "Rohan Kapoor")).toBe(
      false,
    );
    expect(areNamesAmbiguousCandidate("Priya", "Priya Sharma")).toBe(true);
    expect(areNamesAmbiguousCandidate("Priya", "Priya")).toBe(false);
  });

  it("ignores unreviewed or failed AI extractions completely", () => {
    const sampleExtraction = {
      summary: "Visited Pune with Priya.",
      context: null,
      people: [
        {
          name: "Priya",
          role: null,
          kind: "explicit_fact",
          sourceRefs: ["memory.description"],
        },
      ],
      places: [],
      events: [],
      dates: [],
      facts: [],
      relationships: [],
      topics: ["travel"],
      tags: [],
    };

    expect(
      extractMemoryGraphContributions({
        extractionStatus: "completed",
        reviewStatus: "pending_review",
        extractionJson: sampleExtraction,
      }).entities,
    ).toEqual([]);

    expect(
      extractMemoryGraphContributions({
        extractionStatus: "failed",
        reviewStatus: "accepted",
        extractionJson: sampleExtraction,
      }).entities,
    ).toEqual([]);
  });

  it("distinguishes explicit facts from AI interpretations and preserves provenance & deduplicates", () => {
    const contributions = extractMemoryGraphContributions({
      extractionStatus: "completed",
      reviewStatus: "accepted",
      extractionJson: {
        summary: "Presented demo with Priya Sharma at Bengaluru Hackathon.",
        context: null,
        people: [
          {
            name: "Priya Sharma",
            role: "Engineer at Acme Labs",
            kind: "explicit_fact",
            sourceRefs: ["memory.description"],
          },
          {
            name: "priya sharma",
            role: null,
            kind: "ai_interpretation",
            sourceRefs: ["memory.title"],
          },
        ],
        places: [
          {
            name: "Bengaluru",
            placeType: "city",
            kind: "explicit_fact",
            sourceRefs: ["memory.location"],
          },
        ],
        events: [
          {
            title: "Bengaluru Hackathon",
            description: "Annual build weekend",
            timeReference: null,
            kind: "explicit_fact",
            sourceRefs: ["memory.description"],
          },
        ],
        dates: [],
        facts: [
          {
            statement: "Won best prototype award.",
            kind: "explicit_fact",
            confidence: 0.96,
            sourceRefs: ["memory.description"],
          },
        ],
        relationships: [
          {
            subject: "Priya Sharma",
            predicate: "participated in",
            object: "Bengaluru Hackathon",
            kind: "explicit_fact",
            sourceRefs: ["memory.description"],
          },
          {
            subject: "Priya Sharma",
            predicate: "joined",
            object: "Bengaluru Hackathon",
            kind: "ai_interpretation",
            sourceRefs: ["extraction.summary"],
          },
        ],
        topics: ["ai-engineering"],
        tags: [],
      },
    });

    const people = contributions.entities.filter(
      (e) => e.entityType === "person",
    );
    expect(people).toHaveLength(1);
    expect(people[0]?.epistemicKind).toBe("explicit_fact");
    expect(people[0]?.sourceRefs).toEqual([
      "memory.description",
      "memory.title",
      "extraction.summary",
    ]);

    // Extracted organization from "Engineer at Acme Labs"
    expect(
      contributions.entities.some(
        (e) =>
          e.entityType === "organization" && e.canonicalName === "Acme Labs",
      ),
    ).toBe(true);

    // Deduplicated PARTICIPATED_IN relationship preserves explicit_fact + merged sourceRefs
    const participatedEdges = contributions.relationships.filter(
      (r) =>
        r.relationshipType === "PARTICIPATED_IN" &&
        r.sourceNormalizedName === "priya sharma",
    );
    expect(participatedEdges).toHaveLength(1);
    expect(participatedEdges[0]?.epistemicKind).toBe("explicit_fact");
    expect(participatedEdges[0]?.sourceRefs).toContain("memory.description");
    expect(participatedEdges[0]?.sourceRefs).toContain("extraction.summary");
  });
});

describe("Knowledge Graph builder idempotency, disambiguation & safe deletion cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("uses Gemini only on ambiguous single-token match, stores alias, and syncs idempotently", async () => {
    const aliasUpserts: Array<Record<string, unknown>> = [];
    const relSourceUpserts: Array<Record<string, unknown>> = [];

    mockResolveAmbiguousEntity.mockResolvedValueOnce({
      matchedEntityId: PRIYA_SHARMA_ID,
      confidence: 0.93,
    });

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
                      title: "Hackathon",
                      summary: "Met Priya at Hackathon.",
                      location: null,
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
                      id: EXTRACTION_ID,
                      status: "completed",
                      review_status: "edited",
                      extraction: {
                        summary: "Met Priya at Hackathon.",
                        context: null,
                        people: [
                          {
                            name: "Priya",
                            role: "Engineer",
                            kind: "explicit_fact",
                            sourceRefs: ["memory.description"],
                          },
                        ],
                        places: [],
                        events: [
                          {
                            title: "Hackathon",
                            description: null,
                            timeReference: null,
                            kind: "explicit_fact",
                            sourceRefs: ["memory.title"],
                          },
                        ],
                        dates: [],
                        facts: [],
                        relationships: [
                          {
                            subject: "Priya",
                            predicate: "ATTENDED",
                            object: "Hackathon",
                            kind: "explicit_fact",
                            sourceRefs: ["memory.description"],
                          },
                        ],
                        topics: [],
                        tags: [],
                      },
                    },
                    error: null,
                  }),
                })),
              })),
            })),
          };
        }

        if (table === "kg_entities") {
          return {
            select: vi.fn(() => ({
              eq: vi.fn().mockResolvedValue({
                data: [
                  {
                    id: PRIYA_SHARMA_ID,
                    user_id: USER_ID,
                    entity_type: "person",
                    canonical_name: "Priya Sharma",
                    normalized_name: "priya sharma",
                    description: "Engineer",
                    epistemic_kind: "explicit_fact",
                    confidence: 0.9,
                  },
                  {
                    id: HACKATHON_ID,
                    user_id: USER_ID,
                    entity_type: "event",
                    canonical_name: "Hackathon",
                    normalized_name: "hackathon",
                    description: null,
                    epistemic_kind: "explicit_fact",
                    confidence: 0.9,
                  },
                ],
                error: null,
              }),
            })),
            update: vi.fn(() => ({
              eq: vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ error: null }) })),
            })),
            delete: vi.fn(() => ({
              eq: vi.fn(() => ({ in: vi.fn().mockResolvedValue({ error: null }) })),
            })),
          };
        }

        if (table === "kg_entity_aliases") {
          return {
            select: vi.fn(() => ({
              eq: vi.fn().mockResolvedValue({ data: [], error: null }),
            })),
            upsert: vi.fn((payload: Record<string, unknown>) => {
              aliasUpserts.push(payload);
              return {
                select: vi.fn(() => ({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: { id: "alias-1", ...payload },
                    error: null,
                  }),
                })),
              };
            }),
          };
        }

        if (table === "kg_entity_mentions") {
          return {
            delete: vi.fn(() => ({
              eq: vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ error: null }) })),
            })),
            upsert: vi.fn().mockResolvedValue({ error: null }),
            select: vi.fn(() => ({
              eq: vi.fn().mockResolvedValue({
                data: [
                  {
                    entity_id: PRIYA_SHARMA_ID,
                    epistemic_kind: "explicit_fact",
                    confidence: 0.9,
                  },
                  {
                    entity_id: HACKATHON_ID,
                    epistemic_kind: "explicit_fact",
                    confidence: 0.9,
                  },
                ],
                error: null,
              }),
            })),
          };
        }

        if (table === "kg_relationships") {
          return {
            upsert: vi.fn(() => ({
              select: vi.fn(() => ({
                single: vi.fn().mockResolvedValue({
                  data: { id: "rel-1" },
                  error: null,
                }),
              })),
            })),
            select: vi.fn(() => ({
              eq: vi.fn().mockResolvedValue({
                data: [
                  {
                    id: "rel-1",
                    source_entity_id: PRIYA_SHARMA_ID,
                    target_entity_id: HACKATHON_ID,
                    epistemic_kind: "explicit_fact",
                    confidence: 0.9,
                  },
                ],
                error: null,
              }),
            })),
            update: vi.fn(() => ({
              eq: vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ error: null }) })),
            })),
            delete: vi.fn(() => ({
              eq: vi.fn(() => ({ in: vi.fn().mockResolvedValue({ error: null }) })),
            })),
          };
        }

        if (table === "kg_relationship_sources") {
          return {
            delete: vi.fn(() => ({
              eq: vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ error: null }) })),
            })),
            upsert: vi.fn((payload: Record<string, unknown>) => {
              relSourceUpserts.push(payload);
              return Promise.resolve({ error: null });
            }),
            select: vi.fn(() => ({
              eq: vi.fn().mockResolvedValue({
                data: [
                  {
                    relationship_id: "rel-1",
                    epistemic_kind: "explicit_fact",
                    confidence: 0.9,
                  },
                ],
                error: null,
              }),
            })),
          };
        }

        throw new Error(`Unexpected table: ${table}`);
      }),
    };

    const result = await syncMemoryToKnowledgeGraph(
      mockSupabase as never,
      USER_ID,
      MEMORY_ID,
    );

    expect(result.status).toBe("synced");
    expect(mockResolveAmbiguousEntity).toHaveBeenCalledTimes(1);
    expect(aliasUpserts).toHaveLength(1);
    expect(aliasUpserts[0]).toMatchObject({
      entity_id: PRIYA_SHARMA_ID,
      alias: "Priya",
      normalized_alias: "priya",
    });
    expect(relSourceUpserts.length).toBeGreaterThanOrEqual(1);
  });

  it("removes orphaned relationships while keeping entities still referenced by other memories", async () => {
    const deletedRelIds: string[][] = [];
    const deletedEntityIds: string[][] = [];

    const mockSupabase = {
      from: vi.fn((table: string) => {
        if (table === "kg_relationship_sources") {
          return {
            delete: vi.fn(() => ({
              eq: vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ error: null }) })),
            })),
            select: vi.fn(() => ({
              eq: vi.fn().mockResolvedValue({ data: [], error: null }),
            })),
          };
        }
        if (table === "kg_entity_mentions") {
          return {
            delete: vi.fn(() => ({
              eq: vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ error: null }) })),
            })),
            select: vi.fn(() => ({
              eq: vi.fn().mockResolvedValue({
                data: [
                  {
                    entity_id: PRIYA_SHARMA_ID,
                    epistemic_kind: "explicit_fact",
                    confidence: 0.9,
                  },
                ],
                error: null,
              }),
            })),
          };
        }
        if (table === "kg_relationships") {
          return {
            select: vi.fn(() => ({
              eq: vi.fn().mockResolvedValue({
                data: [
                  {
                    id: "orphan-rel",
                    source_entity_id: PRIYA_SHARMA_ID,
                    target_entity_id: HACKATHON_ID,
                    epistemic_kind: "explicit_fact",
                    confidence: 0.9,
                  },
                ],
                error: null,
              }),
            })),
            delete: vi.fn(() => ({
              eq: vi.fn(() => ({
                in: vi.fn((_col: string, ids: string[]) => {
                  deletedRelIds.push(ids);
                  return Promise.resolve({ error: null });
                }),
              })),
            })),
          };
        }
        if (table === "kg_entities") {
          return {
            select: vi.fn(() => ({
              eq: vi.fn().mockResolvedValue({
                data: [
                  {
                    id: PRIYA_SHARMA_ID,
                    epistemic_kind: "explicit_fact",
                    confidence: 0.9,
                  },
                  {
                    id: HACKATHON_ID,
                    epistemic_kind: "explicit_fact",
                    confidence: 0.9,
                  },
                ],
                error: null,
              }),
            })),
            delete: vi.fn(() => ({
              eq: vi.fn(() => ({
                in: vi.fn((_col: string, ids: string[]) => {
                  deletedEntityIds.push(ids);
                  return Promise.resolve({ error: null });
                }),
              })),
            })),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
    };

    await cleanupMemoryFromKnowledgeGraph(
      mockSupabase as never,
      USER_ID,
      MEMORY_ID,
    );

    expect(deletedRelIds).toEqual([["orphan-rel"]]);
    // Only HACKATHON_ID (0 mentions remaining) is deleted; PRIYA_SHARMA_ID stays intact.
    expect(deletedEntityIds).toEqual([[HACKATHON_ID]]);

    // Direct prune helper check works cleanly too
    await pruneAndRecalculateGraphForUser(mockSupabase as never, USER_ID);
  });
});
