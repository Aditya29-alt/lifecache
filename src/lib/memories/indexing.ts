import type { SupabaseClient } from "@supabase/supabase-js";
import {
  formatPgVector,
  generateBatchEmbeddings,
} from "@/lib/ai/embeddings";
import {
  GeminiConfigurationError,
  GeminiInvalidOutputError,
  GeminiProviderError,
  GeminiRateLimitError,
} from "@/lib/ai/gemini";
import {
  buildEvidenceSearchText,
  buildMemorySearchDocument,
  chunkText,
} from "@/lib/memories/chunking";
import type { Database, Json } from "@/lib/supabase/types";

export const MEMORY_INDEX_RATIONALE = "memory_semantic_index";
export const MEMORY_INDEX_KIND = "memory_index";

export type MemoryIndexStatusValue =
  | "not_indexed"
  | "pending"
  | "processing"
  | "ready"
  | "failed";

export interface MemoryIndexStatusSummary {
  memoryId: string;
  captureId: string | null;
  status: MemoryIndexStatusValue;
  error: string | null;
  chunkCount: number;
  updatedAt: string | null;
}

export interface IndexMemoryResult {
  status: "ready" | "failed" | "skipped";
  memoryId: string;
  captureId: string | null;
  indexedChunks: number;
  evidenceIndexedCount: number;
  error: string | null;
}

interface IndexableEvidenceRow {
  id: string;
  title: string | null;
  source_type: string;
  mime_type: string | null;
  raw_text: string | null;
  extracted_text: string | null;
  occurred_at: string | null;
  processing_status: string;
  excerpt: string | null;
  rationale: string | null;
}

function sanitizeIndexingErrorMessage(error: unknown): string {
  if (error instanceof GeminiConfigurationError) {
    return "Gemini embeddings are not configured on the server.";
  }
  if (error instanceof GeminiRateLimitError) {
    return "Embedding generation was rate-limited by Gemini. You can retry shortly.";
  }
  if (error instanceof GeminiInvalidOutputError) {
    return error.message;
  }
  if (error instanceof GeminiProviderError) {
    return "Gemini embedding service returned an upstream error. You can retry shortly.";
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.slice(0, 240);
  }
  return "Embedding indexing failed. You can retry indexing for this memory.";
}

async function replaceCaptureChunks(params: {
  supabase: SupabaseClient<Database>;
  userId: string;
  captureId: string;
  chunks: string[];
  vectors: number[][];
  occurredAt: string | null;
  metadata: Record<string, Json>;
}): Promise<void> {
  const { supabase, userId, captureId, chunks, vectors, occurredAt, metadata } =
    params;

  if (chunks.length > 0) {
    const rows: Database["public"]["Tables"]["evidence_chunks"]["Insert"][] =
      chunks.map((content, chunkIndex) => ({
        user_id: userId,
        capture_id: captureId,
        chunk_index: chunkIndex,
        content,
        occurred_at: occurredAt,
        embedding: formatPgVector(vectors[chunkIndex]),
        metadata,
      }));

    const { error: upsertError } = await supabase
      .from("evidence_chunks")
      .upsert(rows, { onConflict: "capture_id,chunk_index" });

    if (upsertError) {
      throw new Error(`Failed to persist search chunks: ${upsertError.message}`);
    }
  }

  // Prune any surplus chunks from a longer prior revision to prevent stale/duplicate results.
  const { error: pruneError } = await supabase
    .from("evidence_chunks")
    .delete()
    .eq("user_id", userId)
    .eq("capture_id", captureId)
    .gte("chunk_index", chunks.length);

  if (pruneError) {
    throw new Error(`Failed to prune stale search chunks: ${pruneError.message}`);
  }
}

