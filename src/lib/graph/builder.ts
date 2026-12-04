import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveAmbiguousEntityWithGemini } from "@/lib/ai/resolve-entities";
import {
  areNamesAmbiguousCandidate,
  extractMemoryGraphContributions,
  normalizeEntityName,
  type GraphCandidateEntity,
} from "@/lib/graph/normalize";
import type {
  Database,
  KgEntityAliasRow,
  KgEntityRow,
  KgEpistemicKind,
} from "@/lib/supabase/types";

export interface GraphSyncResult {
  memoryId: string;
  status: "synced" | "cleared" | "failed";
  entitiesSynced: number;
  relationshipsSynced: number;
  error: string | null;
}

export interface GraphRebuildSummary {
  processedMemories: number;
  syncedMemories: number;
  failedMemories: number;
  totalEntities: number;
  totalRelationships: number;
  errors: Array<{ memoryId: string; message: string }>;
}

function aggregateProvenance(
  records: Array<{ epistemic_kind: string; confidence: number | null }>,
): { epistemicKind: KgEpistemicKind; confidence: number | null } {
  const hasExplicit = records.some(
    (record) => record.epistemic_kind === "explicit_fact",
  );
  const confidences = records
    .map((record) => record.confidence)
    .filter((value): value is number => typeof value === "number");

  return {
    epistemicKind: hasExplicit ? "explicit_fact" : "ai_interpretation",
    confidence:
      confidences.length > 0
        ? Number(Math.max(...confidences).toFixed(3))
        : null,
  };
}

/**
 * Recalculates epistemic status / confidence on existing entities & relationships
 * from remaining provenance rows and removes any orphaned relationships or
 * unreferenced entities without touching entities still backed by other memories.
 */
