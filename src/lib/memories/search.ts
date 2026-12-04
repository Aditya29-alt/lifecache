import type { SupabaseClient } from "@supabase/supabase-js";
import { formatPgVector, generateTextEmbedding } from "@/lib/ai/embeddings";
import { buildMatchedSnippet } from "@/lib/memories/chunking";
import type { Database } from "@/lib/supabase/types";

export interface SemanticSearchMatchedEvidence {
  evidenceId: string;
  captureId: string;
  title: string;
  sourceType: string;
  excerpt: string | null;
  rationale: string | null;
  snippet: string;
}

export interface SemanticSearchResultItem {
  memoryId: string;
  title: string;
  summary: string | null;
  occurredStart: string | null;
  location: string | null;
  tags: string[];
  matchSource: "memory" | "evidence";
  matchedSnippet: string;
  matchedTerms: string[];
  semanticScore: number;
  lexicalScore: number;
  combinedScore: number;
  matchedEvidence: SemanticSearchMatchedEvidence[];
  matchingChunkCount: number;
}

export interface SemanticSearchResponse {
  query: string;
  total: number;
  results: SemanticSearchResultItem[];
}

/**
 * Runs hybrid pgvector + PostgreSQL full-text search via `search_evidence_chunks`
 * and enriches matches with user-owned parent memories and evidence references.
 * Raw private Storage paths are never returned.
 */
export async function searchMemoriesSemantic(params: {
  supabase: SupabaseClient<Database>;
  userId: string;
  query: string;
  limit: number;
  startDate?: string;
  endDate?: string;
}): Promise<SemanticSearchResponse> {
  const { supabase, userId, query, limit, startDate, endDate } = params;

  const queryEmbedding = await generateTextEmbedding(query, {
    taskType: "RETRIEVAL_QUERY",
  });
  const formattedVector = formatPgVector(queryEmbedding);

  const { data: rpcRows, error: rpcError } = await supabase.rpc(
    "search_evidence_chunks",
    {
      query_embedding: formattedVector,
      query_text: query,
      match_count: Math.min(30, Math.max(limit * 2, 12)),
      start_date: startDate ? `${startDate}T00:00:00.000Z` : null,
      end_date: endDate ? `${endDate}T23:59:59.999Z` : null,
      similarity_threshold: 0.18,
    },
  );

  if (rpcError) {
    throw new Error(`Semantic search query failed: ${rpcError.message}`);
  }

  const hits = rpcRows ?? [];
  if (hits.length === 0) {
    return {
      query,
      total: 0,
      results: [],
    };
  }

  const captureIds = Array.from(new Set(hits.map((row) => row.capture_id)));
  const { data: links, error: linksError } = await supabase
    .from("memory_evidence")
    .select("id, memory_id, capture_id, excerpt, rationale")
    .eq("user_id", userId)
    .in("capture_id", captureIds);

  if (linksError) {
    throw new Error("Failed to resolve matched memories.");
  }

  const resolvedLinks = links ?? [];
  if (resolvedLinks.length === 0) {
    return {
      query,
      total: 0,
      results: [],
    };
  }

  const memoryIds = Array.from(
    new Set(resolvedLinks.map((link) => link.memory_id)),
  );
  const { data: memories, error: memoriesError } = await supabase
    .from("memories")
    .select("id, title, summary, occurred_start, location, tags")
    .eq("user_id", userId)
    .in("id", memoryIds);

  if (memoriesError) {
    throw new Error("Failed to load matched memory details.");
  }

  const memoryMap = new Map((memories ?? []).map((memory) => [memory.id, memory]));
  const linksByCapture = new Map<
    string,
    Array<(typeof resolvedLinks)[number]>
  >();

  for (const link of resolvedLinks) {
    const existing = linksByCapture.get(link.capture_id) ?? [];
    existing.push(link);
    linksByCapture.set(link.capture_id, existing);
  }

  const groupedByMemory = new Map<string, SemanticSearchResultItem>();

  for (const hit of hits) {
    const captureLinks = linksByCapture.get(hit.capture_id) ?? [];
    for (const link of captureLinks) {
      const memory = memoryMap.get(link.memory_id);
      if (!memory) continue;

      const isEvidenceHit = hit.source_type !== "note";
      const { snippet, matchedTerms } = buildMatchedSnippet(hit.content, query);

      const evidenceRef: SemanticSearchMatchedEvidence | null = isEvidenceHit
        ? {
            evidenceId: link.id,
            captureId: hit.capture_id,
            title: hit.capture_title ?? "Attached evidence",
            sourceType: hit.source_type,
            excerpt: link.excerpt,
            rationale: link.rationale,
            snippet,
          }
        : null;

      const existing = groupedByMemory.get(memory.id);
      if (!existing) {
        groupedByMemory.set(memory.id, {
          memoryId: memory.id,
          title: memory.title,
          summary: memory.summary,
          occurredStart: memory.occurred_start,
          location: memory.location,
          tags: Array.isArray(memory.tags) ? memory.tags : [],
          matchSource: isEvidenceHit ? "evidence" : "memory",
          matchedSnippet: snippet,
          matchedTerms,
          semanticScore: Number(hit.semantic_score ?? 0),
          lexicalScore: Number(hit.lexical_score ?? 0),
          combinedScore: Number(hit.combined_score ?? 0),
          matchedEvidence: evidenceRef ? [evidenceRef] : [],
          matchingChunkCount: 1,
        });
      } else {
        existing.matchingChunkCount += 1;
        if (Number(hit.combined_score ?? 0) > existing.combinedScore) {
          existing.combinedScore = Number(hit.combined_score ?? 0);
          existing.semanticScore = Number(hit.semantic_score ?? 0);
          existing.lexicalScore = Number(hit.lexical_score ?? 0);
          existing.matchedSnippet = snippet;
          existing.matchedTerms = matchedTerms;
          existing.matchSource = isEvidenceHit ? "evidence" : "memory";
        }
        if (
          evidenceRef &&
          !existing.matchedEvidence.some(
            (ev) => ev.captureId === evidenceRef.captureId,
          )
        ) {
          existing.matchedEvidence.push(evidenceRef);
        }
      }
    }
  }

  const ranked = Array.from(groupedByMemory.values())
    .sort((a, b) => b.combinedScore - a.combinedScore)
    .slice(0, limit);

  return {
    query,
    total: ranked.length,
    results: ranked,
  };
}
