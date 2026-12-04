import { NextResponse, type NextRequest } from "next/server";
import {
  getUserKnowledgeGraph,
  isMissingGraphSchemaError,
} from "@/lib/graph/queries";
import { graphQuerySchema } from "@/lib/schemas/graph";
import { createClient } from "@/lib/supabase/server";

/**
 * Returns the authenticated user's knowledge graph with optional entity-type
 * filtering, text search, and connected memory references.
 */
export async function GET(request: NextRequest) {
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

  const rawType = request.nextUrl.searchParams.get("type") ?? undefined;
  const rawQuery = request.nextUrl.searchParams.get("q") ?? undefined;

  const parsed = graphQuerySchema.safeParse({
    type: rawType && rawType.trim().length > 0 ? rawType : undefined,
    q: rawQuery,
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid knowledge graph filter.",
      },
      { status: 400 },
    );
  }

  try {
    const graph = await getUserKnowledgeGraph(supabase, user.id, parsed.data);
    return NextResponse.json({ graph }, { status: 200 });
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

    console.error("[LifeCache][Graph] GET /api/graph failed", {
      message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
    });
    return NextResponse.json(
      { error: "Failed to load knowledge graph." },
      { status: 500 },
    );
  }
}
