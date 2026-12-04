import { NextResponse } from "next/server";
import { rebuildKnowledgeGraphForUser } from "@/lib/graph/builder";
import {
  getUserKnowledgeGraph,
  isMissingGraphSchemaError,
} from "@/lib/graph/queries";
import { createClient } from "@/lib/supabase/server";

/**
 * Rebuilds or synchronizes the authenticated user's knowledge graph from
 * accepted/edited AI extractions, returning summary counts and updated graph data.
 */
export async function POST() {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401 },
    );
  }

  try {
    const summary = await rebuildKnowledgeGraphForUser(supabase, user.id);
    const graph = await getUserKnowledgeGraph(supabase, user.id);
    return NextResponse.json({ summary, graph }, { status: 200 });
  } catch (error) {
    if (
      isMissingGraphSchemaError(
        error as { code?: string | null; message?: string | null },
      )
    ) {
      return NextResponse.json(
        {
          error:
            "Knowledge graph schema is not yet applied. Run migration 0005_knowledge_graph.sql.",
        },
        { status: 503 },
      );
    }

    console.error("[LifeCache][Graph] POST /api/graph/rebuild failed", {
      message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
    });
    return NextResponse.json(
      { error: "Failed to rebuild knowledge graph." },
      { status: 500 },
    );
  }
}