export async function pruneAndRecalculateGraphForUser(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<void> {
  const [
    { data: relationships },
    { data: relSources },
    { data: entities },
    { data: entityMentions },
  ] = await Promise.all([
    supabase
      .from("kg_relationships")
      .select("id, source_entity_id, target_entity_id, epistemic_kind, confidence")
      .eq("user_id", userId),
    supabase
      .from("kg_relationship_sources")
      .select("relationship_id, epistemic_kind, confidence")
      .eq("user_id", userId),
    supabase
      .from("kg_entities")
      .select("id, epistemic_kind, confidence")
      .eq("user_id", userId),
    supabase
      .from("kg_entity_mentions")
      .select("entity_id, epistemic_kind, confidence")
      .eq("user_id", userId),
  ]);

  const sourcesByRel = new Map<
    string,
    Array<{ epistemic_kind: string; confidence: number | null }>
  >();
  for (const source of relSources ?? []) {
    const list = sourcesByRel.get(source.relationship_id) ?? [];
    list.push(source);
    sourcesByRel.set(source.relationship_id, list);
  }

  const survivingEntityIdsInEdges = new Set<string>();
  const orphanRelIds: string[] = [];

  for (const rel of relationships ?? []) {
    const list = sourcesByRel.get(rel.id) ?? [];
    if (list.length === 0) {
      orphanRelIds.push(rel.id);
      continue;
    }

    survivingEntityIdsInEdges.add(rel.source_entity_id);
    survivingEntityIdsInEdges.add(rel.target_entity_id);

    const next = aggregateProvenance(list);
    if (
      next.epistemicKind !== rel.epistemic_kind ||
      next.confidence !== rel.confidence
    ) {
      await supabase
        .from("kg_relationships")
        .update({
          epistemic_kind: next.epistemicKind,
          confidence: next.confidence,
        })
        .eq("id", rel.id)
        .eq("user_id", userId);
    }
  }

  if (orphanRelIds.length > 0) {
    await supabase
      .from("kg_relationships")
      .delete()
      .eq("user_id", userId)
      .in("id", orphanRelIds);
  }

  const mentionsByEntity = new Map<
    string,
    Array<{ epistemic_kind: string; confidence: number | null }>
  >();
  for (const mention of entityMentions ?? []) {
    const list = mentionsByEntity.get(mention.entity_id) ?? [];
    list.push(mention);
    mentionsByEntity.set(mention.entity_id, list);
  }

  const orphanEntityIds: string[] = [];
  for (const entity of entities ?? []) {
    const list = mentionsByEntity.get(entity.id) ?? [];
    if (list.length === 0 && !survivingEntityIdsInEdges.has(entity.id)) {
      orphanEntityIds.push(entity.id);
      continue;
    }

    if (list.length > 0) {
      const next = aggregateProvenance(list);
      if (
        next.epistemicKind !== entity.epistemic_kind ||
        next.confidence !== entity.confidence
      ) {
        await supabase
          .from("kg_entities")
          .update({
            epistemic_kind: next.epistemicKind,
            confidence: next.confidence,
          })
          .eq("id", entity.id)
          .eq("user_id", userId);
      }
    }
  }

  if (orphanEntityIds.length > 0) {
    await supabase
      .from("kg_entities")
      .delete()
      .eq("user_id", userId)
      .in("id", orphanEntityIds);
  }
}

async function resolveOrCreateCanonicalEntity(params: {
  supabase: SupabaseClient<Database>;
  userId: string;
  candidate: GraphCandidateEntity;
  memoryContext: string;
  existingEntities: KgEntityRow[];
  existingAliases: KgEntityAliasRow[];
}): Promise<KgEntityRow | null> {
  const {
    supabase,
    userId,
    candidate,
    memoryContext,
    existingEntities,
    existingAliases,
  } = params;

  // 1. Exact canonical match within (user_id, entity_type, normalized_name)
  const exactEntity = existingEntities.find(
    (item) =>
      item.entity_type === candidate.entityType &&
      item.normalized_name === candidate.normalizedName,
  );
  if (exactEntity) {
    return exactEntity;
  }

  // 2. Exact alias match within (user_id, entity_type, normalized_alias)
  const matchedAlias = existingAliases.find(
    (alias) =>
      alias.entity_type === candidate.entityType &&
      alias.normalized_alias === candidate.normalizedName,
  );
  if (matchedAlias) {
    const aliasedEntity = existingEntities.find(
      (item) => item.id === matchedAlias.entity_id,
    );
    if (aliasedEntity) {
      return aliasedEntity;
    }
  }

  // 3. Ambiguous single-token vs multi-token check (only invokes Gemini when plausible)
  const ambiguousCandidates = existingEntities.filter(
    (item) =>
      item.entity_type === candidate.entityType &&
      areNamesAmbiguousCandidate(candidate.canonicalName, item.canonical_name),
  );

  if (ambiguousCandidates.length > 0) {
    const disambiguation = await resolveAmbiguousEntityWithGemini({
      entityType: candidate.entityType,
      candidateName: candidate.canonicalName,
      candidateDescription: candidate.description,
      memoryContext,
      existingMatches: ambiguousCandidates.map((item) => ({
        id: item.id,
        canonicalName: item.canonical_name,
        description: item.description,
        aliases: existingAliases
          .filter((a) => a.entity_id === item.id)
          .map((a) => a.alias),
      })),
    });

    if (disambiguation) {
      const matched = ambiguousCandidates.find(
        (item) => item.id === disambiguation.matchedEntityId,
      );
      if (matched) {
        const normalizedAlias = normalizeEntityName(candidate.canonicalName);
        if (normalizedAlias && normalizedAlias !== matched.normalized_name) {
          const { data: aliasRow } = await supabase
            .from("kg_entity_aliases")
            .upsert(
              {
                user_id: userId,
                entity_id: matched.id,
                entity_type: matched.entity_type,
                alias: candidate.canonicalName,
                normalized_alias: normalizedAlias,
              },
              { onConflict: "user_id,entity_type,normalized_alias" },
            )
            .select("*")
            .maybeSingle();

          if (aliasRow) {
            existingAliases.push(aliasRow);
          }
        }
        return matched;
      }
    }
  }

  // 4. Insert new canonical entity idempotently
  const { data: inserted, error: insertError } = await supabase
    .from("kg_entities")
    .upsert(
      {
        user_id: userId,
        entity_type: candidate.entityType,
        canonical_name: candidate.canonicalName,
        normalized_name: candidate.normalizedName,
        description: candidate.description,
        epistemic_kind: candidate.epistemicKind,
        confidence: candidate.confidence,
      },
      { onConflict: "user_id,entity_type,normalized_name" },
    )
    .select("*")
    .single();

  if (insertError || !inserted) {
    return null;
  }

  existingEntities.push(inserted);
  return inserted;
}

/**
 * Idempotently synchronizes a single memory's reviewed AI extraction into
 * the user's knowledge graph. Never promotes unreviewed extractions and never
 * deletes entities still referenced by other memories.
 */
export async function syncMemoryToKnowledgeGraph(
  supabase: SupabaseClient<Database>,
  userId: string,
  memoryId: string,
): Promise<GraphSyncResult> {
  try {
    const [{ data: memory }, { data: extractionRow }] = await Promise.all([
      supabase
        .from("memories")
        .select("id, user_id, title, summary, location")
        .eq("id", memoryId)
        .eq("user_id", userId)
        .maybeSingle(),
      supabase
        .from("memory_extractions")
        .select("id, status, review_status, extraction")
        .eq("memory_id", memoryId)
        .eq("user_id", userId)
        .maybeSingle(),
    ]);

    // Remove previous contributions originating from this memory first (idempotent replace).
    await Promise.all([
      supabase
        .from("kg_relationship_sources")
        .delete()
        .eq("user_id", userId)
        .eq("memory_id", memoryId),
      supabase
        .from("kg_entity_mentions")
        .delete()
        .eq("user_id", userId)
        .eq("memory_id", memoryId),
    ]);

    if (!memory || !extractionRow) {
      await pruneAndRecalculateGraphForUser(supabase, userId);
      return {
        memoryId,
        status: "cleared",
        entitiesSynced: 0,
        relationshipsSynced: 0,
        error: null,
      };
    }

    const contributions = extractMemoryGraphContributions({
      extractionStatus: extractionRow.status,
      reviewStatus: extractionRow.review_status,
      extractionJson: extractionRow.extraction,
      memoryLocation: memory.location,
    });

    if (contributions.entities.length === 0) {
      await pruneAndRecalculateGraphForUser(supabase, userId);
      return {
        memoryId,
        status: "cleared",
        entitiesSynced: 0,
        relationshipsSynced: 0,
        error: null,
      };
    }

    const [{ data: existingEntitiesData }, { data: existingAliasesData }] =
      await Promise.all([
        supabase.from("kg_entities").select("*").eq("user_id", userId),
        supabase.from("kg_entity_aliases").select("*").eq("user_id", userId),
      ]);

    const existingEntities: KgEntityRow[] = [...(existingEntitiesData ?? [])];
    const existingAliases: KgEntityAliasRow[] = [...(existingAliasesData ?? [])];
    const memoryContext = `${memory.title}. ${memory.summary}`;

    const candidateKeyToEntityId = new Map<string, string>();
    let entitiesSynced = 0;

    for (const candidate of contributions.entities) {
      const entity = await resolveOrCreateCanonicalEntity({
        supabase,
        userId,
        candidate,
        memoryContext,
        existingEntities,
        existingAliases,
      });

      if (!entity) continue;

      candidateKeyToEntityId.set(
        `${candidate.entityType}::${candidate.normalizedName}`,
        entity.id,
      );

      await supabase.from("kg_entity_mentions").upsert(
        {
          user_id: userId,
          entity_id: entity.id,
          memory_id: memoryId,
          extraction_id: extractionRow.id,
          epistemic_kind: candidate.epistemicKind,
          confidence: candidate.confidence,
          source_refs: candidate.sourceRefs,
        },
        { onConflict: "entity_id,memory_id" },
      );

      entitiesSynced += 1;
    }

    let relationshipsSynced = 0;

    for (const rel of contributions.relationships) {
      const sourceId = candidateKeyToEntityId.get(
        `${rel.sourceType}::${rel.sourceNormalizedName}`,
      );
      const targetId = candidateKeyToEntityId.get(
        `${rel.targetType}::${rel.targetNormalizedName}`,
      );

      if (!sourceId || !targetId || sourceId === targetId) {
        continue;
      }

      const { data: relRow, error: relError } = await supabase
        .from("kg_relationships")
        .upsert(
          {
            user_id: userId,
            source_entity_id: sourceId,
            relationship_type: rel.relationshipType,
            target_entity_id: targetId,
            epistemic_kind: rel.epistemicKind,
            confidence: rel.confidence,
          },
          {
            onConflict:
              "user_id,source_entity_id,relationship_type,target_entity_id",
          },
        )
        .select("id")
        .single();

      if (relError || !relRow) continue;

      await supabase.from("kg_relationship_sources").upsert(
        {
          user_id: userId,
          relationship_id: relRow.id,
          memory_id: memoryId,
          extraction_id: extractionRow.id,
          epistemic_kind: rel.epistemicKind,
          confidence: rel.confidence,
          source_refs: rel.sourceRefs,
        },
        { onConflict: "relationship_id,memory_id" },
      );

      relationshipsSynced += 1;
    }

    await pruneAndRecalculateGraphForUser(supabase, userId);

    return {
      memoryId,
      status: "synced",
      entitiesSynced,
      relationshipsSynced,
      error: null,
    };
  } catch (error) {
    const safeMessage =
      error instanceof Error
        ? error.message.slice(0, 200)
        : "Unexpected error during graph synchronization.";
    console.error("[LifeCache][Graph] syncMemoryToKnowledgeGraph failed", {
      memoryId,
      message: safeMessage,
    });
    return {
      memoryId,
      status: "failed",
      entitiesSynced: 0,
      relationshipsSynced: 0,
      error: safeMessage,
    };
  }
}

/**
 * Removes knowledge graph contributions backed by a deleted memory and prunes
 * relationships/entities left with zero remaining references.
 */
export async function cleanupMemoryFromKnowledgeGraph(
  supabase: SupabaseClient<Database>,
  userId: string,
  memoryId: string,
): Promise<void> {
  try {
    await Promise.all([
      supabase
        .from("kg_relationship_sources")
        .delete()
        .eq("user_id", userId)
        .eq("memory_id", memoryId),
      supabase
        .from("kg_entity_mentions")
        .delete()
        .eq("user_id", userId)
        .eq("memory_id", memoryId),
    ]);
    await pruneAndRecalculateGraphForUser(supabase, userId);
  } catch (error) {
    console.error("[LifeCache][Graph] cleanupMemoryFromKnowledgeGraph failed", {
      memoryId,
      message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
    });
  }
}

/**
 * Rebuilds the entire knowledge graph for `userId` from all accepted/edited
 * AI extractions, preserving partial progress if an individual memory fails.
 */
export async function rebuildKnowledgeGraphForUser(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<GraphRebuildSummary> {
  const { data: extractions, error: listError } = await supabase
    .from("memory_extractions")
    .select("memory_id, status, review_status")
    .eq("user_id", userId)
    .eq("status", "completed")
    .in("review_status", ["accepted", "edited"])
    .order("updated_at", { ascending: true });

  if (listError) {
    throw new Error(
      `Failed to load reviewed extractions for graph rebuild: ${listError.message}`,
    );
  }

  const targets = Array.from(
    new Set((extractions ?? []).map((row) => row.memory_id)),
  );

  // Clean out any stale mentions/sources whose extractions are no longer accepted/edited
  const [{ data: existingMentions }, { data: existingSources }] =
    await Promise.all([
      supabase
        .from("kg_entity_mentions")
        .select("memory_id")
        .eq("user_id", userId),
      supabase
        .from("kg_relationship_sources")
        .select("memory_id")
        .eq("user_id", userId),
    ]);

  const targetSet = new Set(targets);
  const staleMemoryIds = Array.from(
    new Set(
      [...(existingMentions ?? []), ...(existingSources ?? [])]
        .map((row) => row.memory_id)
        .filter((id) => !targetSet.has(id)),
    ),
  );

  if (staleMemoryIds.length > 0) {
    await Promise.all([
      supabase
        .from("kg_relationship_sources")
        .delete()
        .eq("user_id", userId)
        .in("memory_id", staleMemoryIds),
      supabase
        .from("kg_entity_mentions")
        .delete()
        .eq("user_id", userId)
        .in("memory_id", staleMemoryIds),
    ]);
  }

  let syncedMemories = 0;
  let failedMemories = 0;
  const errors: Array<{ memoryId: string; message: string }> = [];

  for (const memoryId of targets) {
    const res = await syncMemoryToKnowledgeGraph(supabase, userId, memoryId);
    if (res.status === "failed") {
      failedMemories += 1;
      errors.push({
        memoryId,
        message: res.error ?? "Failed to index memory into knowledge graph.",
      });
    } else {
      syncedMemories += 1;
    }
  }

  await pruneAndRecalculateGraphForUser(supabase, userId);

  const [{ count: totalEntities }, { count: totalRelationships }] =
    await Promise.all([
      supabase
        .from("kg_entities")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId),
      supabase
        .from("kg_relationships")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId),
    ]);

  return {
    processedMemories: targets.length,
    syncedMemories,
    failedMemories,
    totalEntities: totalEntities ?? 0,
    totalRelationships: totalRelationships ?? 0,
    errors,
  };
}
