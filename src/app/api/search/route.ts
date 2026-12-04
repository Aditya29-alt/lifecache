import { NextResponse, type NextRequest } from "next/server";
import {
  GeminiConfigurationError,
  GeminiInvalidOutputError,
  GeminiProviderError,
  GeminiRateLimitError,
} from "@/lib/ai/gemini";
import { searchMemoriesSemantic } from "@/lib/memories/search";
import { searchQuerySchema } from "@/lib/schemas/search";
import { createClient } from "@/lib/supabase/server";

/**
 * Authenticated hybrid semantic + lexical search across the caller's own
 * memories, reviewed extractions, and linked evidence chunks.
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

  const rawParams = {
    q: request.nextUrl.searchParams.get("q") ?? "",
    limit: request.nextUrl.searchParams.get("limit") ?? undefined,
    startDate: request.nextUrl.searchParams.get("startDate") ?? undefined,
    endDate: request.nextUrl.searchParams.get("endDate") ?? undefined,
  };

  const parsed = searchQuerySchema.safeParse(rawParams);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid search query parameters.",
      },
      { status: 400 },
    );
  }

  if (
    parsed.data.startDate &&
    parsed.data.endDate &&
    parsed.data.startDate > parsed.data.endDate
  ) {
    return NextResponse.json(
      { error: "Start date cannot be later than end date." },
      { status: 400 },
    );
  }

  try {
    const response = await searchMemoriesSemantic({
      supabase,
      userId: user.id,
      query: parsed.data.q,
      limit: parsed.data.limit,
      startDate: parsed.data.startDate,
      endDate: parsed.data.endDate,
    });

    return NextResponse.json(response, { status: 200 });
  } catch (error) {
    if (error instanceof GeminiConfigurationError) {
      return NextResponse.json(
        { error: "Semantic search is not configured on this server." },
        { status: 503 },
      );
    }
    if (error instanceof GeminiRateLimitError) {
      return NextResponse.json(
        {
          error:
            "Gemini embedding service is temporarily rate-limited. Please try again shortly.",
        },
        { status: 429 },
      );
    }
    if (
      error instanceof GeminiInvalidOutputError ||
      error instanceof GeminiProviderError
    ) {
      return NextResponse.json(
        {
          error:
            "Gemini embedding service returned an invalid response. Please try again.",
        },
        { status: 502 },
      );
    }

    return NextResponse.json(
      { error: "Failed to run semantic search. Please try again." },
      { status: 500 },
    );
  }
}
