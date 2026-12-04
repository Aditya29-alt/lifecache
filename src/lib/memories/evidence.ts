import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CAPTURES_BUCKET,
  EVIDENCE_SIGNED_URL_TTL_SECONDS,
} from "@/lib/schemas/evidence";
import type {
  Capture,
  CaptureSourceType,
  Database,
  MemoryEvidence,
} from "@/lib/supabase/types";

export interface MemoryEvidenceItem {
  evidenceId: string;
  captureId: string;
  memoryId: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  sourceType: CaptureSourceType;
  signedUrl: string | null;
  fileAvailable: boolean;
  excerpt: string | null;
  rationale: string | null;
  createdAt: string;
}

export interface UserCaptureSummary {
  captureId: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  sourceType: CaptureSourceType;
  createdAt: string;
}

/**
 * Generates short-lived signed URLs for private Storage object keys.
 * Returns a map from `storagePath` to `signedUrl` (or `null` when missing/unavailable).
 */
export async function signCapturePaths(
  supabase: SupabaseClient<Database>,
  storagePaths: string[],
): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>();
  const uniquePaths = Array.from(
    new Set(storagePaths.filter((p) => p.length > 0)),
  );

  if (uniquePaths.length === 0) {
    return result;
  }

  const { data, error } = await supabase.storage
    .from(CAPTURES_BUCKET)
    .createSignedUrls(uniquePaths, EVIDENCE_SIGNED_URL_TTL_SECONDS);

  if (error || !data) {
    for (const path of uniquePaths) {
      result.set(path, null);
    }
    return result;
  }

  for (const item of data) {
    if (item.path) {
      result.set(item.path, item.error ? null : item.signedUrl);
    }
  }

  return result;
}

function mapJoinedEvidence(
  links: Pick<
    MemoryEvidence,
    "id" | "memory_id" | "capture_id" | "excerpt" | "rationale" | "created_at"
  >[],
  captureMap: Map<
    string,
    Pick<
      Capture,
      | "id"
      | "title"
      | "mime_type"
      | "file_size_bytes"
      | "source_type"
      | "storage_path"
      | "created_at"
    >
  >,
  signedUrlMap: Map<string, string | null>,
): MemoryEvidenceItem[] {
  const items: MemoryEvidenceItem[] = [];

  for (const link of links) {
    const capture = captureMap.get(link.capture_id);
    if (!capture) {
      continue;
    }

    const fallbackName =
      capture.storage_path?.split("/").pop() ?? "evidence-file";
    const signedUrl = capture.storage_path
      ? (signedUrlMap.get(capture.storage_path) ?? null)
      : null;

    items.push({
      evidenceId: link.id,
      captureId: capture.id,
      memoryId: link.memory_id,
      fileName: capture.title ?? fallbackName,
      mimeType: capture.mime_type ?? "application/octet-stream",
      fileSizeBytes: capture.file_size_bytes ?? 0,
      sourceType: capture.source_type,
      signedUrl,
      fileAvailable: Boolean(signedUrl),
      excerpt: link.excerpt,
      rationale: link.rationale,
      createdAt: link.created_at,
    });
  }

  return items;
}

/**
 * Fetches all linked evidence items for a single memory owned by `userId`,
 * hydrated with short-lived private Storage signed URLs without exposing raw Storage paths.
 */
export async function listMemoryEvidenceWithUrls(
  supabase: SupabaseClient<Database>,
  userId: string,
  memoryId: string,
): Promise<MemoryEvidenceItem[]> {
  const map = await listEvidenceMapForMemories(supabase, userId, [memoryId]);
  return map.get(memoryId) ?? [];
}

/**
 * Batch-loads linked evidence + signed URLs for multiple memory IDs owned by `userId`.
 */
export async function listEvidenceMapForMemories(
  supabase: SupabaseClient<Database>,
  userId: string,
  memoryIds: string[],
): Promise<Map<string, MemoryEvidenceItem[]>> {
  const byMemory = new Map<string, MemoryEvidenceItem[]>();
  const uniqueMemoryIds = Array.from(new Set(memoryIds));
  if (uniqueMemoryIds.length === 0) {
    return byMemory;
  }

  const { data: links, error: linksError } = await supabase
    .from("memory_evidence")
    .select("id, memory_id, capture_id, excerpt, rationale, created_at")
    .eq("user_id", userId)
    .in("memory_id", uniqueMemoryIds)
    .order("created_at", { ascending: true });

  if (linksError) {
    throw new Error(linksError.message);
  }

  if (!links || links.length === 0) {
    return byMemory;
  }

  const visibleLinks = links.filter(
    (link) => link.rationale !== "memory_semantic_index",
  );
  if (visibleLinks.length === 0) {
    return byMemory;
  }

  const captureIds = Array.from(new Set(visibleLinks.map((l) => l.capture_id)));
  const { data: captures, error: capturesError } = await supabase
    .from("captures")
    .select(
      "id, title, mime_type, file_size_bytes, source_type, storage_path, created_at",
    )
    .eq("user_id", userId)
    .in("id", captureIds);

  if (capturesError) {
    throw new Error(capturesError.message);
  }

  const fileCaptures = (captures ?? []).filter(
    (c) => c.source_type === "image" || c.source_type === "document",
  );
  const captureMap = new Map(fileCaptures.map((c) => [c.id, c]));
  const storagePaths = fileCaptures
    .map((c) => c.storage_path)
    .filter((p): p is string => typeof p === "string" && p.length > 0);

  const signedUrlMap = await signCapturePaths(supabase, storagePaths);
  const items = mapJoinedEvidence(visibleLinks, captureMap, signedUrlMap);

  for (const item of items) {
    const existing = byMemory.get(item.memoryId) ?? [];
    existing.push(item);
    byMemory.set(item.memoryId, existing);
  }

  return byMemory;
}

/**
 * Lists uploaded image/document captures belonging strictly to `userId`
 * without exposing raw private Storage paths.
 */
export async function listUserFileCaptures(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<UserCaptureSummary[]> {
  const { data, error } = await supabase
    .from("captures")
    .select("id, title, mime_type, file_size_bytes, source_type, created_at")
    .eq("user_id", userId)
    .in("source_type", ["image", "document"])
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []).map((row) => ({
    captureId: row.id,
    fileName: row.title ?? "evidence-file",
    mimeType: row.mime_type ?? "application/octet-stream",
    fileSizeBytes: row.file_size_bytes ?? 0,
    sourceType: row.source_type,
    createdAt: row.created_at,
  }));
}