async function findOrCreateMemoryIndexCapture(params: {
  supabase: SupabaseClient<Database>;
  userId: string;
  memoryId: string;
  title: string;
  rawText: string;
  occurredAt: string | null;
}): Promise<string> {
  const { supabase, userId, memoryId, title, rawText, occurredAt } = params;

  const { data: existingLink } = await supabase
    .from("memory_evidence")
    .select("capture_id")
    .eq("user_id", userId)
    .eq("memory_id", memoryId)
    .eq("rationale", MEMORY_INDEX_RATIONALE)
    .maybeSingle();

  if (existingLink?.capture_id) {
    await supabase
      .from("captures")
      .update({
        title,
        raw_text: rawText,
        extracted_text: rawText,
        occurred_at: occurredAt,
        processing_status: "processing",
        processing_error: null,
        metadata: {
          kind: MEMORY_INDEX_KIND,
          memory_id: memoryId,
        },
      })
      .eq("id", existingLink.capture_id)
      .eq("user_id", userId);

    return existingLink.capture_id;
  }

  const { data: createdCapture, error: createError } = await supabase
    .from("captures")
    .insert({
      user_id: userId,
      source_type: "note",
      title,
      raw_text: rawText,
      extracted_text: rawText,
      occurred_at: occurredAt,
      processing_status: "processing",
      processing_error: null,
      metadata: {
        kind: MEMORY_INDEX_KIND,
        memory_id: memoryId,
      },
    })
    .select("id")
    .single();

  if (createError || !createdCapture) {
    throw new Error(
      `Failed to create memory index capture: ${createError?.message ?? "unknown error"}`,
    );
  }

  const { error: linkError } = await supabase.from("memory_evidence").upsert(
    {
      user_id: userId,
      memory_id: memoryId,
      capture_id: createdCapture.id,
      rationale: MEMORY_INDEX_RATIONALE,
    },
    { onConflict: "memory_id,capture_id" },
  );

  if (linkError) {
    await supabase
      .from("captures")
      .delete()
      .eq("id", createdCapture.id)
      .eq("user_id", userId);
    throw new Error(`Failed to link memory index capture: ${linkError.message}`);
  }

  return createdCapture.id;
}

async function loadIndexableEvidence(params: {
  supabase: SupabaseClient<Database>;
  userId: string;
  memoryId: string;
}): Promise<IndexableEvidenceRow[]> {
  const { supabase, userId, memoryId } = params;
  const { data: links } = await supabase
    .from("memory_evidence")
    .select("capture_id, excerpt, rationale")
    .eq("user_id", userId)
    .eq("memory_id", memoryId);

  const fileLinks = (links ?? []).filter(
    (link) => link.rationale !== MEMORY_INDEX_RATIONALE,
  );
  if (fileLinks.length === 0) {
    return [];
  }

  const captureIds = Array.from(new Set(fileLinks.map((link) => link.capture_id)));
  const { data: captures } = await supabase
    .from("captures")
    .select(
      "id, title, source_type, mime_type, raw_text, extracted_text, occurred_at, processing_status",
    )
    .eq("user_id", userId)
    .in("source_type", ["image", "document"])
    .in("id", captureIds);

  if (!captures || captures.length === 0) {
    return [];
  }

  const captureMap = new Map(captures.map((item) => [item.id, item]));
  const rows: IndexableEvidenceRow[] = [];

  for (const link of fileLinks) {
    const capture = captureMap.get(link.capture_id);
    if (!capture) continue;
    rows.push({
      ...capture,
      excerpt: link.excerpt,
      rationale: link.rationale,
    });
  }

  return rows;
}

/**
 * Indexes (or re-indexes) a memory, its reviewed AI extraction (accepted/edited),
 * and any linked evidence metadata/text into `evidence_chunks`.
 * Never throws out of normal memory workflows: failures are persisted as
 * `processing_status = "failed"` on the index capture for later retry.
 */
