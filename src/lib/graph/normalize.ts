import {
  memoryExtractionPayloadSchema,
  type EpistemicKind,
  type MemoryExtractionPayload,
} from "@/lib/schemas/extraction";
import type { KgEntityType } from "@/lib/supabase/types";

export interface GraphCandidateEntity {
  entityType: KgEntityType;
  canonicalName: string;
  normalizedName: string;
  description: string | null;
  epistemicKind: EpistemicKind;
  confidence: number | null;
  sourceRefs: string[];
  aliases: string[];
}

export interface GraphCandidateRelationship {
  sourceType: KgEntityType;
  sourceNormalizedName: string;
  relationshipType: string;
  targetType: KgEntityType;
  targetNormalizedName: string;
  epistemicKind: EpistemicKind;
  confidence: number | null;
  sourceRefs: string[];
}

export interface MemoryGraphContributions {
  entities: GraphCandidateEntity[];
  relationships: GraphCandidateRelationship[];
}

const RELATIONSHIP_SYNONYM_MAP: Record<string, string> = {
  KNOWS: "KNOWS",
  MET: "KNOWS",
  MET_WITH: "KNOWS",
  FRIEND_OF: "KNOWS",
  FRIENDS_WITH: "KNOWS",
  COLLEAGUE_OF: "KNOWS",
  TEAMMATE_OF: "KNOWS",
  ATTENDED: "ATTENDED",
  VISITED: "ATTENDED",
  WENT_TO: "ATTENDED",
  STAYED_AT: "ATTENDED",
  WORKED_AT: "WORKED_AT",
  WORKS_AT: "WORKED_AT",
  EMPLOYED_AT: "WORKED_AT",
  INTERNED_AT: "WORKED_AT",
  STUDIED_AT: "WORKED_AT",
  LOCATED_IN: "LOCATED_IN",
  IN: "LOCATED_IN",
  BASED_IN: "LOCATED_IN",
  LIVES_IN: "LOCATED_IN",
  PARTICIPATED_IN: "PARTICIPATED_IN",
  JOINED: "PARTICIPATED_IN",
  BUILT: "PARTICIPATED_IN",
  ORGANIZED: "PARTICIPATED_IN",
  PRESENTED_AT: "PARTICIPATED_IN",
  COMPETED_IN: "PARTICIPATED_IN",
  OCCURRED_AT: "OCCURRED_AT",
  HAPPENED_AT: "OCCURRED_AT",
  TOOK_PLACE_AT: "OCCURRED_AT",
  HELD_AT: "OCCURRED_AT",
  HELD_IN: "LOCATED_IN",
  MENTIONED_WITH: "MENTIONED_WITH",
  APPEARS_WITH: "MENTIONED_WITH",
  SEEN_WITH: "MENTIONED_WITH",
  RELATED_TO: "RELATED_TO",
  ASSOCIATED_WITH: "RELATED_TO",
  ABOUT: "RELATED_TO",
};

const ORGANIZATION_PLACE_TYPES = new Set([
  "organization",
  "company",
  "university",
  "college",
  "school",
  "office",
  "startup",
  "institute",
  "hospital",
  "club",
]);

/**
 * Normalizes an entity name for canonical uniqueness while preserving
 * distinguishing surname/qualifier tokens so distinct people never collide.
 */
