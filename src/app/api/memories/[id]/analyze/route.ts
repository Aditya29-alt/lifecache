import { NextResponse, type NextRequest } from "next/server";
import { analyzeMemoryWithGemini } from "@/lib/ai/extract-memory";
import {
  GeminiConfigurationError,
  GeminiInvalidOutputError,
  GeminiRateLimitError,
  getGeminiServerClient,
} from "@/lib/ai/gemini";
import { syncMemoryToKnowledgeGraph } from "@/lib/graph/builder";
import { indexMemoryForSearch } from "@/lib/memories/indexing";
import {
  isMissingExtractionsTableError,
  loadMemoryEvidenceForAnalysis,
  mapExtractionRow,
} from "@/lib/memories/analysis";
import {
  getUserMemoryById,
  MEMORY_SELECT_COLUMNS,
} from "@/lib/memories/queries";
import { reviewExtractionInputSchema } from "@/lib/schemas/extraction";
import { memoryIdSchema } from "@/lib/schemas/memory";
import { createClient } from "@/lib/supabase/server";
import type { Database, Json, MemoryExtractionRow } from "@/lib/supabase/types";

interface RouteParamsContext {
  params: Promise<{ id: string }>;
}

type AuthorizedAnalyzeResult =
  | { ok: false; errorResponse: NextResponse }
  | {
      ok: true;
      supabase: Awaited<ReturnType<typeof createClient>>;
      user: { id: string };
      memory: NonNullable<Awaited<ReturnType<typeof getUserMemoryById>>>;
    };

async function authorizeMemoryAnalysis(
  context: RouteParamsContext,
): Promise<AuthorizedAnalyzeResult> {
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

  let memory: Awaited<ReturnType<typeof getUserMemoryById>>;
  try {
    memory = await getUserMemoryById(supabase, user.id, parsedId.data);
  } catch {
    return {
      ok: false,
      errorResponse: NextResponse.json(
        { error: "Failed to verify memory ownership." },
        { status: 500 },
      ),
    };
  }

  if (!memory) {
    return {
      ok: false,
      errorResponse: NextResponse.json(
        { error: "Memory not found." },
        { status: 404 },
      ),
    };
  }

  return { ok: true, supabase, user, memory };
}

function mapGeminiErrorToStatus(error: Error): number {
  if (error instanceof GeminiConfigurationError) {
    return 503;
  }
  if (error instanceof GeminiRateLimitError) {
    return 429;
  }
  if (error instanceof GeminiInvalidOutputError) {
    return 502;
  }
  return 502;
}

/**
 * Analyzes an owned memory (and available evidence) using Google Gemini on the server,
 * validates the structured JSON output, and upserts the single extraction record.
 */
export async function POST(
  _request: NextRequest,
  context: RouteParamsContext,
) {
  const auth = await authorizeMemoryAnalysis(context);
  if (!auth.ok) {
    return auth.errorResponse;
  }

  try {
    getGeminiServerClient();
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Gemini AI is not configured on the server.";
    return NextResponse.json({ error: message }, { status: 503 });
  }

  const { error: startError } = await auth.supabase
    .from("memory_extractions")
    .upsert(
      {
        user_id: auth.user.id,
        memory_id: auth.memory.id,
        status: "processing",
        error_message: null,
      },
      { onConflict: "memory_id" },
    );

  if (startError) {
    if (isMissingExtractionsTableError(startError)) {
      return NextResponse.json(
        {
          error:
            "AI extraction schema is not yet applied. Run migration 0004_memory_extractions.sql in Supabase.",
        },
        { status: 503 },
      );
    }
    return NextResponse.json(
      { error: "Failed to initialize memory analysis record." },
      { status: 500 },
    );
  }

  const evidence = await loadMemoryEvidenceForAnalysis(
    auth.supabase,
    auth.user.id,
    auth.memory.id,
  );

  try {
    const result = await analyzeMemoryWithGemini({
      memoryId: auth.memory.id,
      title: auth.memory.title,
      description: auth.memory.summary,
      occurredAt: auth.memory.occurred_start,
      location: auth.memory.location,
      tags: auth.memory.tags,
      evidence,
    });

    const analyzedAt = new Date().toISOString();

    const { data: savedRow, error: saveError } = await auth.supabase
      .from("memory_extractions")
      .upsert(
        {
          user_id: auth.user.id,
          memory_id: auth.memory.id,
          status: "completed",
          review_status: "pending_review",
          model: result.model,
          extraction: result.extraction as unknown as Json,
          error_message: null,
          analyzed_at: analyzedAt,
          reviewed_at: null,
        },
        { onConflict: "memory_id" },
      )
      .select(
        "id, user_id, memory_id, status, review_status, model, extraction, error_message, analyzed_at, reviewed_at, created_at, updated_at",
      )
      .single();

    if (saveError || !savedRow) {
      return NextResponse.json(
        { error: "Failed to save AI extraction results." },
        { status: 500 },
      );
    }

    try {
      await syncMemoryToKnowledgeGraph(
        auth.supabase,
        auth.user.id,
        auth.memory.id,
      );
    } catch {
      // Never block re-analysis response; unreviewed reset removes stale graph contributions.
    }

    return NextResponse.json(
      { analysis: mapExtractionRow(savedRow as MemoryExtractionRow) },
      { status: 200 },
    );
  } catch (err) {
    const errorObj =
      err instanceof Error
        ? err
        : new Error("Gemini analysis failed unexpectedly.");
    const status = mapGeminiErrorToStatus(errorObj);

    await auth.supabase
      .from("memory_extractions")
      .upsert(
        {
          user_id: auth.user.id,
          memory_id: auth.memory.id,
          status: "failed",
          error_message: errorObj.message,
        },
        { onConflict: "memory_id" },
      );

    return NextResponse.json({ error: errorObj.message }, { status });
  }
}