export async function indexMemoryForSearch(
  supabase: SupabaseClient<Database>,
  userId: string,
  memoryId: string,
): Promise<IndexMemoryResult> {
  let indexCaptureId: string | null = null;

  try {
    const { data: memory, error: memoryError } = await supabase
      .from("memories")
      .select("id, user_id, title, summary, occurred_start, location, tags")
      .eq("id", memoryId)
      .eq("user_id", userId)
      .maybeSingle();

    if (memoryError || !memory) {
      return {
        status: "skipped",
        memoryId,
        captureId: null,
        indexedChunks: 0,
        evidenceIndexedCount: 0,
        error: memoryError ? "Failed to read memory for indexing." : "Memory not found.",
      };
    }

    const { data: extractionRow } = await supabase
      .from("memory_extractions")
      .select("status, review_status, extraction")
      .eq("memory_id", memoryId)
      .eq("user_id", userId)
      .maybeSingle();

    // Only include completed AI extractions once accepted or edited by the user.
    const reviewedExtraction =
      extractionRow &&
      extractionRow.status === "completed" &&
      (extractionRow.review_status === "accepted" ||
        extractionRow.review_status === "edited") &&
      extractionRow.extraction &&
      typeof extractionRow.extraction === "object" &&
      !Array.isArray(extractionRow.extraction)
        ? (extractionRow.extraction as Record<string, unknown>)
        : null;

    const evidenceItems = await loadIndexableEvidence({
      supabase,
      userId,
      memoryId,
    });

    const memorySearchDoc = buildMemorySearchDocument({
      memory,
      extraction: reviewedExtraction,
      evidence: evidenceItems,
    });

    const memoryChunks = chunkText(memorySearchDoc);
    if (memoryChunks.length === 0) {
      return {
        status: "skipped",
        memoryId,
        captureId: null,
        indexedChunks: 0,
        evidenceIndexedCount: 0,
        error: null,
      };
    }

    indexCaptureId = await findOrCreateMemoryIndexCapture({
      supabase,
      userId,
      memoryId,
      title: memory.title,
      rawText: memorySearchDoc,
      occurredAt: memory.occurred_start,
    });

    const memoryVectors = await generateBatchEmbeddings(memoryChunks, {
      taskType: "RETRIEVAL_DOCUMENT",
      title: memory.title,
    });

    await replaceCaptureChunks({
      supabase,
      userId,
      captureId: indexCaptureId,
      chunks: memoryChunks,
      vectors: memoryVectors,
      occurredAt: memory.occurred_start,
      metadata: {
        kind: MEMORY_INDEX_KIND,
        memory_id: memoryId,
      },
    });

    await supabase
      .from("captures")
      .update({
        processing_status: "ready",
        processing_error: null,
      })
      .eq("id", indexCaptureId)
      .eq("user_id", userId);

    // Best-effort index linked evidence captures without blocking memory index success.
    let evidenceIndexedCount = 0;
    for (const item of evidenceItems) {
      const evidenceDoc = buildEvidenceSearchText({
        capture: item,
        memoryTitle: memory.title,
      });
      const evidenceChunks = chunkText(evidenceDoc);
      if (evidenceChunks.length === 0) continue;

      try {
        const evidenceVectors = await generateBatchEmbeddings(evidenceChunks, {
          taskType: "RETRIEVAL_DOCUMENT",
          title: item.title ?? memory.title,
        });

        await replaceCaptureChunks({
          supabase,
          userId,
          captureId: item.id,
          chunks: evidenceChunks,
          vectors: evidenceVectors,
          occurredAt: item.occurred_at ?? memory.occurred_start,
          metadata: {
            kind: "evidence_item",
            memory_id: memoryId,
            source_type: item.source_type,
            mime_type: item.mime_type,
          },
        });

        await supabase
          .from("captures")
          .update({
            processing_status: "ready",
            processing_error: null,
          })
          .eq("id", item.id)
          .eq("user_id", userId);

        evidenceIndexedCount += 1;
      } catch (evidenceError) {
        const safeEvidenceError = sanitizeIndexingErrorMessage(evidenceError);
        await supabase
          .from("captures")
          .update({
            processing_status: "failed",
            processing_error: safeEvidenceError,
          })
          .eq("id", item.id)
          .eq("user_id", userId);
      }
    }

    return {
      status: "ready",
      memoryId,
      captureId: indexCaptureId,
      indexedChunks: memoryChunks.length,
      evidenceIndexedCount,
      error: null,
    };
  } catch (error) {
    const safeMessage = sanitizeIndexingErrorMessage(error);
    if (indexCaptureId) {
      try {
        await supabase
          .from("captures")
          .update({
            processing_status: "failed",
            processing_error: safeMessage,
          })
          .eq("id", indexCaptureId)
          .eq("user_id", userId);
      } catch {
        // Best-effort failure status persistence only.
      }
    }

    return {
      status: "failed",
      memoryId,
      captureId: indexCaptureId,
      indexedChunks: 0,
      evidenceIndexedCount: 0,
      error: safeMessage,
    };
  }
}

/**
 * Cleans up the internal `note` index capture for a deleted memory so no
 * unreferenced `captures` / `evidence_chunks` remain behind.
 */
