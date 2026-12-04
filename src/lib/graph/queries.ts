import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Database,
  KgEntityType,
  KgEpistemicKind,
} from "@/lib/supabase/types";

export interface GraphMemoryRef {
  id: string;
  title: string;
  occurredStart: string | null;
}

export interface GraphNodeItem {
  id: string;
  entityType: KgEntityType;
  canonicalName: string;
  description: string | null;
  epistemicKind: KgEpistemicKind;
  confidence: number | null;
  aliases: string[];
  memoryCount: number;
  memories: GraphMemoryRef[];
  sourceRefs: string[];
  matchedFilter: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GraphEdgeSourceItem {
  memoryId: string;
  memoryTitle: string;
  occurredStart: string | null;
  epistemicKind: KgEpistemicKind;
  confidence: number | null;
  sourceRefs: string[];
}

export interface GraphEdgeItem {
  id: string;
  source: string;
  target: string;
  relationshipType: string;
  epistemicKind: KgEpistemicKind;
  confidence: number | null;
  sources: GraphEdgeSourceItem[];
}

export interface KnowledgeGraphPayload {
  nodes: GraphNodeItem[];
  edges: GraphEdgeItem[];
  stats: {
    totalEntities: number;
    totalRelationships: number;
    explicitCount: number;
    inferredCount: number;
    reviewedExtractionsCount: number;
  };
}

export interface GraphEntityDetail {
  entity: GraphNodeItem;
  outgoingRelationships: Array<{
    id: string;
    relationshipType: string;
    epistemicKind: KgEpistemicKind;
    confidence: number | null;
    targetEntity: {
      id: string;
      entityType: KgEntityType;
      canonicalName: string;
    };
    sources: GraphEdgeSourceItem[];
  }>;
  incomingRelationships: Array<{
    id: string;
    relationshipType: string;
    epistemicKind: KgEpistemicKind;
    confidence: number | null;
    sourceEntity: {
      id: string;
      entityType: KgEntityType;
      canonicalName: string;
    };
    sources: GraphEdgeSourceItem[];
  }>;
}

export function isMissingGraphSchemaError(
  error: { code?: string | null; message?: string | null } | null,
): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST205" ||
    error.code === "42P01" ||
    (error.message ?? "").includes("kg_entities")
  );
}

/**
 * Loads the authenticated user's knowledge graph with optional entity-type
 * and text search filters plus provenance links back to memories.
 */
