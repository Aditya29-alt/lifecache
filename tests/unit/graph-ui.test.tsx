// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { KnowledgeGraphWorkspace } from "@/components/graph/knowledge-graph-workspace";
import type { KnowledgeGraphPayload } from "@/lib/graph/queries";

vi.mock("@xyflow/react", () => ({
  MarkerType: { ArrowClosed: "arrowclosed" },
  Background: () => null,
  Controls: () => null,
  MiniMap: () => null,
  ReactFlow: ({
    nodes = [],
    onNodeClick,
  }: {
    nodes?: Array<{ id: string; data: { canonicalName: string } }>;
    onNodeClick?: (event: unknown, node: { id: string }) => void;
  }) => (
    <div data-testid="react-flow-mock">
      {nodes.map((node) => (
        <button
          key={node.id}
          type="button"
          onClick={() => onNodeClick?.({}, { id: node.id })}
        >
          {node.data.canonicalName}
        </button>
      ))}
    </div>
  ),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

const EMPTY_GRAPH: KnowledgeGraphPayload = {
  nodes: [],
  edges: [],
  stats: {
    totalEntities: 0,
    totalRelationships: 0,
    explicitCount: 0,
    inferredCount: 0,
    reviewedExtractionsCount: 1,
  },
};

const POPULATED_GRAPH: KnowledgeGraphPayload = {
  nodes: [
    {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      entityType: "person",
      canonicalName: "Priya Sharma",
      description: "Lead Engineer at Acme",
      epistemicKind: "explicit_fact",
      confidence: 0.92,
      aliases: ["Priya"],
      memoryCount: 1,
      memories: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          title: "Bengaluru Hackathon",
          occurredStart: "2026-11-20T00:00:00.000Z",
        },
      ],
      sourceRefs: ["memory.description"],
      matchedFilter: true,
      createdAt: "2026-12-04T00:00:00.000Z",
      updatedAt: "2026-12-04T00:00:00.000Z",
    },
    {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      entityType: "place",
      canonicalName: "Indiranagar",
      description: "Neighborhood",
      epistemicKind: "ai_interpretation",
      confidence: 0.72,
      aliases: [],
      memoryCount: 1,
      memories: [],
      sourceRefs: ["extraction.places"],
      matchedFilter: true,
      createdAt: "2026-12-04T00:00:00.000Z",
      updatedAt: "2026-12-04T00:00:00.000Z",
    },
  ],
  edges: [
    {
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      source: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      target: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      relationshipType: "LOCATED_IN",
      epistemicKind: "explicit_fact",
      confidence: 0.9,
      sources: [
        {
          memoryId: "11111111-1111-4111-8111-111111111111",
          memoryTitle: "Bengaluru Hackathon",
          occurredStart: "2026-11-20T00:00:00.000Z",
          epistemicKind: "explicit_fact",
          confidence: 0.9,
          sourceRefs: ["memory.description"],
        },
      ],
    },
  ],
  stats: {
    totalEntities: 2,
    totalRelationships: 1,
    explicitCount: 1,
    inferredCount: 1,
    reviewedExtractionsCount: 1,
  },
};

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

describe("KnowledgeGraphWorkspace UI states", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders empty state with rebuild trigger when reviewed extractions exist", () => {
    render(<KnowledgeGraphWorkspace initialGraph={EMPTY_GRAPH} />);
    expect(
      screen.getByText(/No knowledge graph entities match yet/i),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: /Build Graph from 1 Reviewed Memory/i,
      }),
    ).toBeTruthy();
  });

  it("renders nodes, filters by entity type, and loads inspector provenance on node selection", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith("/api/graph/entities/")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            detail: {
              entity: POPULATED_GRAPH.nodes[0],
              outgoingRelationships: [
                {
                  id: "rel-1",
                  relationshipType: "LOCATED_IN",
                  epistemicKind: "explicit_fact",
                  confidence: 0.9,
                  targetEntity: {
                    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                    entityType: "place",
                    canonicalName: "Indiranagar",
                  },
                  sources: POPULATED_GRAPH.edges[0].sources,
                },
              ],
              incomingRelationships: [],
            },
          }),
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          graph: {
            ...POPULATED_GRAPH,
            nodes: [POPULATED_GRAPH.nodes[0]],
            edges: [],
          },
        }),
      };
    });

    vi.stubGlobal("fetch", fetchMock);

    render(<KnowledgeGraphWorkspace initialGraph={POPULATED_GRAPH} />);

    expect(screen.getByText("1 explicit · 1 inferred")).toBeTruthy();

    // Select node to load entity details & provenance
    fireEvent.click(screen.getByRole("button", { name: "Priya Sharma" }));

    await waitFor(() => {
      expect(screen.getByText("Lead Engineer at Acme")).toBeTruthy();
    });

    expect(screen.getByText("Explicit Fact")).toBeTruthy();
    expect(screen.getByText("92% confidence")).toBeTruthy();
    expect(screen.getByText("LOCATED_IN")).toBeTruthy();
    expect(screen.getByText("Bengaluru Hackathon")).toBeTruthy();

    // Click Person filter pill
    fireEvent.click(screen.getByRole("button", { name: "Person" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/graph?type=person",
        expect.objectContaining({ method: "GET" }),
      );
    });
  });

  it("displays schema/API error banner cleanly when initialSchemaError is provided", () => {
    render(
      <KnowledgeGraphWorkspace
        initialGraph={EMPTY_GRAPH}
        initialSchemaError="Knowledge graph schema is not yet applied."
      />,
    );

    expect(
      screen.getByText("Knowledge graph schema is not yet applied."),
    ).toBeTruthy();
  });
});
