const DEFAULT_MAX_CHUNK_CHARS = 900;
const DEFAULT_CHUNK_OVERLAP = 120;
const MAX_CHUNKS_PER_DOCUMENT = 24;

export interface MemorySearchInput {
  title: string;
  summary: string | null;
  occurred_start?: string | null;
  location?: string | null;
  tags?: string[] | null;
}

export interface EvidenceSearchInput {
  title: string | null;
  source_type: string;
  mime_type: string | null;
  raw_text?: string | null;
  extracted_text?: string | null;
  excerpt?: string | null;
  rationale?: string | null;
}

function collectReadableStrings(value: unknown, bucket: string[], depth = 0): void {
  if (depth > 4 || value === null || value === undefined) {
    return;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length > 0) {
      bucket.push(trimmed);
    }
    return;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    bucket.push(String(value));
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectReadableStrings(item, bucket, depth + 1);
    }
    return;
  }
  if (typeof value === "object") {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (nested === null || nested === undefined) continue;
      if (typeof nested === "string" || typeof nested === "number") {
        const str = String(nested).trim();
        if (str.length > 0) {
          bucket.push(`${key}: ${str}`);
        }
      } else {
        collectReadableStrings(nested, bucket, depth + 1);
      }
    }
  }
}

function formatExtractionSection(label: string, value: unknown): string | null {
  const parts: string[] = [];
  collectReadableStrings(value, parts);
  if (parts.length === 0) return null;
  return `${label}: ${parts.join("; ")}`;
}

/**
 * Builds structured searchable text from a memory, its AI extraction (when available),
 * and brief metadata about its attached evidence. Unknown/null dates are preserved
 * as omitted rather than synthesized.
 */
export function buildMemorySearchDocument(params: {
  memory: MemorySearchInput;
  extraction?: Record<string, unknown> | null;
  evidence?: EvidenceSearchInput[];
}): string {
  const { memory, extraction, evidence = [] } = params;
  const sections: string[] = [];

  sections.push(`Memory Title: ${memory.title.trim()}`);

  if (memory.summary && memory.summary.trim().length > 0) {
    sections.push(`Description: ${memory.summary.trim()}`);
  }

  if (memory.occurred_start && memory.occurred_start.trim().length > 0) {
    sections.push(`Date: ${memory.occurred_start.trim()}`);
  }

  if (memory.location && memory.location.trim().length > 0) {
    sections.push(`Location: ${memory.location.trim()}`);
  }

  if (Array.isArray(memory.tags) && memory.tags.length > 0) {
    const cleanTags = memory.tags.map((tag) => tag.trim()).filter(Boolean);
    if (cleanTags.length > 0) {
      sections.push(`Tags: ${cleanTags.join(", ")}`);
    }
  }

  if (extraction) {
    const extractionFields: Array<[string, string]> = [
      ["summary", "AI Summary"],
      ["context", "AI Context"],
      ["facts", "Important Facts"],
      ["people", "People"],
      ["places", "Places"],
      ["events", "Events"],
      ["dates", "Mentioned Dates"],
      ["relationships", "Relationships"],
      ["topics", "Topics"],
      ["tags", "AI Tags"],
    ];

    for (const [key, label] of extractionFields) {
      const formatted = formatExtractionSection(label, extraction[key]);
      if (formatted) {
        sections.push(formatted);
      }
    }
  }

  if (evidence.length > 0) {
    const evidenceLines = evidence
      .map((item) => {
        const parts: string[] = [];
        if (item.title && item.title.trim()) parts.push(item.title.trim());
        parts.push(`type=${item.source_type}`);
        if (item.mime_type) parts.push(`mime=${item.mime_type}`);
        if (item.rationale && item.rationale.trim()) parts.push(item.rationale.trim());
        if (item.excerpt && item.excerpt.trim()) parts.push(item.excerpt.trim());
        return parts.join(" | ");
      })
      .filter(Boolean);

    if (evidenceLines.length > 0) {
      sections.push(`Attached Evidence: ${evidenceLines.join(" ; ")}`);
    }
  }

  return sections.join("\n\n");
}

/**
 * Builds searchable text for an evidence capture from available text and safe metadata.
 * Unsupported binary files or captures without extracted text still index their title,
 * MIME type, source type, and user-provided rationale/excerpt gracefully.
 */
