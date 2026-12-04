import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { KnowledgeGraphWorkspace } from "@/components/graph/knowledge-graph-workspace";
import { Card, CardContent } from "@/components/ui/card";
import {
  getUserKnowledgeGraph,
  isMissingGraphSchemaError,
  type KnowledgeGraphPayload,
} from "@/lib/graph/queries";
import { createClient } from "@/lib/supabase/server";

const EMPTY_GRAPH: KnowledgeGraphPayload = {
  nodes: [],
  edges: [],
  stats: {
    totalEntities: 0,
    totalRelationships: 0,
    explicitCount: 0,
    inferredCount: 0,
    reviewedExtractionsCount: 0,
  },
};

async function GraphWorkspaceLoader() {
  await connection();

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login?next=/graph");
  }

  let initialGraph = EMPTY_GRAPH;
  let initialSchemaError: string | null = null;

  try {
    initialGraph = await getUserKnowledgeGraph(supabase, user.id);
  } catch (error) {
    if (
      isMissingGraphSchemaError(
        error as { code?: string | null; message?: string | null },
      )
    ) {
      initialSchemaError =
        "Knowledge graph schema is not yet applied. Run migration 0005_knowledge_graph.sql.";
    } else {
      initialSchemaError = "Failed to load your knowledge graph.";
    }
  }

  return (
    <KnowledgeGraphWorkspace
      initialGraph={initialGraph}
      initialSchemaError={initialSchemaError}
    />
  );
}

function GraphFallback() {
  return (
    <Card>
      <CardContent className="py-12 text-center text-sm text-muted-foreground">
        Loading knowledge graph workspace…
      </CardContent>
    </Card>
  );
}

export default function GraphPage() {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          Knowledge Graph
        </h1>
        <p className="text-sm text-muted-foreground">
          Explore people, places, events, organizations, topics, and verified
          facts distilled from your reviewed memory extractions.
        </p>
      </div>

      <Suspense fallback={<GraphFallback />}>
        <GraphWorkspaceLoader />
      </Suspense>
    </div>
  );
}
