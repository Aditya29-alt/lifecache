import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Memory } from "@/lib/supabase/types";

export const MEMORY_SELECT_COLUMNS =
  "id, user_id, title, summary, occurred_start, occurred_end, location, tags, confidence_score, metadata, created_at, updated_at" as const;

export interface MemoryPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

export interface ListUserMemoriesResult {
  memories: Memory[];
  pagination: MemoryPagination;
}

/**
 * Fetches paginated memories scoped strictly to `userId` (alongside PostgreSQL RLS).
 * Ordered newest `occurred_start` first, with undated memories (`occurred_start IS NULL`)
 * ordered after dated memories by `created_at` descending.
 */
export async function listUserMemories(
  supabase: SupabaseClient<Database>,
  userId: string,
  options: { page?: number; limit?: number } = {},
): Promise<ListUserMemoriesResult> {
  const page = Math.max(1, options.page ?? 1);
  const limit = Math.min(50, Math.max(1, options.limit ?? 20));
  const from = (page - 1) * limit;
  const to = from + limit - 1;

  const { data, error, count } = await supabase
    .from("memories")
    .select(MEMORY_SELECT_COLUMNS, { count: "exact" })
    .eq("user_id", userId)
    .order("occurred_start", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .range(from, to);

  if (error) {
    throw new Error(error.message);
  }

  const memories = (data ?? []) as Memory[];
  const total = count ?? memories.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  return {
    memories,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasMore: page < totalPages,
    },
  };
}

/**
 * Fetches a single memory by ID scoped strictly to `userId` (alongside RLS).
 * Returns `null` if the memory does not exist or belongs to another user.
 */
export async function getUserMemoryById(
  supabase: SupabaseClient<Database>,
  userId: string,
  memoryId: string,
): Promise<Memory | null> {
  const { data, error } = await supabase
    .from("memories")
    .select(MEMORY_SELECT_COLUMNS)
    .eq("id", memoryId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return (data as Memory | null) ?? null;
}

/**
 * Separates memories into chronological dated entries (`occurred_start` present)
 * and undated entries (`occurred_start` null), preserving query ordering.
 */
export function partitionMemoriesByDate(memories: Memory[]): {
  dated: Memory[];
  undated: Memory[];
} {
  const dated: Memory[] = [];
  const undated: Memory[] = [];

  for (const memory of memories) {
    if (memory.occurred_start) {
      dated.push(memory);
    } else {
      undated.push(memory);
    }
  }

  return { dated, undated };
}

/** Formats a memory's optional event date in UTC without inventing missing dates. */
export function formatMemoryEventDate(isoString: string | null): string | null {
  if (!isoString) {
    return null;
  }

  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

/** Formats a record creation timestamp for display. */
export function formatMemoryCreatedAt(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }

  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(date);
}