export function buildEvidenceSearchText(params: {
  capture: EvidenceSearchInput;
  memoryTitle?: string | null;
}): string {
  const { capture, memoryTitle } = params;
  const parts: string[] = [];

  if (capture.title && capture.title.trim()) {
    parts.push(`Evidence: ${capture.title.trim()}`);
  } else {
    parts.push(`Evidence Type: ${capture.source_type}`);
  }

  if (memoryTitle && memoryTitle.trim()) {
    parts.push(`Linked Memory: ${memoryTitle.trim()}`);
  }

  parts.push(
    capture.mime_type
      ? `File Format: ${capture.source_type} (${capture.mime_type})`
      : `File Format: ${capture.source_type}`,
  );

  if (capture.rationale && capture.rationale.trim()) {
    parts.push(`Link Note: ${capture.rationale.trim()}`);
  }

  if (capture.excerpt && capture.excerpt.trim()) {
    parts.push(`Excerpt: ${capture.excerpt.trim()}`);
  }

  if (capture.extracted_text && capture.extracted_text.trim()) {
    parts.push(`Extracted Content:\n${capture.extracted_text.trim()}`);
  } else if (capture.raw_text && capture.raw_text.trim()) {
    parts.push(`Text Content:\n${capture.raw_text.trim()}`);
  }

  return parts.join("\n\n");
}

/**
 * Splits a document into deterministic overlapping chunks bounded for embedding calls.
 */
export function chunkText(
  text: string,
  options: { maxChars?: number; overlap?: number; maxChunks?: number } = {},
): string[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return [];
  }

  const maxChars = Math.max(200, options.maxChars ?? DEFAULT_MAX_CHUNK_CHARS);
  const overlap = Math.min(
    Math.max(0, options.overlap ?? DEFAULT_CHUNK_OVERLAP),
    Math.floor(maxChars / 2),
  );
  const maxChunks = Math.max(1, options.maxChunks ?? MAX_CHUNKS_PER_DOCUMENT);

  if (normalized.length <= maxChars) {
    return [normalized];
  }

  const chunks: string[] = [];
  let cursor = 0;

  while (cursor < normalized.length && chunks.length < maxChunks) {
    let end = Math.min(normalized.length, cursor + maxChars);

    if (end < normalized.length) {
      const windowSlice = normalized.slice(cursor, end);
      const breakCandidates = [
        windowSlice.lastIndexOf("\n\n"),
        windowSlice.lastIndexOf("\n"),
        windowSlice.lastIndexOf(". "),
        windowSlice.lastIndexOf(" "),
      ];
      const bestBreak = breakCandidates.find((idx) => idx >= Math.floor(maxChars * 0.55));
      if (bestBreak !== undefined) {
        end = cursor + bestBreak + 1;
      }
    }

    const piece = normalized.slice(cursor, end).trim();
    if (piece.length > 0) {
      chunks.push(piece);
    }

    if (end >= normalized.length) {
      break;
    }

    const nextCursor = Math.max(cursor + 1, end - overlap);
    cursor = nextCursor;
  }

  return chunks;
}

/**
 * Extracts query tokens suitable for client/server highlight rendering.
 */
export function extractQueryKeywords(query: string): string[] {
  const seen = new Set<string>();
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2);

  for (const token of tokens) {
    seen.add(token);
  }
  return Array.from(seen).slice(0, 10);
}

/**
 * Produces a concise matched excerpt centered around the first keyword hit.
 */
export function buildMatchedSnippet(
  content: string,
  query: string,
  maxLength = 260,
): { snippet: string; matchedTerms: string[] } {
  const clean = content.replace(/\s+/g, " ").trim();
  const keywords = extractQueryKeywords(query);
  const lower = clean.toLowerCase();
  const matchedTerms = keywords.filter((term) => lower.includes(term));

  if (clean.length <= maxLength) {
    return { snippet: clean, matchedTerms };
  }

  let firstHit = -1;
  for (const term of matchedTerms) {
    const idx = lower.indexOf(term);
    if (idx !== -1 && (firstHit === -1 || idx < firstHit)) {
      firstHit = idx;
    }
  }

  if (firstHit === -1) {
    return { snippet: `${clean.slice(0, maxLength - 1).trimEnd()}…`, matchedTerms };
  }

  const start = Math.max(0, firstHit - Math.floor(maxLength * 0.3));
  const end = Math.min(clean.length, start + maxLength);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < clean.length ? "…" : "";

  return {
    snippet: `${prefix}${clean.slice(start, end).trim()}${suffix}`,
    matchedTerms,
  };
}
