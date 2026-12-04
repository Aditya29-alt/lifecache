"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { MemoryIndexStatusSummary } from "@/lib/memories/indexing";

interface MemoryIndexStatusCardProps {
  memoryId: string;
  initialStatus: MemoryIndexStatusSummary;
}

export function MemoryIndexStatusCard({
  memoryId,
  initialStatus,
}: MemoryIndexStatusCardProps) {
  const [status, setStatus] =
    useState<MemoryIndexStatusSummary>(initialStatus);
  const [isRetrying, setIsRetrying] = useState(false);

  async function handleReindex() {
    setIsRetrying(true);
    try {
      const response = await fetch(`/api/memories/${memoryId}/embed`, {
        method: "POST",
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        indexStatus?: MemoryIndexStatusSummary;
      } | null;

      if (payload?.indexStatus) {
        setStatus(payload.indexStatus);
      }

      if (!response.ok) {
        toast.error(payload?.error ?? "Failed to update search embeddings.");
        return;
      }

      toast.success("Search embeddings updated.");
    } catch {
      toast.error("Network error while updating search embeddings.");
    } finally {
      setIsRetrying(false);
    }
  }

  const isFailed = status.status === "failed";
  const isReady = status.status === "ready";

  return (
    <Card className={isFailed ? "border-amber-300 dark:border-amber-800" : ""}>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3.5">
        <div className="flex items-start gap-2.5 text-sm">
          {isFailed ? (
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
          ) : isReady ? (
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
          ) : (
            <Database className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          )}

          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">Semantic Search Index</span>
              <Badge variant={isFailed ? "destructive" : "secondary"}>
                {isReady
                  ? `Ready (${status.chunkCount} chunk${status.chunkCount === 1 ? "" : "s"})`
                  : isFailed
                    ? "Failed"
                    : status.status === "not_indexed"
                      ? "Not indexed"
                      : status.status}
              </Badge>
            </div>
            {status.error ? (
              <p className="text-xs text-destructive">{status.error}</p>
            ) : (
              <p className="text-xs text-muted-foreground">
                {isReady
                  ? "This memory and its reviewed AI extraction are searchable on /ask."
                  : "Generate embeddings so natural-language search can retrieve this memory."}
              </p>
            )}
          </div>
        </div>

        <Button
          type="button"
          variant={isFailed ? "default" : "outline"}
          size="sm"
          onClick={handleReindex}
          disabled={isRetrying}
        >
          {isRetrying ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <RefreshCw className="size-3.5" />
          )}
          {isFailed
            ? "Retry Embeddings"
            : isReady
              ? "Refresh Index"
              : "Generate Embeddings"}
        </Button>
      </CardContent>
    </Card>
  );
}