/**
 * Saves user-reviewed or corrected AI extraction data and optionally applies
 * reviewed tags, primary location, or summary onto the parent memory record.
 */
export async function PATCH(
  request: NextRequest,
  context: RouteParamsContext,
) {
  const auth = await authorizeMemoryAnalysis(context);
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

  const parsed = reviewExtractionInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid extraction review data.",
      },
      { status: 400 },
    );
  }

  const reviewedAt = new Date().toISOString();
  const { extraction, reviewStatus, applyToMemory } = parsed.data;

  const { data: updatedExtraction, error: updateError } = await auth.supabase
    .from("memory_extractions")
    .update({
      status: "completed",
      review_status: reviewStatus,
      extraction: extraction as unknown as Json,
      error_message: null,
      reviewed_at: reviewedAt,
    })
    .eq("memory_id", auth.memory.id)
    .eq("user_id", auth.user.id)
    .select(
      "id, user_id, memory_id, status, review_status, model, extraction, error_message, analyzed_at, reviewed_at, created_at, updated_at",
    )
    .maybeSingle();

  if (updateError) {
    if (isMissingExtractionsTableError(updateError)) {
      return NextResponse.json(
        {
          error:
            "AI extraction schema is not yet applied. Run migration 0004_memory_extractions.sql in Supabase.",
        },
        { status: 503 },
      );
    }
    return NextResponse.json(
      { error: "Failed to save reviewed extraction." },
      { status: 500 },
    );
  }

  if (!updatedExtraction) {
    return NextResponse.json(
      { error: "No analysis record exists for this memory yet." },
      { status: 404 },
    );
  }

  let updatedMemory = auth.memory;
  if (
    applyToMemory &&
    (applyToMemory.updateTags ||
      applyToMemory.updateLocation ||
      applyToMemory.updateSummary)
  ) {
    const memoryUpdates: Database["public"]["Tables"]["memories"]["Update"] = {};
    if (applyToMemory.updateTags) {
      memoryUpdates.tags = extraction.tags;
    }
    if (applyToMemory.updateLocation) {
      memoryUpdates.location = extraction.places[0]?.name ?? null;
    }
    if (applyToMemory.updateSummary) {
      memoryUpdates.summary = extraction.summary;
    }

    const { data: memData, error: memError } = await auth.supabase
      .from("memories")
      .update(memoryUpdates)
      .eq("id", auth.memory.id)
      .eq("user_id", auth.user.id)
      .select(MEMORY_SELECT_COLUMNS)
      .maybeSingle();

    if (memError) {
      return NextResponse.json(
        { error: "Saved extraction review, but failed to update memory." },
        { status: 500 },
      );
    }

    if (memData) {
      updatedMemory = memData;
    }
  }

  try {
    await indexMemoryForSearch(auth.supabase, auth.user.id, auth.memory.id);
  } catch {
    // Never block extraction review saves when embedding generation fails.
  }

  try {
    await syncMemoryToKnowledgeGraph(
      auth.supabase,
      auth.user.id,
      auth.memory.id,
    );
  } catch {
    // Never block extraction review saves when graph sync fails.
  }

  return NextResponse.json(
    {
      analysis: mapExtractionRow(updatedExtraction as MemoryExtractionRow),
      memory: updatedMemory,
    },
    { status: 200 },
  );
}
