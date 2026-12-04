import { NextResponse, type NextRequest } from "next/server";
import {
  cleanupMemoryFromKnowledgeGraph,
  syncMemoryToKnowledgeGraph,
} from "@/lib/graph/builder";
import {
  cleanupMemoryIndexCapture,
  indexMemoryForSearch,
} from "@/lib/memories/indexing";
import { MEMORY_SELECT_COLUMNS } from "@/lib/memories/queries";
import { memoryIdSchema, updateMemorySchema } from "@/lib/schemas/memory";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";

interface RouteParamsContext {
  params: Promise<{ id: string }>;
}

type AuthorizedMemoryResult =
  | {
      ok: false;
      errorResponse: NextResponse;
    }
  | {
      ok: true;
      supabase: Awaited<ReturnType<typeof createClient>>;
      user: { id: string };
      memoryId: string;
    };

async function authorizeMemoryRequest(
  context: RouteParamsContext,
): Promise<AuthorizedMemoryResult> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      ok: false,
      errorResponse: NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      ),
    };
  }

  const { id } = await context.params;
  const parsedId = memoryIdSchema.safeParse(id);
  if (!parsedId.success) {
    return {
      ok: false,
      errorResponse: NextResponse.json(
        { error: parsedId.error.issues[0]?.message ?? "Invalid memory ID." },
        { status: 400 },
      ),
    };
  }

  return { ok: true, supabase, user, memoryId: parsedId.data };
}

/**
 * Updates an existing memory owned by the authenticated Supabase user.
 */
export async function PATCH(request: NextRequest, context: RouteParamsContext) {
  const auth = await authorizeMemoryRequest(context);
  if (!auth.ok) {
    return auth.errorResponse;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  const parsedBody = updateMemorySchema.safeParse(body);
  if (!parsedBody.success) {
    return NextResponse.json(
      {
        error:
          parsedBody.error.issues[0]?.message ?? "Invalid update payload.",
        issues: parsedBody.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 400 },
    );
  }

  const updates: Database["public"]["Tables"]["memories"]["Update"] = {};
  if (parsedBody.data.title !== undefined) {
    updates.title = parsedBody.data.title;
  }
  if (parsedBody.data.description !== undefined) {
    updates.summary = parsedBody.data.description;
  }
  if (parsedBody.data.occurredAt !== undefined) {
    updates.occurred_start = parsedBody.data.occurredAt;
  }

  const { data: memory, error: updateError } = await auth.supabase
    .from("memories")
    .update(updates)
    .eq("id", auth.memoryId)
    .eq("user_id", auth.user.id)
    .select(MEMORY_SELECT_COLUMNS)
    .maybeSingle();

  if (updateError) {
    return NextResponse.json(
      { error: "Failed to update memory. Please try again." },
      { status: 500 },
    );
  }

  if (!memory) {
    return NextResponse.json({ error: "Memory not found." }, { status: 404 });
  }

  try {
    await indexMemoryForSearch(auth.supabase, auth.user.id, memory.id);
  } catch {
    // Never block memory updates when embedding generation is unavailable.
  }

  try {
    await syncMemoryToKnowledgeGraph(auth.supabase, auth.user.id, memory.id);
  } catch {
    // Never block memory updates when knowledge graph sync is unavailable.
  }

  return NextResponse.json({ memory }, { status: 200 });
}

/**
 * Deletes an existing memory owned by the authenticated Supabase user.
 */
export async function DELETE(
  _request: NextRequest,
  context: RouteParamsContext,
) {
  const auth = await authorizeMemoryRequest(context);
  if (!auth.ok) {
    return auth.errorResponse;
  }

  try {
    await cleanupMemoryIndexCapture(auth.supabase, auth.user.id, auth.memoryId);
  } catch {
    // Non-blocking cleanup before deletion.
  }

  const { data: deleted, error: deleteError } = await auth.supabase
    .from("memories")
    .delete()
    .eq("id", auth.memoryId)
    .eq("user_id", auth.user.id)
    .select("id")
    .maybeSingle();

  if (deleteError) {
    return NextResponse.json(
      { error: "Failed to delete memory. Please try again." },
      { status: 500 },
    );
  }

  if (!deleted) {
    return NextResponse.json({ error: "Memory not found." }, { status: 404 });
  }

  try {
    await cleanupMemoryFromKnowledgeGraph(
      auth.supabase,
      auth.user.id,
      deleted.id,
    );
  } catch {
    // Non-blocking orphan relationship/entity recalculation after memory deletion.
  }

  return NextResponse.json({ deletedId: deleted.id }, { status: 200 });
}
