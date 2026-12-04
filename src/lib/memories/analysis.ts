import type { SupabaseClient } from "@supabase/supabase-js";
import type { MemoryEvidencePromptContext } from "@/lib/ai/extract-memory";
import { CAPTURES_BUCKET } from "@/lib/schemas/evidence";
import {
  memoryExtractionPayloadSchema,
  type MemoryExtractionPayload,
} from "@/lib/schemas/extraction";
import type {
  Database,
  ExtractionReviewStatus,
  ExtractionStatus,
  MemoryExtractionRow,
} from "@/lib/supabase/types";

const MAX_INLINE_EVIDENCE_BYTES = 10 * 1024 * 1024;

export interface MemoryAnalysisRecord {
  id: string;
  memoryId: string;
  status: ExtractionStatus;
  reviewStatus: ExtractionReviewStatus;
  model: string | null;
  extraction: MemoryExtractionPayload | null;
  errorMessage: string | null;
  analyzedAt: string | null;
  reviewedAt: string | null;
  updatedAt: string;
}

export function isMissingExtractionsTableError(error: {
  code?: string | null;
  message?: string | null;
} | null): boolean {
  if (!error) {
    return false;
  }
  return (
    error.code === "PGRST205" ||
    error.code === "42P01" ||
    (error.message ?? "").includes("memory_extractions")
  );
}

export function mapExtractionRow(
  row: MemoryExtractionRow,
): MemoryAnalysisRecord {
  const parsed = row.extraction
    ? memoryExtractionPayloadSchema.safeParse(row.extraction)
    : null;

  return {
    id: row.id,
    memoryId: row.memory_id,
    status: row.status,
    reviewStatus: row.review_status,
    model: row.model,
    extraction: parsed && parsed.success ? parsed.data : null,
    errorMessage: row.error_message,
    analyzedAt: row.analyzed_at,
    reviewedAt: row.reviewed_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Fetches the single persisted AI extraction record for a memory owned by `userId`.
 */
export async function getUserMemoryExtraction(
  supabase: SupabaseClient<Database>,
  userId: string,
  memoryId: string,
): Promise<{ analysis: MemoryAnalysisRecord | null; schemaReady: boolean }> {
  const { data, error } = await supabase
    .from("memory_extractions")
    .select(
      "id, user_id, memory_id, status, review_status, model, extraction, error_message, analyzed_at, reviewed_at, created_at, updated_at",
    )
    .eq("memory_id", memoryId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    if (isMissingExtractionsTableError(error)) {
      return { analysis: null, schemaReady: false };
    }
    throw new Error(error.message);
  }

  return {
    analysis: data ? mapExtractionRow(data as MemoryExtractionRow) : null,
    schemaReady: true,
  };
}

/**
 * Loads linked evidence metadata (and best-effort inline binary payloads when available)
 * for Gemini analysis. Never fails if Storage objects are missing or unreachable.
 */
export async function loadMemoryEvidenceForAnalysis(
  supabase: SupabaseClient<Database>,
  userId: string,
  memoryId: string,
): Promise<MemoryEvidencePromptContext[]> {
  const { data: links, error: linksError } = await supabase
    .from("memory_evidence")
    .select("id, capture_id, excerpt, rationale")
    .eq("memory_id", memoryId)
    .eq("user_id", userId)
    .order("created_at", { ascending: true });

  if (linksError || !links || links.length === 0) {
    return [];
  }

  const captureIds = Array.from(new Set(links.map((l) => l.capture_id)));
  const { data: captures, error: capturesError } = await supabase
    .from("captures")
    .select("id, title, mime_type, file_size_bytes, source_type, storage_path")
    .eq("user_id", userId)
    .in("id", captureIds);

  if (capturesError || !captures) {
    return [];
  }

  const captureMap = new Map(captures.map((c) => [c.id, c]));
  const results: MemoryEvidencePromptContext[] = [];

  for (const link of links) {
    const capture = captureMap.get(link.capture_id);
    if (!capture) {
      continue;
    }

    const fileName =
      capture.title ?? capture.storage_path?.split("/").pop() ?? "attachment";
    const mimeType = capture.mime_type ?? "application/octet-stream";
    const fileSizeBytes = capture.file_size_bytes ?? 0;

    let fileBinary: MemoryEvidencePromptContext["fileBinary"] = null;

    if (
      capture.storage_path &&
      capture.storage_path.startsWith(`${userId}/`) &&
      fileSizeBytes > 0 &&
      fileSizeBytes <= MAX_INLINE_EVIDENCE_BYTES &&
      (mimeType.startsWith("image/") || mimeType === "application/pdf")
    ) {
      try {
        const { data: blob, error: downloadError } = await supabase.storage
          .from(CAPTURES_BUCKET)
          .download(capture.storage_path);

        if (!downloadError && blob) {
          const bytes = Buffer.from(await blob.arrayBuffer());
          if (bytes.byteLength > 0 && bytes.byteLength <= MAX_INLINE_EVIDENCE_BYTES) {
            fileBinary = {
              mimeType,
              base64Data: bytes.toString("base64"),
            };
          }
        }
      } catch {
        // Storage unavailability must never block text-based memory analysis.
        fileBinary = null;
      }
    }

    results.push({
      captureId: capture.id,
      fileName,
      mimeType,
      sourceType: capture.source_type,
      fileSizeBytes,
      excerpt: link.excerpt,
      rationale: link.rationale,
      fileBinary,
    });
  }

  return results;
}
