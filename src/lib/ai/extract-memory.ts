import { z } from "zod";
import {
  classifyGeminiError,
  GeminiInvalidOutputError,
  getGeminiServerClient,
} from "@/lib/ai/gemini";
import {
  memoryExtractionPayloadSchema,
  type MemoryExtractionPayload,
} from "@/lib/schemas/extraction";

export interface MemoryEvidencePromptContext {
  captureId: string;
  fileName: string;
  mimeType: string;
  sourceType: string;
  fileSizeBytes: number;
  excerpt: string | null;
  rationale: string | null;
  fileBinary?: {
    mimeType: string;
    base64Data: string;
  } | null;
}

export interface AnalyzeMemoryInput {
  memoryId: string;
  title: string;
  description: string;
  occurredAt: string | null;
  location: string | null;
  tags: string[];
  evidence: MemoryEvidencePromptContext[];
}

export interface AnalyzeMemoryOutput {
  model: string;
  extraction: MemoryExtractionPayload;
}

const GEMINI_ALLOWED_SCHEMA_KEYS = new Set([
  "$id",
  "$defs",
  "$ref",
  "$anchor",
  "type",
  "format",
  "title",
  "description",
  "enum",
  "items",
  "prefixItems",
  "minItems",
  "maxItems",
  "minimum",
  "maximum",
  "anyOf",
  "oneOf",
  "properties",
  "additionalProperties",
  "required",
]);

function sanitizeJsonSchemaForGemini(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(sanitizeJsonSchemaForGemini);
  }
  if (typeof node !== "object" || node === null) {
    return node;
  }

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (!GEMINI_ALLOWED_SCHEMA_KEYS.has(key)) {
      continue;
    }
    if (key === "properties" && typeof value === "object" && value !== null) {
      const cleanedProps: Record<string, unknown> = {};
      for (const [propKey, propSchema] of Object.entries(value)) {
        cleanedProps[propKey] = sanitizeJsonSchemaForGemini(propSchema);
      }
      out.properties = cleanedProps;
    } else if (key === "$defs" && typeof value === "object" && value !== null) {
      const cleanedDefs: Record<string, unknown> = {};
      for (const [defKey, defSchema] of Object.entries(value)) {
        cleanedDefs[defKey] = sanitizeJsonSchemaForGemini(defSchema);
      }
      out.$defs = cleanedDefs;
    } else {
      out[key] = sanitizeJsonSchemaForGemini(value);
    }
  }
  return out;
}

const EXTRACTION_RESPONSE_JSON_SCHEMA = sanitizeJsonSchemaForGemini(
  z.toJSONSchema(memoryExtractionPayloadSchema, { io: "input" }),
);

const EXTRACTION_SYSTEM_INSTRUCTION = `You are the LifeCache Personal Memory Extraction Engine.
Your task is to analyze a user's saved memory and any attached evidence metadata/files, and extract structured JSON matching the provided schema.

Strict extraction rules:
1. NEVER invent or hallucinate missing details, names, roles, locations, dates, or events.
2. Preserve the original meaning and tone of the user's memory.
3. Use null for unknown roles, unknown place types, unknown context, or unknown/ambiguous normalized dates.
4. Distinguish directly stated evidence from reasonable contextual inference using "kind":
   - "explicit_fact": directly stated in the memory text or directly observed in attached evidence.
   - "ai_interpretation": an inferred connection, categorization, or contextual observation.
5. For every extracted person, place, event, date, fact, and relationship, include "sourceRefs" pointing to where it came from:
   - "memory.title", "memory.description", "memory.date", "memory.location", or "evidence:<captureId>:<fileName>".
6. Keep tags concise, lowercase slugs or short phrases without leading "#".
7. If evidence files are unavailable or empty, rely solely on the saved memory text and available metadata without fabricating file contents.`;

export function buildMemoryExtractionPrompt(input: AnalyzeMemoryInput): string {
  const evidenceLines =
    input.evidence.length === 0
      ? ["None attached."]
      : input.evidence.map((item, idx) => {
          const binaryState = item.fileBinary
            ? "binary file attached in prompt"
            : "binary file unavailable (use metadata and memory text only)";
          return [
            `${idx + 1}. Ref: evidence:${item.captureId}:${item.fileName}`,
            `   Type: ${item.sourceType} (${item.mimeType}), Size: ${item.fileSizeBytes} bytes, Content: ${binaryState}`,
            item.excerpt ? `   Excerpt: ${item.excerpt}` : null,
            item.rationale ? `   Rationale: ${item.rationale}` : null,
          ]
            .filter(Boolean)
            .join("\n");
        });

  return [
    `Memory ID: ${input.memoryId}`,
    `[memory.title]: ${input.title}`,
    `[memory.date]: ${input.occurredAt ?? "UNKNOWN (do not invent a date)"}`,
    `[memory.location]: ${input.location ?? "UNKNOWN"}`,
    `[memory.tags]: ${input.tags.length > 0 ? input.tags.join(", ") : "None"}`,
    `[memory.description]:\n${input.description}`,
    "",
    "Linked Evidence Metadata:",
    ...evidenceLines,
  ].join("\n");
}

/**
 * Runs structured extraction on a memory (and any readable evidence attachments)
 * using the server-side Google Gen AI SDK and validates the result against Zod.
 */
export async function analyzeMemoryWithGemini(
  input: AnalyzeMemoryInput,
): Promise<AnalyzeMemoryOutput> {
  const { ai, generationModel } = getGeminiServerClient();

  const parts: Array<
    | { text: string }
    | { inlineData: { mimeType: string; data: string } }
  > = [{ text: buildMemoryExtractionPrompt(input) }];

  for (const item of input.evidence) {
    if (item.fileBinary) {
      parts.push({
        inlineData: {
          mimeType: item.fileBinary.mimeType,
          data: item.fileBinary.base64Data,
        },
      });
    }
  }

  let rawText: string | undefined;
  try {
    const response = await ai.models.generateContent({
      model: generationModel,
      contents: [{ role: "user", parts }],
      config: {
        systemInstruction: EXTRACTION_SYSTEM_INSTRUCTION,
        temperature: 0.1,
        responseMimeType: "application/json",
        responseJsonSchema: EXTRACTION_RESPONSE_JSON_SCHEMA,
      },
    });
    rawText = response.text;
  } catch (error) {
    throw classifyGeminiError(error);
  }

  if (!rawText || rawText.trim().length === 0) {
    throw new GeminiInvalidOutputError(
      "Gemini returned an empty extraction response.",
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    throw new GeminiInvalidOutputError(
      "Gemini returned malformed JSON that could not be parsed.",
    );
  }

  const validated = memoryExtractionPayloadSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new GeminiInvalidOutputError(
      `Gemini extraction output failed schema validation: ${validated.error.issues[0]?.message ?? "invalid structure"}`,
    );
  }

  return {
    model: generationModel,
    extraction: validated.data,
  };
}
