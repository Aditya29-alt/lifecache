import { z } from "zod";

export const epistemicKindSchema = z.enum([
  "explicit_fact",
  "ai_interpretation",
]);

export type EpistemicKind = z.infer<typeof epistemicKindSchema>;

const sourceRefSchema = z.string().trim().min(1).max(240);

const nullableShortText = z
  .string()
  .trim()
  .max(240)
  .nullable()
  .transform((val) => (val && val.length > 0 ? val : null));

export const extractedPersonSchema = z.object({
  name: z.string().trim().min(1, "Person name is required.").max(160),
  role: nullableShortText,
  kind: epistemicKindSchema,
  sourceRefs: z.array(sourceRefSchema).default([]),
});

export const extractedPlaceSchema = z.object({
  name: z.string().trim().min(1, "Place name is required.").max(200),
  placeType: nullableShortText,
  kind: epistemicKindSchema,
  sourceRefs: z.array(sourceRefSchema).default([]),
});

export const extractedEventSchema = z.object({
  title: z.string().trim().min(1, "Event title is required.").max(200),
  description: z
    .string()
    .trim()
    .max(1000)
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null)),
  timeReference: nullableShortText,
  kind: epistemicKindSchema,
  sourceRefs: z.array(sourceRefSchema).default([]),
});

export const datePrecisionSchema = z.enum([
  "exact_day",
  "month",
  "year",
  "relative",
  "unknown",
]);

export const extractedDateSchema = z.object({
  rawText: z.string().trim().min(1, "Date reference text is required.").max(200),
  normalizedDate: z
    .string()
    .trim()
    .max(64)
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null)),
  precision: datePrecisionSchema,
  kind: epistemicKindSchema,
  sourceRefs: z.array(sourceRefSchema).default([]),
});

export const extractedFactSchema = z.object({
  statement: z.string().trim().min(1, "Fact statement is required.").max(1000),
  kind: epistemicKindSchema,
  confidence: z.number().min(0).max(1).nullable(),
  sourceRefs: z.array(sourceRefSchema).default([]),
});

export const extractedRelationshipSchema = z.object({
  subject: z.string().trim().min(1, "Subject is required.").max(160),
  predicate: z.string().trim().min(1, "Predicate is required.").max(120),
  object: z.string().trim().min(1, "Object is required.").max(160),
  kind: epistemicKindSchema,
  sourceRefs: z.array(sourceRefSchema).default([]),
});

export const memoryExtractionPayloadSchema = z.object({
  summary: z.string().trim().min(1, "Summary is required.").max(2000),
  context: z
    .string()
    .trim()
    .max(2000)
    .nullable()
    .transform((val) => (val && val.length > 0 ? val : null)),
  people: z.array(extractedPersonSchema).max(50).default([]),
  places: z.array(extractedPlaceSchema).max(50).default([]),
  events: z.array(extractedEventSchema).max(50).default([]),
  dates: z.array(extractedDateSchema).max(50).default([]),
  facts: z.array(extractedFactSchema).max(80).default([]),
  relationships: z.array(extractedRelationshipSchema).max(60).default([]),
  topics: z.array(z.string().trim().min(1).max(100)).max(30).default([]),
  tags: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
});

export type MemoryExtractionPayload = z.infer<
  typeof memoryExtractionPayloadSchema
>;

export const reviewExtractionInputSchema = z.object({
  extraction: memoryExtractionPayloadSchema,
  reviewStatus: z.enum(["accepted", "edited"]),
  applyToMemory: z
    .object({
      updateTags: z.boolean().optional(),
      updateLocation: z.boolean().optional(),
      updateSummary: z.boolean().optional(),
    })
    .optional(),
});

export type ReviewExtractionInput = z.infer<typeof reviewExtractionInputSchema>;
