import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { MemorySearchPanel } from "@/components/search/memory-search-panel";
import { Card, CardContent } from "@/components/ui/card";
import {
  listFailedIndexMemories,
  MEMORY_INDEX_RATIONALE,
} from "@/lib/memories/indexing";
import { createClient } from "@/lib/supabase/server";

async function AskSearchWorkspace() {
  await connection();

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login?next=/ask");
  }

  const [memoriesCountResult, indexedLinksResult, failedIndexes] =
    await Promise.all([
      supabase
        .from("memories")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user.id),
      supabase
        .from("memory_evidence")
        .select("memory_id")
        .eq("user_id", user.id)
        .eq("rationale", MEMORY_INDEX_RATIONALE),
      listFailedIndexMemories(supabase, user.id),
    ]);

  const totalMemoryCount = memoriesCountResult.count ?? 0;
  const indexedMemoryIds = new Set(
    (indexedLinksResult.data ?? []).map((row) => row.memory_id),
  );

  return (
    <MemorySearchPanel
      initialIndexedCount={indexedMemoryIds.size}
      totalMemoryCount={totalMemoryCount}
      initialFailedIndexes={failedIndexes}
    />
  );
}

function AskSearchFallback() {
  return (
    <Card>
      <CardContent className="py-10 text-center text-sm text-muted-foreground">
        Loading semantic memory search…
      </CardContent>
    </Card>
  );
}

export default function AskPage() {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          Semantic Search
        </h1>
        <p className="text-sm text-muted-foreground">
          Query your timeline and supporting evidence in natural language using
          Gemini embeddings and PostgreSQL hybrid ranking.
        </p>
      </div>

      <Suspense fallback={<AskSearchFallback />}>
        <AskSearchWorkspace />
      </Suspense>
    </div>
  );
}
