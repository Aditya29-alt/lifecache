"use client";

import { useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Calendar,
  Loader2,
  Network,
  Pencil,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  ENTITY_TYPE_META,
  EntityTypeIcon,
  GraphEntityNode,
  type GraphFlowNodeData,
} from "@/components/graph/graph-entity-node";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import type { GraphRebuildSummary } from "@/lib/graph/builder";
import { computeForceGraphLayout } from "@/lib/graph/layout";
import type {
  GraphEntityDetail,
  KnowledgeGraphPayload,
} from "@/lib/graph/queries";
import { KG_ENTITY_TYPES } from "@/lib/schemas/graph";
import type { KgEntityType } from "@/lib/supabase/types";

const nodeTypes = {
  entity: GraphEntityNode,
};

interface KnowledgeGraphWorkspaceProps {
  initialGraph: KnowledgeGraphPayload;
  initialSchemaError?: string | null;
}

function formatShortDate(iso: string | null): string {
  if (!iso) return "Undated";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

export function KnowledgeGraphWorkspace({
  initialGraph,
  initialSchemaError = null,
}: KnowledgeGraphWorkspaceProps) {
  const [graph, setGraph] = useState<KnowledgeGraphPayload>(initialGraph);
  const [schemaError, setSchemaError] = useState<string | null>(
    initialSchemaError,
  );
  const [activeType, setActiveType] = useState<KgEntityType | "all">("all");
  const [searchInput, setSearchInput] = useState("");

  const [isLoadingGraph, setIsLoadingGraph] = useState(false);
  const [isRebuilding, setIsRebuilding] = useState(false);
  const [rebuildSummary, setRebuildSummary] =
    useState<GraphRebuildSummary | null>(null);
  const [draggedPositions, setDraggedPositions] = useState<
    Record<string, { x: number; y: number }>
  >({});

  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [entityDetail, setEntityDetail] = useState<GraphEntityDetail | null>(
    null,
  );
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);

  const [isEditingEntity, setIsEditingEntity] = useState(false);
  const [editName, setEditName] = useState("");
  const [editType, setEditType] = useState<KgEntityType>("person");
  const [editDescription, setEditDescription] = useState("");
  const [editAliasesText, setEditAliasesText] = useState("");
  const [isSavingEntity, setIsSavingEntity] = useState(false);

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteReferenceCount, setDeleteReferenceCount] = useState<
    number | null
  >(null);
  const [isDeletingEntity, setIsDeletingEntity] = useState(false);

  const layoutPositions = useMemo(
    () => computeForceGraphLayout(graph.nodes, graph.edges),
    [graph.nodes, graph.edges],
  );

  const flowNodes: Node<GraphFlowNodeData>[] = useMemo(
    () =>
      graph.nodes.map((node) => ({
        id: node.id,
        type: "entity",
        position: draggedPositions[node.id] ??
          layoutPositions[node.id] ?? { x: 0, y: 0 },
        data: {
          entityType: node.entityType,
          canonicalName: node.canonicalName,
          epistemicKind: node.epistemicKind,
          confidence: node.confidence,
          memoryCount: node.memoryCount,
          selected: selectedEntityId === node.id,
          matchedFilter: node.matchedFilter,
        },
      })),
    [graph.nodes, draggedPositions, layoutPositions, selectedEntityId],
  );

  const flowEdges: Edge[] = useMemo(
    () =>
      graph.edges.map((edge) => {
        const isInferred = edge.epistemicKind === "ai_interpretation";
        const isHighlighted =
          selectedEntityId !== null &&
          (edge.source === selectedEntityId || edge.target === selectedEntityId);

        return {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          label: edge.relationshipType,
          type: "smoothstep",
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 16,
            height: 16,
            color: isHighlighted ? "#38bdf8" : "#94a3b8",
          },
          style: {
            stroke: isHighlighted ? "#38bdf8" : "#64748b",
            strokeWidth: isHighlighted ? 2.2 : 1.5,
            strokeDasharray: isInferred ? "5 4" : undefined,
          },
          labelStyle: {
            fill: "#e2e8f0",
            fontSize: 10,
            fontWeight: 600,
          },
          labelBgStyle: {
            fill: "#0f172a",
            fillOpacity: 0.9,
          },
          labelBgPadding: [6, 3] as [number, number],
          labelBgBorderRadius: 4,
        };
      }),
    [graph.edges, selectedEntityId],
  );

  async function fetchGraphWithFilters(
    nextType: KgEntityType | "all",
    nextQuery: string,
  ) {
    setIsLoadingGraph(true);
    setSchemaError(null);
    try {
      const params = new URLSearchParams();
      if (nextType !== "all") {
        params.set("type", nextType);
      }
      if (nextQuery.trim()) {
        params.set("q", nextQuery.trim());
      }

      const qs = params.toString();
      const response = await fetch(`/api/graph${qs ? `?${qs}` : ""}`, {
        method: "GET",
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        graph?: KnowledgeGraphPayload;
      } | null;

      if (!response.ok || !payload?.graph) {
        setSchemaError(payload?.error ?? "Failed to load knowledge graph.");
        return;
      }

      setGraph(payload.graph);
    } catch {
      setSchemaError("Network error while loading knowledge graph.");
    } finally {
      setIsLoadingGraph(false);
    }
  }

  async function loadEntityDetails(entityId: string) {
    setSelectedEntityId(entityId);
    setIsEditingEntity(false);
    setIsLoadingDetail(true);
    try {
      const response = await fetch(`/api/graph/entities/${entityId}`, {
        method: "GET",
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        detail?: GraphEntityDetail;
      } | null;

      if (!response.ok || !payload?.detail) {
        toast.error(payload?.error ?? "Unable to load entity details.");
        setEntityDetail(null);
        return;
      }

      setEntityDetail(payload.detail);
      setEditName(payload.detail.entity.canonicalName);
      setEditType(payload.detail.entity.entityType);
      setEditDescription(payload.detail.entity.description ?? "");
      setEditAliasesText(payload.detail.entity.aliases.join(", "));
    } catch {
      toast.error("Network error while loading entity details.");
    } finally {
      setIsLoadingDetail(false);
    }
  }

  async function handleRebuildGraph() {
    setIsRebuilding(true);
    setSchemaError(null);
    try {
      const response = await fetch("/api/graph/rebuild", {
        method: "POST",
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        summary?: GraphRebuildSummary;
        graph?: KnowledgeGraphPayload;
      } | null;

      if (!response.ok || !payload?.graph) {
        const message = payload?.error ?? "Failed to rebuild knowledge graph.";
        setSchemaError(message);
        toast.error(message);
        return;
      }

      setRebuildSummary(payload.summary ?? null);
      setDraggedPositions({});

      if (activeType !== "all" || searchInput.trim()) {
        await fetchGraphWithFilters(activeType, searchInput);
      } else {
        setGraph(payload.graph);
      }

      if (selectedEntityId) {
        const stillExists = payload.graph.nodes.some(
          (item) => item.id === selectedEntityId,
        );
        if (stillExists) {
          void loadEntityDetails(selectedEntityId);
        } else {
          setSelectedEntityId(null);
          setEntityDetail(null);
        }
      }

      toast.success(
        `Graph rebuilt: ${payload.summary?.totalEntities ?? payload.graph.nodes.length} entities, ${payload.summary?.totalRelationships ?? payload.graph.edges.length} relationships.`,
      );
    } catch {
      toast.error("Network error while rebuilding knowledge graph.");
    } finally {
      setIsRebuilding(false);
    }
  }

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void fetchGraphWithFilters(activeType, searchInput);
  }

  function handleTypeSelect(nextType: KgEntityType | "all") {
    setActiveType(nextType);
    void fetchGraphWithFilters(nextType, searchInput);
  }

  async function handleSaveEntityEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!entityDetail) return;

    const trimmedName = editName.trim();
    if (!trimmedName) {
      toast.error("Entity name cannot be empty.");
      return;
    }

    const aliases = editAliasesText
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);

    setIsSavingEntity(true);
    try {
      const response = await fetch(
        `/api/graph/entities/${entityDetail.entity.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            canonicalName: trimmedName,
            entityType: editType,
            description: editDescription.trim() || null,
            aliases,
          }),
        },
      );

      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        detail?: GraphEntityDetail;
      } | null;

      if (!response.ok || !payload?.detail) {
        toast.error(payload?.error ?? "Failed to update entity.");
        return;
      }

      setEntityDetail(payload.detail);
      setIsEditingEntity(false);
      await fetchGraphWithFilters(activeType, searchInput);
      toast.success("Entity updated.");
    } catch {
      toast.error("Network error while saving entity.");
    } finally {
      setIsSavingEntity(false);
    }
  }

  async function handleDeleteEntity(force = false) {
    if (!entityDetail) return;
    setIsDeletingEntity(true);
    try {
      const response = await fetch(
        `/api/graph/entities/${entityDetail.entity.id}${force ? "?force=true" : ""}`,
        { method: "DELETE" },
      );
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        referenceCount?: number;
      } | null;

      if (response.status === 409) {
        setDeleteReferenceCount(payload?.referenceCount ?? 1);
        return;
      }

      if (!response.ok) {
        toast.error(payload?.error ?? "Failed to delete entity.");
        return;
      }

      setDeleteDialogOpen(false);
      setDeleteReferenceCount(null);
      setSelectedEntityId(null);
      setEntityDetail(null);
      await fetchGraphWithFilters(activeType, searchInput);
      toast.success("Entity deleted from knowledge graph.");
    } catch {
      toast.error("Network error while deleting entity.");
    } finally {
      setIsDeletingEntity(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Canonical Entities</CardDescription>
            <CardTitle className="text-2xl">
              {graph.stats.totalEntities}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Relationships</CardDescription>
            <CardTitle className="text-2xl">
              {graph.stats.totalRelationships}
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Explicit vs Inferred</CardDescription>
            <CardTitle className="text-lg">
              {graph.stats.explicitCount} explicit · {graph.stats.inferredCount}{" "}
              inferred
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Reviewed Extractions</CardDescription>
            <CardTitle className="text-2xl">
              {graph.stats.reviewedExtractionsCount}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <form
              onSubmit={handleSearchSubmit}
              className="flex flex-1 flex-wrap items-center gap-2"
            >
              <div className="relative min-w-[220px] flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="Search entities, roles, or aliases..."
                  aria-label="Filter graph entities"
                  className="pl-9"
                />
              </div>
              <Button type="submit" variant="secondary" disabled={isLoadingGraph}>
                {isLoadingGraph ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Search className="size-4" />
                )}
                Filter
              </Button>
              {(activeType !== "all" || searchInput.trim()) && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setActiveType("all");
                    setSearchInput("");
                    void fetchGraphWithFilters("all", "");
                  }}
                >
                  Reset
                </Button>
              )}
            </form>

            <Button
              type="button"
              onClick={handleRebuildGraph}
              disabled={isRebuilding}
            >
              {isRebuilding ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <RefreshCw className="size-4" />
              )}
              {isRebuilding ? "Rebuilding Graph..." : "Rebuild Graph"}
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleTypeSelect("all")}
              className={[
                "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                activeType === "all"
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
              ].join(" ")}
            >
              All Types
            </button>
            {KG_ENTITY_TYPES.map((typeKey) => {
              const meta = ENTITY_TYPE_META[typeKey];
              const isSelected = activeType === typeKey;
              return (
                <button
                  key={typeKey}
                  type="button"
                  onClick={() => handleTypeSelect(typeKey)}
                  className={[
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                    isSelected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
                  ].join(" ")}
                >
                  <EntityTypeIcon entityType={typeKey} className="size-3" />
                  {meta.label}
                </button>
              );
            })}
          </div>

          {rebuildSummary && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3.5 py-2 text-xs text-muted-foreground">
              <span>
                Processed{" "}
                <strong className="text-foreground">
                  {rebuildSummary.processedMemories}
                </strong>{" "}
                reviewed extraction(s): {rebuildSummary.syncedMemories} synced,{" "}
                {rebuildSummary.failedMemories} failed ·{" "}
                {rebuildSummary.totalEntities} entities,{" "}
                {rebuildSummary.totalRelationships} relationships.
              </span>
              {rebuildSummary.errors.length > 0 && (
                <span className="text-destructive">
                  {rebuildSummary.errors[0]?.message}
                </span>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {schemaError && (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="flex items-center gap-2.5 py-4 text-sm text-destructive">
            <AlertTriangle className="size-4 shrink-0" />
            <span>{schemaError}</span>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <Card className="overflow-hidden border-zinc-800 bg-zinc-950 text-zinc-50">
          {isLoadingGraph ? (
            <div className="flex h-[540px] flex-col items-center justify-center gap-2 text-sm text-zinc-400">
              <Loader2 className="size-6 animate-spin text-sky-400" />
              Loading your personal knowledge graph…
            </div>
          ) : graph.nodes.length === 0 ? (
            <div className="flex h-[460px] flex-col items-center justify-center gap-3 px-6 text-center">
              <div className="flex size-12 items-center justify-center rounded-full border border-zinc-800 bg-zinc-900">
                <Network className="size-5 text-sky-400" />
              </div>
              <div className="space-y-1">
                <p className="text-base font-medium text-zinc-100">
                  No knowledge graph entities match yet
                </p>
                <p className="mx-auto max-w-md text-sm text-zinc-400">
                  Only accepted or edited AI memory extractions are promoted into
                  your knowledge graph. Review an extraction on a memory detail
                  page or rebuild from existing reviewed memories.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {graph.stats.reviewedExtractionsCount > 0 && (
                  <Button
                    type="button"
                    onClick={handleRebuildGraph}
                    disabled={isRebuilding}
                  >
                    <Sparkles className="size-4" />
                    Build Graph from {graph.stats.reviewedExtractionsCount}{" "}
                    Reviewed Memor
                    {graph.stats.reviewedExtractionsCount === 1 ? "y" : "ies"}
                  </Button>
                )}
                <Button
                  variant="outline"
                  nativeButton={false}
                  render={<Link href="/timeline" />}
                >
                  Open Timeline
                </Button>
              </div>
            </div>
          ) : (
            <div className="h-[560px] w-full">
              <ReactFlow
                nodes={flowNodes}
                edges={flowEdges}
                nodeTypes={nodeTypes}
                fitView
                minZoom={0.25}
                maxZoom={2}
                className="dark bg-zinc-950"
                onNodeClick={(_event, node) => {
                  void loadEntityDetails(node.id);
                }}
                onNodeDragStop={(_event, node) => {
                  setDraggedPositions((prev) => ({
                    ...prev,
                    [node.id]: node.position,
                  }));
                }}
              >
                <Background color="#27272a" gap={20} />
                <Controls />
                <MiniMap
                  pannable
                  zoomable
                  nodeColor={(node) => {
                    const d = node.data as GraphFlowNodeData | undefined;
                    return (
                      ENTITY_TYPE_META[d?.entityType ?? "topic"]?.minimapColor ??
                      "#818cf8"
                    );
                  }}
                />
              </ReactFlow>
            </div>
          )}
        </Card>

        <Card className="h-fit">
          <CardHeader>
            <div className="flex items-start justify-between gap-2">
              <div>
                <CardTitle className="text-base">Entity Inspector</CardTitle>
                <CardDescription>
                  Click a node on the canvas to inspect provenance, memories,
                  and relationships.
                </CardDescription>
              </div>
              {entityDetail && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSelectedEntityId(null);
                    setEntityDetail(null);
                    setIsEditingEntity(false);
                  }}
                >
                  <X className="size-4" />
                </Button>
              )}
            </div>
          </CardHeader>

          <CardContent>
            {isLoadingDetail ? (
              <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                Loading entity details…
              </div>
            ) : !entityDetail ? (
              <div className="space-y-3 py-6 text-sm text-muted-foreground">
                <p>Select any node in the graph to inspect:</p>
                <ul className="list-disc space-y-1 pl-5 text-xs">
                  <li>Canonical name, entity type, and aliases</li>
                  <li>Explicit fact vs AI-inferred status &amp; confidence</li>
                  <li>Connected memories and source reference trails</li>
                  <li>Rename, alias editing, and safe reference-checked delete</li>
                </ul>
              </div>
            ) : isEditingEntity ? (
              <form onSubmit={handleSaveEntityEdit} className="space-y-3">
                <div className="space-y-1">
                  <label
                    htmlFor="entity-edit-name"
                    className="text-xs font-medium"
                  >
                    Canonical Name
                  </label>
                  <Input
                    id="entity-edit-name"
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    maxLength={200}
                    required
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="entity-edit-type"
                    className="text-xs font-medium"
                  >
                    Entity Type
                  </label>
                  <select
                    id="entity-edit-type"
                    value={editType}
                    onChange={(event) =>
                      setEditType(event.target.value as KgEntityType)
                    }
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
                  >
                    {KG_ENTITY_TYPES.map((typeKey) => (
                      <option key={typeKey} value={typeKey}>
                        {ENTITY_TYPE_META[typeKey].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="entity-edit-description"
                    className="text-xs font-medium"
                  >
                    Description / Role
                  </label>
                  <Textarea
                    id="entity-edit-description"
                    value={editDescription}
                    onChange={(event) => setEditDescription(event.target.value)}
                    rows={2}
                    maxLength={500}
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="entity-edit-aliases"
                    className="text-xs font-medium"
                  >
                    Aliases (comma-separated)
                  </label>
                  <Input
                    id="entity-edit-aliases"
                    value={editAliasesText}
                    onChange={(event) => setEditAliasesText(event.target.value)}
                    placeholder="e.g. Priya S., Dr. Priya"
                  />
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <Button type="submit" size="sm" disabled={isSavingEntity}>
                    {isSavingEntity ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Save className="size-3.5" />
                    )}
                    Save Changes
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setIsEditingEntity(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className="gap-1">
                      <EntityTypeIcon
                        entityType={entityDetail.entity.entityType}
                        className="size-3"
                      />
                      {ENTITY_TYPE_META[entityDetail.entity.entityType].label}
                    </Badge>
                    <Badge
                      variant={
                        entityDetail.entity.epistemicKind === "explicit_fact"
                          ? "secondary"
                          : "outline"
                      }
                    >
                      {entityDetail.entity.epistemicKind === "explicit_fact"
                        ? "Explicit Fact"
                        : "AI Inferred"}
                    </Badge>
                    {entityDetail.entity.confidence !== null && (
                      <Badge variant="outline">
                        {Math.round(entityDetail.entity.confidence * 100)}%
                        confidence
                      </Badge>
                    )}
                  </div>

                  <h3 className="text-lg font-semibold leading-snug">
                    {entityDetail.entity.canonicalName}
                  </h3>

                  {entityDetail.entity.description && (
                    <p className="text-sm text-muted-foreground">
                      {entityDetail.entity.description}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setIsEditingEntity(true)}
                    >
                      <Pencil className="size-3.5" />
                      Edit Entity
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      onClick={() => {
                        setDeleteReferenceCount(null);
                        setDeleteDialogOpen(true);
                      }}
                    >
                      <Trash2 className="size-3.5" />
                      Delete
                    </Button>
                  </div>
                </div>

                {entityDetail.entity.aliases.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-muted-foreground">
                      Aliases
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {entityDetail.entity.aliases.map((alias) => (
                        <Badge key={alias} variant="secondary" className="gap-1">
                          <Tag className="size-3" />
                          {alias}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                <Separator />

                <div className="space-y-2">
                  <p className="text-xs font-medium text-muted-foreground">
                    Originating Memories ({entityDetail.entity.memories.length})
                  </p>
                  {entityDetail.entity.memories.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No memory links remaining.
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {entityDetail.entity.memories.map((mem) => (
                        <li key={mem.id}>
                          <Link
                            href={`/memories/${mem.id}`}
                            className="flex items-center justify-between gap-2 rounded-md border bg-muted/30 px-2.5 py-2 text-xs transition-colors hover:bg-muted"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-medium text-foreground">
                                {mem.title}
                              </p>
                              <p className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                                <Calendar className="size-3" />
                                {formatShortDate(mem.occurredStart)}
                              </p>
                            </div>
                            <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {(entityDetail.outgoingRelationships.length > 0 ||
                  entityDetail.incomingRelationships.length > 0) && (
                  <>
                    <Separator />
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-muted-foreground">
                        Relationships (
                        {entityDetail.outgoingRelationships.length +
                          entityDetail.incomingRelationships.length}
                        )
                      </p>
                      <ul className="space-y-2">
                        {entityDetail.outgoingRelationships.map((rel) => (
                          <li
                            key={rel.id}
                            className="space-y-1 rounded-md border bg-muted/20 p-2 text-xs"
                          >
                            <div className="flex flex-wrap items-center gap-1.5 font-medium">
                              <Badge variant="secondary">
                                {rel.relationshipType}
                              </Badge>
                              <ArrowRight className="size-3 text-muted-foreground" />
                              <button
                                type="button"
                                className="text-left hover:underline"
                                onClick={() =>
                                  void loadEntityDetails(rel.targetEntity.id)
                                }
                              >
                                {rel.targetEntity.canonicalName}
                              </button>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span>
                                {rel.epistemicKind === "explicit_fact"
                                  ? "Explicit"
                                  : "AI inferred"}
                              </span>
                              {rel.confidence !== null && (
                                <span>
                                  · {Math.round(rel.confidence * 100)}%
                                </span>
                              )}
                              {rel.sources[0]?.sourceRefs.length ? (
                                <span>
                                  · {rel.sources[0].sourceRefs.join(", ")}
                                </span>
                              ) : null}
                            </div>
                          </li>
                        ))}
                        {entityDetail.incomingRelationships.map((rel) => (
                          <li
                            key={rel.id}
                            className="space-y-1 rounded-md border bg-muted/20 p-2 text-xs"
                          >
                            <div className="flex flex-wrap items-center gap-1.5 font-medium">
                              <button
                                type="button"
                                className="text-left hover:underline"
                                onClick={() =>
                                  void loadEntityDetails(rel.sourceEntity.id)
                                }
                              >
                                {rel.sourceEntity.canonicalName}
                              </button>
                              <ArrowRight className="size-3 text-muted-foreground" />
                              <Badge variant="secondary">
                                {rel.relationshipType}
                              </Badge>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span>
                                {rel.epistemicKind === "explicit_fact"
                                  ? "Explicit"
                                  : "AI inferred"}
                              </span>
                              {rel.confidence !== null && (
                                <span>
                                  · {Math.round(rel.confidence * 100)}%
                                </span>
                              )}
                              {rel.sources[0]?.sourceRefs.length ? (
                                <span>
                                  · {rel.sources[0].sourceRefs.join(", ")}
                                </span>
                              ) : null}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </>
                )}

                {entityDetail.entity.sourceRefs.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-muted-foreground">
                      Provenance Refs
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {entityDetail.entity.sourceRefs.join(", ")}
                    </p>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleteReferenceCount !== null
                ? "Entity Has Active Memory References"
                : "Delete Knowledge Graph Entity?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleteReferenceCount !== null
                ? `"${entityDetail?.entity.canonicalName}" is still linked to ${deleteReferenceCount} saved memor${deleteReferenceCount === 1 ? "y" : "ies"}. Removing it will delete its graph node and relationships without modifying your underlying memories.`
                : `Remove "${entityDetail?.entity.canonicalName}" from your knowledge graph. Your saved memories will not be deleted.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeletingEntity}>
              Cancel
            </AlertDialogCancel>
            {deleteReferenceCount !== null ? (
              <Button
                type="button"
                variant="destructive"
                onClick={() => void handleDeleteEntity(true)}
                disabled={isDeletingEntity}
              >
                {isDeletingEntity ? "Deleting..." : "Confirm Force Delete"}
              </Button>
            ) : (
              <Button
                type="button"
                variant="destructive"
                onClick={() => void handleDeleteEntity(false)}
                disabled={isDeletingEntity}
              >
                {isDeletingEntity ? "Checking..." : "Delete Entity"}
              </Button>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
