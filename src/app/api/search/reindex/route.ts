import { NextResponse } from "next/server";
import {
  indexMemoryForSearch,
  listFailedIndexMemories,
  MEMORY_INDEX_RATIONALE,
} from "@/lib/memories/indexing";
import { createClient } from "@/lib/supabase/server";

const MAX_REINDEX_BATCH = 15;

/**
 * Indexes unindexed memories or retries failed embedding jobs for the
 * authenticated user so older memories become searchable without manual SQL.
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

  const [failedList, { data: memories }, { data: indexedLinks }] =
    await Promise.all([
      listFailedIndexMemories(supabase, user.id),
      supabase
        .from("memories")
        .select("id")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(50),
      supabase
        .from("memory_evidence")
        .select("memory_id")
        .eq("user_id", user.id)
        .eq("rationale", MEMORY_INDEX_RATIONALE),
    ]);

  const indexedMemoryIds = new Set(
    (indexedLinks ?? []).map((link) => link.memory_id),
  );
  const targetIds = new Set<string>(failedList.map((item) => item.memoryId));

  for (const memory of memories ?? []) {
    if (!indexedMemoryIds.has(memory.id)) {
      targetIds.add(memory.id);
    }
    if (targetIds.size >= MAX_REINDEX_BATCH) {
      break;
    }
  }

  const queue = Array.from(targetIds).slice(0, MAX_REINDEX_BATCH);
  let succeeded = 0;
  let failed = 0;

  for (const memoryId of queue) {
    const result = await indexMemoryForSearch(supabase, user.id, memoryId);
    if (result.status === "ready") {
      succeeded += 1;
    } else if (result.status === "failed") {
      failed += 1;
    }
  }

  return NextResponse.json(
    {
      processed: queue.length,
      succeeded,
      failed,
    },
    { status: 200 },
  );
}
