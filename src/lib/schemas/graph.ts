import { z } from "zod";

export const KG_ENTITY_TYPES = [
  "person",
  "place",
  "event",
  "organization",
  "topic",
  "fact",
] as const;

export const kgEntityTypeSchema = z.enum(KG_ENTITY_TYPES);

export const KG_RELATIONSHIP_TYPES = [
  "KNOWS",
  "ATTENDED",
  "WORKED_AT",
  "LOCATED_IN",
  "PARTICIPATED_IN",
  "RELATED_TO",
  "MENTIONED_WITH",
  "OCCURRED_AT",
] as const;

export const entityIdSchema = z
  .string()
  .trim()
  .uuid("Entity ID must be a valid UUID.");

export const graphQuerySchema = z.object({
  type: kgEntityTypeSchema.optional(),
  q: z
    .string()
    .trim()
    .max(200, "Search query must be at most 200 characters.")
    .optional(),
});

export const updateEntitySchema = z
  .object({
    canonicalName: z
      .string()
      .trim()
      .min(1, "Entity name cannot be empty.")
      .max(200, "Entity name must be at most 200 characters.")
      .optional(),
    entityType: kgEntityTypeSchema.optional(),
    description: z
      .string()
      .trim()
      .max(500, "Description must be at most 500 characters.")
      .nullable()
      .optional(),
    aliases: z
      .array(
        z
          .string()
          .trim()
          .min(1, "Alias cannot be empty.")
          .max(160, "Alias must be at most 160 characters."),
      )
      .max(25, "At most 25 aliases are supported per entity.")
      .optional(),
  })
  .refine(
    (data) =>
      data.canonicalName !== undefined ||
      data.entityType !== undefined ||
      data.description !== undefined ||
      data.aliases !== undefined,
    { message: "Provide at least one field to update." },
  );

export type UpdateEntityInput = z.infer<typeof updateEntitySchema>;

export const entityDisambiguationDecisionSchema = z.object({
  matchedEntityId: z.string().uuid().nullable(),
  confidence: z.number().min(0).max(1),
  reason: z.string().trim().max(300),
});