export function normalizeEntityName(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/^[\s"'`.,;:!?()[\]{}]+|[\s"'`.,;:!?()[\]{}]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Normalizes a free-form relationship predicate into an uppercase token
 * aligned with standard LifeCache relationship types.
 */
export function normalizeRelationshipType(raw: string): string {
  const cleaned = raw
    .normalize("NFKC")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);

  if (!cleaned || !/^[A-Z]/.test(cleaned)) {
    return "RELATED_TO";
  }

  return RELATIONSHIP_SYNONYM_MAP[cleaned] ?? cleaned;
}

/**
 * Strict ambiguity heuristic: returns true only when one normalized name is
 * a single token and matches the first token of a multi-token candidate of
 * the same type (e.g. "Priya" vs "Priya Sharma"). Never matches two distinct
 * multi-token names like "Priya Sharma" vs "Priya Verma".
 */
export function areNamesAmbiguousCandidate(
  nameA: string,
  nameB: string,
): boolean {
  const normA = normalizeEntityName(nameA);
  const normB = normalizeEntityName(nameB);
  if (!normA || !normB || normA === normB) {
    return false;
  }

  const tokensA = normA.split(" ").filter(Boolean);
  const tokensB = normB.split(" ").filter(Boolean);

  if (tokensA.length === 1 && tokensB.length > 1) {
    return tokensA[0].length >= 3 && tokensB[0] === tokensA[0];
  }
  if (tokensB.length === 1 && tokensA.length > 1) {
    return tokensB[0].length >= 3 && tokensA[0] === tokensB[0];
  }

  return false;
}

function defaultConfidence(
  kind: EpistemicKind,
  explicitConfidence?: number | null,
): number {
  if (
    typeof explicitConfidence === "number" &&
    Number.isFinite(explicitConfidence) &&
    explicitConfidence >= 0 &&
    explicitConfidence <= 1
  ) {
    return Number(explicitConfidence.toFixed(3));
  }
  return kind === "explicit_fact" ? 0.9 : 0.65;
}

function inferRoleOrganization(
  role: string | null,
): { roleTitle: string; organizationName: string } | null {
  if (!role) return null;
  const match = role.match(
    /^([A-Za-z][A-Za-z0-9\s/&-]{1,50}?)\s+(?:at|@)\s+([A-Z][A-Za-z0-9\s.&'-]{1,80})$/,
  );
  if (!match) return null;
  const org = match[2].trim();
  if (org.length < 2) return null;
  return {
    roleTitle: match[1].trim(),
    organizationName: org,
  };
}

function inferTargetTypeForPredicate(
  predicate: string,
  fallbackType: KgEntityType = "topic",
): KgEntityType {
  if (predicate === "WORKED_AT") return "organization";
  if (predicate === "LOCATED_IN" || predicate === "OCCURRED_AT") {
    return "place";
  }
  if (predicate === "ATTENDED" || predicate === "PARTICIPATED_IN") {
    return "event";
  }
  if (predicate === "KNOWS" || predicate === "MENTIONED_WITH") {
    return "person";
  }
  return fallbackType;
}

function upsertCandidateEntity(
  map: Map<string, GraphCandidateEntity>,
  input: Omit<GraphCandidateEntity, "normalizedName" | "aliases"> & {
    aliases?: string[];
  },
): GraphCandidateEntity | null {
  const normalizedName = normalizeEntityName(input.canonicalName);
  if (!normalizedName) return null;

  const key = `${input.entityType}::${normalizedName}`;
  const existing = map.get(key);
  if (!existing) {
    const created: GraphCandidateEntity = {
      entityType: input.entityType,
      canonicalName: input.canonicalName.trim(),
      normalizedName,
      description: input.description,
      epistemicKind: input.epistemicKind,
      confidence: input.confidence,
      sourceRefs: Array.from(new Set(input.sourceRefs)),
      aliases: Array.from(new Set(input.aliases ?? [])),
    };
    map.set(key, created);
    return created;
  }

  // Explicit facts always take epistemic precedence over AI interpretations.
  if (
    existing.epistemicKind === "ai_interpretation" &&
    input.epistemicKind === "explicit_fact"
  ) {
    existing.epistemicKind = "explicit_fact";
  }

  if (input.confidence !== null) {
    existing.confidence =
      existing.confidence === null
        ? input.confidence
        : Math.max(existing.confidence, input.confidence);
  }

  if (!existing.description && input.description) {
    existing.description = input.description;
  }

  existing.sourceRefs = Array.from(
    new Set([...existing.sourceRefs, ...input.sourceRefs]),
  );
  existing.aliases = Array.from(
    new Set([...existing.aliases, ...(input.aliases ?? [])]),
  );
  return existing;
}

function upsertCandidateRelationship(
  map: Map<string, GraphCandidateRelationship>,
  input: GraphCandidateRelationship,
): void {
  if (
    input.sourceType === input.targetType &&
    input.sourceNormalizedName === input.targetNormalizedName
  ) {
    return;
  }

  const key = `${input.sourceType}:${input.sourceNormalizedName}->${input.relationshipType}->${input.targetType}:${input.targetNormalizedName}`;
  const existing = map.get(key);
  if (!existing) {
    map.set(key, {
      ...input,
      sourceRefs: Array.from(new Set(input.sourceRefs)),
    });
    return;
  }

  if (
    existing.epistemicKind === "ai_interpretation" &&
    input.epistemicKind === "explicit_fact"
  ) {
    existing.epistemicKind = "explicit_fact";
  }
  if (input.confidence !== null) {
    existing.confidence =
      existing.confidence === null
        ? input.confidence
        : Math.max(existing.confidence, input.confidence);
  }
  existing.sourceRefs = Array.from(
    new Set([...existing.sourceRefs, ...input.sourceRefs]),
  );
}

/**
 * Extracts normalized entities and relationships exclusively from a reviewed
 * (`accepted` or `edited`) completed AI extraction. Unreviewed or failed
 * extractions return empty contributions so untrusted AI output never enters
 * the knowledge graph.
 */
export function extractMemoryGraphContributions(params: {
  extractionStatus: string;
  reviewStatus: string;
  extractionJson: unknown;
  memoryLocation?: string | null;
}): MemoryGraphContributions {
  const { extractionStatus, reviewStatus, extractionJson, memoryLocation } =
    params;

  if (
    extractionStatus !== "completed" ||
    (reviewStatus !== "accepted" && reviewStatus !== "edited")
  ) {
    return { entities: [], relationships: [] };
  }

  const parsed = memoryExtractionPayloadSchema.safeParse(extractionJson);
  if (!parsed.success) {
    return { entities: [], relationships: [] };
  }

  const extraction: MemoryExtractionPayload = parsed.data;
  const entityMap = new Map<string, GraphCandidateEntity>();
  const relMap = new Map<string, GraphCandidateRelationship>();
  const nameToTypeMap = new Map<string, KgEntityType>();

  const registerNameType = (name: string, type: KgEntityType) => {
    const norm = normalizeEntityName(name);
    if (norm && !nameToTypeMap.has(norm)) {
      nameToTypeMap.set(norm, type);
    }
  };

  // 1. People (and optional explicit organizations parsed from "Role at Org")
  const personKeys: string[] = [];
  for (const person of extraction.people) {
    const created = upsertCandidateEntity(entityMap, {
      entityType: "person",
      canonicalName: person.name,
      description: person.role,
      epistemicKind: person.kind,
      confidence: defaultConfidence(person.kind),
      sourceRefs:
        person.sourceRefs.length > 0 ? person.sourceRefs : ["extraction.people"],
    });
    if (created) {
      registerNameType(created.canonicalName, "person");
      personKeys.push(created.normalizedName);

      const inferredOrg = inferRoleOrganization(person.role);
      if (inferredOrg) {
        const orgEntity = upsertCandidateEntity(entityMap, {
          entityType: "organization",
          canonicalName: inferredOrg.organizationName,
          description: null,
          epistemicKind: person.kind,
          confidence: defaultConfidence(person.kind),
          sourceRefs:
            person.sourceRefs.length > 0
              ? person.sourceRefs
              : ["extraction.people"],
        });
        if (orgEntity) {
          registerNameType(orgEntity.canonicalName, "organization");
          upsertCandidateRelationship(relMap, {
            sourceType: "person",
            sourceNormalizedName: created.normalizedName,
            relationshipType: "WORKED_AT",
            targetType: "organization",
            targetNormalizedName: orgEntity.normalizedName,
            epistemicKind: person.kind,
            confidence: defaultConfidence(person.kind),
            sourceRefs: created.sourceRefs,
          });
        }
      }
    }
  }

  // 2. Places / Organizations
  const placeEntities: GraphCandidateEntity[] = [];
  for (const place of extraction.places) {
    const normalizedPlaceType = place.placeType?.trim().toLowerCase() ?? "";
    const entityType: KgEntityType = ORGANIZATION_PLACE_TYPES.has(
      normalizedPlaceType,
    )
      ? "organization"
      : "place";

    const created = upsertCandidateEntity(entityMap, {
      entityType,
      canonicalName: place.name,
      description: place.placeType,
      epistemicKind: place.kind,
      confidence: defaultConfidence(place.kind),
      sourceRefs:
        place.sourceRefs.length > 0 ? place.sourceRefs : ["extraction.places"],
    });
    if (created) {
      registerNameType(created.canonicalName, entityType);
      placeEntities.push(created);
    }
  }

  // Fallback place from memory.location if reviewed extraction has none
  if (placeEntities.length === 0 && memoryLocation && memoryLocation.trim()) {
    const created = upsertCandidateEntity(entityMap, {
      entityType: "place",
      canonicalName: memoryLocation.trim(),
      description: null,
      epistemicKind: "explicit_fact",
      confidence: 0.9,
      sourceRefs: ["memory.location"],
    });
    if (created) {
      registerNameType(created.canonicalName, "place");
      placeEntities.push(created);
    }
  }

  // 3. Events
  const eventEntities: GraphCandidateEntity[] = [];
  for (const event of extraction.events) {
    const created = upsertCandidateEntity(entityMap, {
      entityType: "event",
      canonicalName: event.title,
      description: event.description ?? event.timeReference,
      epistemicKind: event.kind,
      confidence: defaultConfidence(event.kind),
      sourceRefs:
        event.sourceRefs.length > 0 ? event.sourceRefs : ["extraction.events"],
    });
    if (created) {
      registerNameType(created.canonicalName, "event");
      eventEntities.push(created);
    }
  }

  // 4. Topics (AI-categorized themes)
  const topicEntities: GraphCandidateEntity[] = [];
  for (const topic of extraction.topics) {
    const created = upsertCandidateEntity(entityMap, {
      entityType: "topic",
      canonicalName: topic,
      description: null,
      epistemicKind: "ai_interpretation",
      confidence: 0.7,
      sourceRefs: ["extraction.topics"],
    });
    if (created) {
      registerNameType(created.canonicalName, "topic");
      topicEntities.push(created);
    }
  }

  // 5. Important Facts (top key facts preserved with explicit/inferred distinction & confidence)
  const factEntities: GraphCandidateEntity[] = [];
  for (const fact of extraction.facts.slice(0, 12)) {
    const created = upsertCandidateEntity(entityMap, {
      entityType: "fact",
      canonicalName: fact.statement,
      description: null,
      epistemicKind: fact.kind,
      confidence: defaultConfidence(fact.kind, fact.confidence),
      sourceRefs:
        fact.sourceRefs.length > 0 ? fact.sourceRefs : ["extraction.facts"],
    });
    if (created) {
      registerNameType(created.canonicalName, "fact");
      factEntities.push(created);
    }
  }

  // 6. Explicit & AI-inferred relationships declared by the extraction
  for (const rel of extraction.relationships) {
    const relationshipType = normalizeRelationshipType(rel.predicate);
    const subjNorm = normalizeEntityName(rel.subject);
    const objNorm = normalizeEntityName(rel.object);
    if (!subjNorm || !objNorm || subjNorm === objNorm) {
      continue;
    }

    const sourceType: KgEntityType = nameToTypeMap.get(subjNorm) ?? "person";
    const targetType: KgEntityType =
      nameToTypeMap.get(objNorm) ??
      inferTargetTypeForPredicate(relationshipType, "topic");

    const sourceEntity = upsertCandidateEntity(entityMap, {
      entityType: sourceType,
      canonicalName: rel.subject,
      description: null,
      epistemicKind: rel.kind,
      confidence: defaultConfidence(rel.kind),
      sourceRefs:
        rel.sourceRefs.length > 0
          ? rel.sourceRefs
          : ["extraction.relationships"],
    });
    const targetEntity = upsertCandidateEntity(entityMap, {
      entityType: targetType,
      canonicalName: rel.object,
      description: null,
      epistemicKind: rel.kind,
      confidence: defaultConfidence(rel.kind),
      sourceRefs:
        rel.sourceRefs.length > 0
          ? rel.sourceRefs
          : ["extraction.relationships"],
    });

    if (sourceEntity && targetEntity) {
      upsertCandidateRelationship(relMap, {
        sourceType: sourceEntity.entityType,
        sourceNormalizedName: sourceEntity.normalizedName,
        relationshipType,
        targetType: targetEntity.entityType,
        targetNormalizedName: targetEntity.normalizedName,
        epistemicKind: rel.kind,
        confidence: defaultConfidence(rel.kind),
        sourceRefs:
          rel.sourceRefs.length > 0
            ? rel.sourceRefs
            : ["extraction.relationships"],
      });
    }
  }

  // 7. Co-occurrence / structural provenance links when memory combines entities
  const anchorEvent = eventEntities[0] ?? null;
  const anchorPlace =
    placeEntities.find((item) => item.entityType === "place") ?? null;

  if (anchorEvent && anchorPlace) {
    const kind: EpistemicKind =
      anchorEvent.epistemicKind === "explicit_fact" &&
      anchorPlace.epistemicKind === "explicit_fact"
        ? "explicit_fact"
        : "ai_interpretation";
    upsertCandidateRelationship(relMap, {
      sourceType: anchorEvent.entityType,
      sourceNormalizedName: anchorEvent.normalizedName,
      relationshipType: "OCCURRED_AT",
      targetType: anchorPlace.entityType,
      targetNormalizedName: anchorPlace.normalizedName,
      epistemicKind: kind,
      confidence: defaultConfidence(kind),
      sourceRefs: Array.from(
        new Set([...anchorEvent.sourceRefs, ...anchorPlace.sourceRefs]),
      ),
    });
  }

  if (anchorEvent) {
    for (const personNorm of personKeys) {
      const person = entityMap.get(`person::${personNorm}`);
      if (!person) continue;
      const kind: EpistemicKind =
        person.epistemicKind === "explicit_fact" &&
        anchorEvent.epistemicKind === "explicit_fact"
          ? "explicit_fact"
          : "ai_interpretation";
      upsertCandidateRelationship(relMap, {
        sourceType: "person",
        sourceNormalizedName: personNorm,
        relationshipType: "PARTICIPATED_IN",
        targetType: "event",
        targetNormalizedName: anchorEvent.normalizedName,
        epistemicKind: kind,
        confidence: defaultConfidence(kind),
        sourceRefs: Array.from(
          new Set([...person.sourceRefs, ...anchorEvent.sourceRefs]),
        ),
      });
    }
  } else if (personKeys.length > 1) {
    // Link co-mentioned people directly when no anchor event exists.
    const primaryPerson = entityMap.get(`person::${personKeys[0]}`);
    if (primaryPerson) {
      for (let i = 1; i < personKeys.length; i += 1) {
        const secondary = entityMap.get(`person::${personKeys[i]}`);
        if (!secondary) continue;
        upsertCandidateRelationship(relMap, {
          sourceType: "person",
          sourceNormalizedName: primaryPerson.normalizedName,
          relationshipType: "MENTIONED_WITH",
          targetType: "person",
          targetNormalizedName: secondary.normalizedName,
          epistemicKind:
            primaryPerson.epistemicKind === "explicit_fact" &&
            secondary.epistemicKind === "explicit_fact"
              ? "explicit_fact"
              : "ai_interpretation",
          confidence: 0.75,
          sourceRefs: Array.from(
            new Set([...primaryPerson.sourceRefs, ...secondary.sourceRefs]),
          ),
        });
      }
    }
  }

  const primaryAnchor = anchorEvent ?? anchorPlace ?? (personKeys[0] ? entityMap.get(`person::${personKeys[0]}`) ?? null : null);
  if (primaryAnchor) {
    for (const topic of topicEntities.slice(0, 5)) {
      upsertCandidateRelationship(relMap, {
        sourceType: primaryAnchor.entityType,
        sourceNormalizedName: primaryAnchor.normalizedName,
        relationshipType: "RELATED_TO",
        targetType: "topic",
        targetNormalizedName: topic.normalizedName,
        epistemicKind: "ai_interpretation",
        confidence: topic.confidence,
        sourceRefs: topic.sourceRefs,
      });
    }
    for (const fact of factEntities.slice(0, 5)) {
      upsertCandidateRelationship(relMap, {
        sourceType: primaryAnchor.entityType,
        sourceNormalizedName: primaryAnchor.normalizedName,
        relationshipType: "RELATED_TO",
        targetType: "fact",
        targetNormalizedName: fact.normalizedName,
        epistemicKind: fact.epistemicKind,
        confidence: fact.confidence,
        sourceRefs: fact.sourceRefs,
      });
    }
  }

  return {
    entities: Array.from(entityMap.values()),
    relationships: Array.from(relMap.values()),
  };
}
