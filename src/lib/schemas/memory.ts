import { z } from "zod";

const ISO_DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Normalizes an optional user-supplied date string to an ISO-8601 UTC timestamp,
 * or returns `null` when the date is unknown/blank. Never invents a fallback date.
 */
export function normalizeOptionalDate(
  value: string | null | undefined,
): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }

  if (ISO_DATE_ONLY_REGEX.test(trimmed)) {
    const [yearStr, monthStr, dayStr] = trimmed.split("-");
    const year = Number(yearStr);
    const month = Number(monthStr);
    const day = Number(dayStr);

    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day
    ) {
      throw new Error("Invalid calendar date.");
    }

    return parsed.toISOString();
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error("Invalid date format.");
  }

  return parsed.toISOString();
}

const memoryTitleSchema = z
  .string()
  .trim()
  .min(1, "Title is required.")
  .max(200, "Title must be 200 characters or fewer.");

const memoryDescriptionSchema = z
  .string()
  .trim()
  .min(1, "Description is required.")
  .max(10000, "Description must be 10,000 characters or fewer.");

const optionalMemoryDateSchema = z
  .string()
  .nullable()
  .optional()
  .transform((value, ctx) => {
    try {
      return normalizeOptionalDate(value);
    } catch (err) {
      ctx.addIssue({
        code: "custom",
        message: err instanceof Error ? err.message : "Invalid date provided.",
      });
      return z.NEVER;
    }
  });

const updateMemoryDateSchema = z
  .string()
  .nullable()
  .optional()
  .transform((value, ctx) => {
    if (value === undefined) {
      return undefined;
    }
    try {
      return normalizeOptionalDate(value);
    } catch (err) {
      ctx.addIssue({
        code: "custom",
        message: err instanceof Error ? err.message : "Invalid date provided.",
      });
      return z.NEVER;
    }
  });

export const memoryIdSchema = z.string().uuid("Invalid memory ID.");

export const createMemorySchema = z.object({
  title: memoryTitleSchema,
  description: memoryDescriptionSchema,
  occurredAt: optionalMemoryDateSchema,
});

export const updateMemorySchema = z
  .object({
    title: memoryTitleSchema.optional(),
    description: memoryDescriptionSchema.optional(),
    occurredAt: updateMemoryDateSchema,
  })
  .refine(
    (data) =>
      data.title !== undefined ||
      data.description !== undefined ||
      data.occurredAt !== undefined,
    {
      message: "At least one field must be provided to update.",
    },
  );

export type CreateMemoryInput = z.input<typeof createMemorySchema>;
export type ParsedCreateMemory = z.output<typeof createMemorySchema>;
export type UpdateMemoryInput = z.input<typeof updateMemorySchema>;
export type ParsedUpdateMemory = z.output<typeof updateMemorySchema>;

export const listMemoriesQuerySchema = z.object({
  page: z.coerce
    .number()
    .int("Page must be a whole number.")
    .min(1, "Page must be at least 1.")
    .default(1),
  limit: z.coerce
    .number()
    .int("Limit must be a whole number.")
    .min(1, "Limit must be at least 1.")
    .max(50, "Limit must be 50 or fewer.")
    .default(20),
});

export type ListMemoriesQuery = z.output<typeof listMemoriesQuerySchema>;
