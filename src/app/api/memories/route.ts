import { NextResponse, type NextRequest } from "next/server";
import { indexMemoryForSearch } from "@/lib/memories/indexing";
import {
  listUserMemories,
  MEMORY_SELECT_COLUMNS,
} from "@/lib/memories/queries";
import {
  createMemorySchema,
  listMemoriesQuerySchema,
} from "@/lib/schemas/memory";
import { createClient } from "@/lib/supabase/server";

/**
 * Lists paginated memories belonging only to the authenticated Supabase user.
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

  const { searchParams } = request.nextUrl;
  const parsedQuery = listMemoriesQuerySchema.safeParse({
    page: searchParams.get("page") ?? undefined,
    limit: searchParams.get("limit") ?? undefined,
  });

  if (!parsedQuery.success) {
    return NextResponse.json(
      {
        error:
          parsedQuery.error.issues[0]?.message ?? "Invalid query parameters.",
      },
      { status: 400 },
    );
  }

  try {
    const result = await listUserMemories(supabase, user.id, parsedQuery.data);
    return NextResponse.json(result, { status: 200 });
  } catch {
    return NextResponse.json(
      { error: "Failed to load memories. Please try again." },
      { status: 500 },
    );
  }
}

/**
 * Creates a new memory record scoped to the authenticated Supabase user.
 */
export async function POST(request: Request) {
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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  const parsed = createMemorySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid memory payload.",
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 400 },
    );
  }

  const { title, description, occurredAt } = parsed.data;

  const { data: memory, error: insertError } = await supabase
    .from("memories")
    .insert({
      user_id: user.id,
      title,
      summary: description,
      occurred_start: occurredAt,
    })
    .select(MEMORY_SELECT_COLUMNS)
    .single();

  if (insertError) {
    return NextResponse.json(
      { error: "Failed to save memory. Please try again." },
      { status: 500 },
    );
  }

  if (memory?.id) {
    try {
      await indexMemoryForSearch(supabase, user.id, memory.id);
    } catch {
      // Never block memory creation when embedding generation is unavailable.
    }
  }

  return NextResponse.json({ memory }, { status: 201 });
}