export async function getUserKnowledgeGraph(
  supabase: SupabaseClient<Database>,
  userId: string,
  filters: { type?: KgEntityType; q?: string } = {},
): Promise<KnowledgeGraphPayload> {
  const [
    { data: entities, error: entitiesError },
    { data: aliases },
    { data: mentions },
    { data: relationships },
    { data: relSources },
    { count: reviewedCount },
  ] = await Promise.all([
    supabase
      .from("kg_entities")
      .select("*")
      .eq("user_id", userId)
      .order("canonical_name", { ascending: true }),
    supabase.from("kg_entity_aliases").select("*").eq("user_id", userId),
    supabase.from("kg_entity_mentions").select("*").eq("user_id", userId),
    supabase.from("kg_relationships").select("*").eq("user_id", userId),
    supabase.from("kg_relationship_sources").select("*").eq("user_id", userId),
    supabase
      .from("memory_extractions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "completed")
      .in("review_status", ["accepted", "edited"]),
  ]);

  if (entitiesError) {
    throw entitiesError;
  }

  const allMemoryIds = Array.from(
    new Set([
      ...(mentions ?? []).map((m) => m.memory_id),
      ...(relSources ?? []).map((s) => s.memory_id),
    ]),
  );

  const memoryMap = new Map<string, GraphMemoryRef>();
  if (allMemoryIds.length > 0) {
    const { data: memories } = await supabase
      .from("memories")
      .select("id, title, occurred_start")
      .eq("user_id", userId)
      .in("id", allMemoryIds);

    for (const memory of memories ?? []) {
      memoryMap.set(memory.id, {
        id: memory.id,
        title: memory.title,
        occurredStart: memory.occurred_start,
      });
    }
  }

  const aliasesByEntity = new Map<string, string[]>();
  for (const row of aliases ?? []) {
    const list = aliasesByEntity.get(row.entity_id) ?? [];
    list.push(row.alias);
    aliasesByEntity.set(row.entity_id, list);
  }

  const mentionsByEntity = new Map<
    string,
    Array<(typeof mentions extends Array<infer T> | null ? T : never)>
  >();
  for (const row of mentions ?? []) {
    const list = mentionsByEntity.get(row.entity_id) ?? [];
    list.push(row);
    mentionsByEntity.set(row.entity_id, list);
  }

  const allNodes: GraphNodeItem[] = (entities ?? []).map((entity) => {
    const entityMentions = mentionsByEntity.get(entity.id) ?? [];
    const memoryRefs: GraphMemoryRef[] = [];
    const seenMemoryIds = new Set<string>();
    const sourceRefSet = new Set<string>();

    for (const mention of entityMentions) {
      if (!seenMemoryIds.has(mention.memory_id)) {
        seenMemoryIds.add(mention.memory_id);
        const mem = memoryMap.get(mention.memory_id);
        if (mem) {
          memoryRefs.push(mem);
        }
      }
      for (const ref of mention.source_refs ?? []) {
        sourceRefSet.add(ref);
      }
    }

    return {
      id: entity.id,
      entityType: entity.entity_type,
      canonicalName: entity.canonical_name,
      description: entity.description,
      epistemicKind: entity.epistemic_kind,
      confidence: entity.confidence,
      aliases: aliasesByEntity.get(entity.id) ?? [],
      memoryCount: memoryRefs.length,
      memories: memoryRefs,
      sourceRefs: Array.from(sourceRefSet),
      matchedFilter: true,
      createdAt: entity.created_at,
      updatedAt: entity.updated_at,
    };
  });

  const searchNeedle = filters.q?.trim().toLowerCase() ?? "";
  const typeFilter = filters.type;
  const hasFilter = Boolean(searchNeedle || typeFilter);

  const primaryMatchIds = new Set<string>();
  for (const node of allNodes) {
    const typeMatches = !typeFilter || node.entityType === typeFilter;
    const textMatches =
      !searchNeedle ||
      node.canonicalName.toLowerCase().includes(searchNeedle) ||
      (node.description ?? "").toLowerCase().includes(searchNeedle) ||
      node.aliases.some((alias) => alias.toLowerCase().includes(searchNeedle));

    if (typeMatches && textMatches) {
      primaryMatchIds.add(node.id);
    }
  }

  // When searching by text only (no restrictive type filter), keep 1-hop neighbors so context remains visible.
  const visibleNodeIds = new Set<string>(primaryMatchIds);
  if (searchNeedle && !typeFilter) {
    for (const rel of relationships ?? []) {
      if (primaryMatchIds.has(rel.source_entity_id)) {
        visibleNodeIds.add(rel.target_entity_id);
      }
      if (primaryMatchIds.has(rel.target_entity_id)) {
        visibleNodeIds.add(rel.source_entity_id);
      }
    }
  }

  const visibleNodes = (
    hasFilter ? allNodes.filter((n) => visibleNodeIds.has(n.id)) : allNodes
  ).map((node) => ({
    ...node,
    matchedFilter: primaryMatchIds.has(node.id),
  }));

  const sourcesByRel = new Map<string, GraphEdgeSourceItem[]>();
  for (const source of relSources ?? []) {
    const list = sourcesByRel.get(source.relationship_id) ?? [];
    const mem = memoryMap.get(source.memory_id);
    list.push({
      memoryId: source.memory_id,
      memoryTitle: mem?.title ?? "Saved memory",
      occurredStart: mem?.occurredStart ?? null,
      epistemicKind: source.epistemic_kind,
      confidence: source.confidence,
      sourceRefs: source.source_refs ?? [],
    });
    sourcesByRel.set(source.relationship_id, list);
  }

  const visibleEdges: GraphEdgeItem[] = (relationships ?? [])
    .filter(
      (rel) =>
        visibleNodeIds.has(rel.source_entity_id) &&
        visibleNodeIds.has(rel.target_entity_id),
    )
    .map((rel) => ({
      id: rel.id,
      source: rel.source_entity_id,
      target: rel.target_entity_id,
      relationshipType: rel.relationship_type,
      epistemicKind: rel.epistemic_kind,
      confidence: rel.confidence,
      sources: sourcesByRel.get(rel.id) ?? [],
    }));

  const explicitCount = allNodes.filter(
    (item) => item.epistemicKind === "explicit_fact",
  ).length;
  const inferredCount = allNodes.length - explicitCount;

  return {
    nodes: visibleNodes,
    edges: visibleEdges,
    stats: {
      totalEntities: allNodes.length,
      totalRelationships: (relationships ?? []).length,
      explicitCount,
      inferredCount,
      reviewedExtractionsCount: reviewedCount ?? 0,
    },
  };
}

/**
 * Fetches full entity details, aliases, relationships, and originating memories
 * strictly scoped to `userId`. Returns `null` when the entity is missing or owned
 * by another user.
 */
export async function getUserGraphEntityDetail(
  supabase: SupabaseClient<Database>,
  userId: string,
  entityId: string,
): Promise<GraphEntityDetail | null> {
  const { data: entity, error } = await supabase
    .from("kg_entities")
    .select("*")
    .eq("id", entityId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    throw error;
  }
  if (!entity) {
    return null;
  }

  const graph = await getUserKnowledgeGraph(supabase, userId);
  const node = graph.nodes.find((item) => item.id === entityId);
  if (!node) {
    return null;
  }

  const nodeById = new Map(graph.nodes.map((item) => [item.id, item]));

  const outgoingRelationships = graph.edges
    .filter((edge) => edge.source === entityId)
    .map((edge) => {
      const target = nodeById.get(edge.target);
      return {
        id: edge.id,
        relationshipType: edge.relationshipType,
        epistemicKind: edge.epistemicKind,
        confidence: edge.confidence,
        targetEntity: {
          id: edge.target,
          entityType: target?.entityType ?? "topic",
          canonicalName: target?.canonicalName ?? "Unknown entity",
        },
        sources: edge.sources,
      };
    });

  const incomingRelationships = graph.edges
    .filter((edge) => edge.target === entityId)
    .map((edge) => {
      const source = nodeById.get(edge.source);
      return {
        id: edge.id,
        relationshipType: edge.relationshipType,
        epistemicKind: edge.epistemicKind,
        confidence: edge.confidence,
        sourceEntity: {
          id: edge.source,
          entityType: source?.entityType ?? "topic",
          canonicalName: source?.canonicalName ?? "Unknown entity",
        },
        sources: edge.sources,
      };
    });

  return {
    entity: node,
    outgoingRelationships,
    incomingRelationships,
  };
}
