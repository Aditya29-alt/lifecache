import { NextResponse, type NextRequest } from "next/server";
import {
  getMemoryIndexStatus,
  indexMemoryForSearch,
} from "@/lib/memories/indexing";
import { getUserMemoryById } from "@/lib/memories/queries";
import { memoryIdSchema } from "@/lib/schemas/memory";
import { createClient } from "@/lib/supabase/server";

interface RouteParamsContext {
  params: Promise<{ id: string }>;
}

async function authorizeMemoryEmbedding(context: RouteParamsContext) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      ),
    };
  }

  const { id } = await context.params;
  const parsedId = memoryIdSchema.safeParse(id);
  if (!parsedId.success) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: parsedId.error.issues[0]?.message ?? "Invalid memory ID." },
        { status: 400 },
      ),
    };
  }

  const memory = await getUserMemoryById(supabase, user.id, parsedId.data);
  if (!memory) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: "Memory not found." }, { status: 404 }),
    };
  }

  return { ok: true as const, supabase, user, memory };
}

/**
 * Returns semantic indexing status for an owned memory.
 */
export async function GET(
  _request: NextRequest,
  context: RouteParamsContext,
) {
  const auth = await authorizeMemoryEmbedding(context);
  if (!auth.ok) {
    return auth.response;
  }

  const status = await getMemoryIndexStatus(
    auth.supabase,
    auth.user.id,
    auth.memory.id,
  );
  return NextResponse.json({ indexStatus: status }, { status: 200 });
}

/**
 * Generates or retries semantic search embeddings for an owned memory and its evidence.
 */
export async function POST(
  _request: NextRequest,
  context: RouteParamsContext,
) {
  const auth = await authorizeMemoryEmbedding(context);
  if (!auth.ok) {
    return auth.response;
  }

  const result = await indexMemoryForSearch(
    auth.supabase,
    auth.user.id,
    auth.memory.id,
  );
  const indexStatus = await getMemoryIndexStatus(
    auth.supabase,
    auth.user.id,
    auth.memory.id,
  );

  if (result.status === "failed") {
    return NextResponse.json(
      {
        error: result.error ?? "Failed to generate embeddings for this memory.",
        result,
        indexStatus,
      },
      { status: 502 },
    );
  }

  return NextResponse.json({ result, indexStatus }, { status: 200 });
}
