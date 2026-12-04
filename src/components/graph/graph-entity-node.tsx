"use client";

import { Handle, Position, type NodeProps } from "@xyflow/react";
import {
  Building2,
  Calendar,
  FileCheck2,
  Hash,
  MapPin,
  User,
} from "lucide-react";
import type { KgEntityType, KgEpistemicKind } from "@/lib/supabase/types";

export interface GraphFlowNodeData extends Record<string, unknown> {
  entityType: KgEntityType;
  canonicalName: string;
  epistemicKind: KgEpistemicKind;
  confidence: number | null;
  memoryCount: number;
  selected: boolean;
  matchedFilter: boolean;
}

export const ENTITY_TYPE_META: Record<
  KgEntityType,
  {
    label: string;
    borderClass: string;
    badgeClass: string;
    glowClass: string;
    minimapColor: string;
  }
> = {
  person: {
    label: "Person",
    borderClass: "border-sky-500/70 bg-sky-950/75 text-sky-50",
    badgeClass: "bg-sky-500/20 text-sky-200 border-sky-400/30",
    glowClass: "ring-sky-400/60",
    minimapColor: "#38bdf8",
  },
  place: {
    label: "Place",
    borderClass: "border-emerald-500/70 bg-emerald-950/75 text-emerald-50",
    badgeClass: "bg-emerald-500/20 text-emerald-200 border-emerald-400/30",
    glowClass: "ring-emerald-400/60",
    minimapColor: "#34d399",
  },
  event: {
    label: "Event",
    borderClass: "border-amber-500/70 bg-amber-950/75 text-amber-50",
    badgeClass: "bg-amber-500/20 text-amber-200 border-amber-400/30",
    glowClass: "ring-amber-400/60",
    minimapColor: "#fbbf24",
  },
  organization: {
    label: "Organization",
    borderClass: "border-violet-500/70 bg-violet-950/75 text-violet-50",
    badgeClass: "bg-violet-500/20 text-violet-200 border-violet-400/30",
    glowClass: "ring-violet-400/60",
    minimapColor: "#a78bfa",
  },
  topic: {
    label: "Topic",
    borderClass: "border-indigo-500/70 bg-indigo-950/75 text-indigo-50",
    badgeClass: "bg-indigo-500/20 text-indigo-200 border-indigo-400/30",
    glowClass: "ring-indigo-400/60",
    minimapColor: "#818cf8",
  },
  fact: {
    label: "Important Fact",
    borderClass: "border-rose-500/70 bg-rose-950/75 text-rose-50",
    badgeClass: "bg-rose-500/20 text-rose-200 border-rose-400/30",
    glowClass: "ring-rose-400/60",
    minimapColor: "#fb7185",
  },
};

export function EntityTypeIcon({
  entityType,
  className = "size-3.5",
}: {
  entityType: KgEntityType;
  className?: string;
}) {
  switch (entityType) {
    case "person":
      return <User className={className} />;
    case "place":
      return <MapPin className={className} />;
    case "event":
      return <Calendar className={className} />;
    case "organization":
      return <Building2 className={className} />;
    case "topic":
      return <Hash className={className} />;
    case "fact":
      return <FileCheck2 className={className} />;
  }
}

export function GraphEntityNode({ data }: NodeProps) {
  const nodeData = data as GraphFlowNodeData;
  const meta = ENTITY_TYPE_META[nodeData.entityType] ?? ENTITY_TYPE_META.topic;
  const isInferred = nodeData.epistemicKind === "ai_interpretation";

  return (
    <div
      className={[
        "min-w-[165px] max-w-[230px] rounded-xl border px-3 py-2.5 shadow-lg backdrop-blur-sm transition-all",
        meta.borderClass,
        isInferred ? "border-dashed" : "border-solid",
        nodeData.selected ? `ring-2 ${meta.glowClass} scale-[1.03]` : "",
        nodeData.matchedFilter ? "opacity-100" : "opacity-55",
      ].join(" ")}
    >
      <Handle
        type="target"
        position={Position.Top}
        className="!size-2 !border-0 !bg-zinc-400/70"
      />

      <div className="flex items-center justify-between gap-2 text-[10px] font-medium uppercase tracking-wider">
        <span
          className={[
            "inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5",
            meta.badgeClass,
          ].join(" ")}
        >
          <EntityTypeIcon entityType={nodeData.entityType} className="size-3" />
          {meta.label}
        </span>
        <span className="text-zinc-300/80">
          {nodeData.memoryCount}m
        </span>
      </div>

      <p className="mt-1.5 line-clamp-2 text-xs font-semibold leading-snug text-zinc-50">
        {nodeData.canonicalName}
      </p>

      <div className="mt-1.5 flex items-center justify-between text-[10px] text-zinc-300/80">
        <span>{isInferred ? "AI inferred" : "Explicit"}</span>
        {nodeData.confidence !== null && (
          <span>{Math.round(nodeData.confidence * 100)}%</span>
        )}
      </div>

      <Handle
        type="source"
        position={Position.Bottom}
        className="!size-2 !border-0 !bg-zinc-400/70"
      />
    </div>
  );
}