export async function cleanupMemoryIndexCapture(
  supabase: SupabaseClient<Database>,
  userId: string,
  memoryId: string,
): Promise<void> {
  try {
    const { data: link } = await supabase
      .from("memory_evidence")
      .select("capture_id")
      .eq("user_id", userId)
      .eq("memory_id", memoryId)
      .eq("rationale", MEMORY_INDEX_RATIONALE)
      .maybeSingle();

    if (!link?.capture_id) {
      return;
    }

    await supabase
      .from("captures")
      .delete()
      .eq("id", link.capture_id)
      .eq("user_id", userId);
  } catch {
    // Non-blocking cleanup.
  }
}

/**
 * Returns the semantic indexing status for a single memory owned by `userId`.
 */
export async function getMemoryIndexStatus(
  supabase: SupabaseClient<Database>,
  userId: string,
  memoryId: string,
): Promise<MemoryIndexStatusSummary> {
  const { data: link } = await supabase
    .from("memory_evidence")
    .select("capture_id")
    .eq("user_id", userId)
    .eq("memory_id", memoryId)
    .eq("rationale", MEMORY_INDEX_RATIONALE)
    .maybeSingle();

  if (!link?.capture_id) {
    return {
      memoryId,
      captureId: null,
      status: "not_indexed",
      error: null,
      chunkCount: 0,
      updatedAt: null,
    };
  }

  const [{ data: capture }, { count }] = await Promise.all([
    supabase
      .from("captures")
      .select("id, processing_status, processing_error, updated_at")
      .eq("id", link.capture_id)
      .eq("user_id", userId)
      .maybeSingle(),
    supabase
      .from("evidence_chunks")
      .select("id", { count: "exact", head: true })
      .eq("capture_id", link.capture_id)
      .eq("user_id", userId),
  ]);

  if (!capture) {
    return {
      memoryId,
      captureId: null,
      status: "not_indexed",
      error: null,
      chunkCount: 0,
      updatedAt: null,
    };
  }

  const normalizedStatus: MemoryIndexStatusValue =
    capture.processing_status === "ready" ||
    capture.processing_status === "failed" ||
    capture.processing_status === "processing" ||
    capture.processing_status === "pending"
      ? capture.processing_status
      : "not_indexed";

  return {
    memoryId,
    captureId: capture.id,
    status: normalizedStatus,
    error: capture.processing_error,
    chunkCount: count ?? 0,
    updatedAt: capture.updated_at,
  };
}

export interface FailedMemoryIndexItem {
  memoryId: string;
  memoryTitle: string;
  error: string | null;
}

/**
 * Lists memories owned by `userId` whose semantic indexing failed so the UI
 * can offer a one-click retry workflow.
 */
export async function listFailedIndexMemories(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<FailedMemoryIndexItem[]> {
  const { data: failedCaptures } = await supabase
    .from("captures")
    .select("id, processing_error, metadata")
    .eq("user_id", userId)
    .eq("source_type", "note")
    .eq("processing_status", "failed");

  if (!failedCaptures || failedCaptures.length === 0) {
    return [];
  }

  const captureIds = failedCaptures.map((item) => item.id);
  const { data: links } = await supabase
    .from("memory_evidence")
    .select("memory_id, capture_id")
    .eq("user_id", userId)
    .eq("rationale", MEMORY_INDEX_RATIONALE)
    .in("capture_id", captureIds);

  if (!links || links.length === 0) {
    return [];
  }

  const memoryIds = Array.from(new Set(links.map((link) => link.memory_id)));
  const { data: memories } = await supabase
    .from("memories")
    .select("id, title")
    .eq("user_id", userId)
    .in("id", memoryIds);

  const memoryTitleMap = new Map(
    (memories ?? []).map((memory) => [memory.id, memory.title]),
  );
  const errorMap = new Map(
    failedCaptures.map((capture) => [capture.id, capture.processing_error]),
  );

  return links
    .map((link) => ({
      memoryId: link.memory_id,
      memoryTitle: memoryTitleMap.get(link.memory_id) ?? "Untitled memory",
      error: errorMap.get(link.capture_id) ?? null,
    }))
    .filter((item, index, list) =>
      list.findIndex((other) => other.memoryId === item.memoryId) === index,
    );
}
