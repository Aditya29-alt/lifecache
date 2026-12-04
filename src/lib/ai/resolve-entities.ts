import { z } from "zod";
import { getGeminiServerClient } from "@/lib/ai/gemini";
import { entityDisambiguationDecisionSchema } from "@/lib/schemas/graph";
import type { KgEntityType } from "@/lib/supabase/types";

export interface AmbiguousEntityCandidate {
  id: string;
  canonicalName: string;
  description: string | null;
  aliases: string[];
}

export interface EntityDisambiguationInput {
  entityType: KgEntityType;
  candidateName: string;
  candidateDescription: string | null;
  memoryContext: string;
  existingMatches: AmbiguousEntityCandidate[];
}

const DISAMBIGUATION_JSON_SCHEMA = z.toJSONSchema(
  entityDisambiguationDecisionSchema,
  { io: "input" },
);

/**
 * Uses Gemini strictly when a short/ambiguous entity name (such as "Priya" vs
 * "Priya Sharma") could plausibly match an existing canonical entity in the same
 * user's graph. Never merges people merely because names look similar: returns
 * null whenever evidence is inconclusive or Gemini is unavailable.
 */
export async function resolveAmbiguousEntityWithGemini(
  input: EntityDisambiguationInput,
): Promise<{ matchedEntityId: string; confidence: number } | null> {
  if (input.existingMatches.length === 0) {
    return null;
  }

  try {
    const { ai, generationModel } = getGeminiServerClient();

    const prompt = [
      `Entity type: ${input.entityType}`,
      `New mention: "${input.candidateName}"${input.candidateDescription ? ` (${input.candidateDescription})` : ""}`,
      `Memory context: ${input.memoryContext.slice(0, 600)}`,
      "",
      "Existing canonical entities for this user:",
      ...input.existingMatches.map(
        (item, index) =>
          `${index + 1}. id="${item.id}" | name="${item.canonicalName}"${item.description ? ` | desc="${item.description}"` : ""}${item.aliases.length > 0 ? ` | aliases=${item.aliases.join(", ")}` : ""}`,
      ),
      "",
      "Rules:",
      "- Return matchedEntityId ONLY if context clearly proves the new mention refers to the exact same real-world entity.",
      "- NEVER merge two people merely because their names are similar.",
      "- If unsure, set matchedEntityId to null.",
    ].join("\n");

    const response = await ai.models.generateContent({
      model: generationModel,
      contents: prompt,
      config: {
        temperature: 0,
        responseMimeType: "application/json",
        responseJsonSchema: DISAMBIGUATION_JSON_SCHEMA,
      },
    });

    const rawText = response.text;
    if (!rawText) {
      return null;
    }

    const parsed = entityDisambiguationDecisionSchema.safeParse(
      JSON.parse(rawText),
    );
    if (
      !parsed.success ||
      !parsed.data.matchedEntityId ||
      parsed.data.confidence < 0.8
    ) {
      return null;
    }

    const exists = input.existingMatches.some(
      (candidate) => candidate.id === parsed.data.matchedEntityId,
    );
    if (!exists) {
      return null;
    }

    return {
      matchedEntityId: parsed.data.matchedEntityId,
      confidence: parsed.data.confidence,
    };
  } catch {
    // Disambiguation failures must never block graph building or incorrectly merge entities.
    return null;
  }
}
