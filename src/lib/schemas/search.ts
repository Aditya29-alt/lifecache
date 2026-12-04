import { z } from "zod";

const ISO_DATE_FILTER_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const MAX_SEARCH_QUERY_LENGTH = 500;
export const DEFAULT_SEARCH_MATCH_COUNT = 12;
export const MAX_SEARCH_MATCH_COUNT = 30;

export const searchQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .min(1, "Enter a search query to search your memories.")
    .max(
      MAX_SEARCH_QUERY_LENGTH,
      `Search query must be at most ${MAX_SEARCH_QUERY_LENGTH} characters.`,
    ),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_SEARCH_MATCH_COUNT)
    .default(DEFAULT_SEARCH_MATCH_COUNT),
  startDate: z
    .string()
    .trim()
    .regex(ISO_DATE_FILTER_REGEX, "Start date must be in YYYY-MM-DD format.")
    .optional(),
  endDate: z
    .string()
    .trim()
    .regex(ISO_DATE_FILTER_REGEX, "End date must be in YYYY-MM-DD format.")
    .optional(),
});

export type SearchQueryInput = z.infer<typeof searchQuerySchema>;
