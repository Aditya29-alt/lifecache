import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CalendarOff,
  Clock,
  MapPin,
  Paperclip,
  Pencil,
} from "lucide-react";
import { EvidenceGallery } from "@/components/memories/evidence-gallery";
import { MemoryAiAnalysis } from "@/components/memories/memory-ai-analysis";
import { MemoryCardActions } from "@/components/memories/memory-card-actions";
import { MemoryIndexStatusCard } from "@/components/memories/memory-index-status-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { getUserMemoryExtraction } from "@/lib/memories/analysis";
import { listMemoryEvidenceWithUrls } from "@/lib/memories/evidence";
import { getMemoryIndexStatus } from "@/lib/memories/indexing";
import {
  formatMemoryCreatedAt,
  formatMemoryEventDate,
  getUserMemoryById,
} from "@/lib/memories/queries";
import { memoryIdSchema } from "@/lib/schemas/memory";
import { createClient } from "@/lib/supabase/server";

interface MemoryDetailPageProps {
  params: Promise<{ id: string }>;
}

async function MemoryDetailLoader({ params }: MemoryDetailPageProps) {
  await connection();
  const { id } = await params;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/memories/${id}`)}`);
  }

  const parsedId = memoryIdSchema.safeParse(id);
  if (!parsedId.success) {
    return (
      <Card className="border-destructive/40 bg-destructive/5">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <AlertTriangle className="size-4 text-destructive" />
            Memory not found
          </CardTitle>
          <CardDescription>
            The provided memory identifier is invalid.
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href="/timeline" />}
          >
            <ArrowLeft className="size-3.5" />
            Back to Timeline
          </Button>
        </CardFooter>
      </Card>
    );
  }

  let memory = null;
  let loadError: string | null = null;
  try {
    memory = await getUserMemoryById(supabase, user.id, parsedId.data);
  } catch (err) {
    loadError =
      err instanceof Error ? err.message : "Unable to load this memory.";
  }

  if (loadError) {
    return (
      <Card className="border-destructive/40 bg-destructive/5">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base text-destructive">
            <AlertTriangle className="size-4" />
            Failed to load memory
          </CardTitle>
          <CardDescription>{loadError}</CardDescription>
        </CardHeader>
        <CardFooter>
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href="/timeline" />}
          >
            <ArrowLeft className="size-3.5" />
            Back to Timeline
          </Button>
        </CardFooter>
      </Card>
    );
  }

  if (!memory) {
    return (
      <Card className="border-dashed">
        <CardHeader>
          <CardTitle className="text-base">Memory not found</CardTitle>
          <CardDescription>
            This memory does not exist or you do not have permission to view it.
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href="/timeline" />}
          >
            <ArrowLeft className="size-3.5" />
            Back to Timeline
          </Button>
        </CardFooter>
      </Card>
    );
  }

  const [evidence, extractionResult, indexStatus] = await Promise.all([
    listMemoryEvidenceWithUrls(supabase, user.id, memory.id).catch(() => []),
    getUserMemoryExtraction(supabase, user.id, memory.id).catch(() => ({
      analysis: null,
      schemaReady: false,
    })),
    getMemoryIndexStatus(supabase, user.id, memory.id).catch(() => ({
      memoryId: memory.id,
      captureId: null,
      status: "not_indexed" as const,
      error: null,
      chunkCount: 0,
      updatedAt: null,
    })),
  ]);

  const formattedDate = formatMemoryEventDate(memory.occurred_start);
  const formattedCreated = formatMemoryCreatedAt(memory.created_at);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          variant="ghost"
          size="sm"
          nativeButton={false}
          render={<Link href="/timeline" />}
        >
          <ArrowLeft className="size-3.5" />
          Back to Timeline
        </Button>

        <MemoryCardActions
          memoryId={memory.id}
          memoryTitle={memory.title}
          redirectOnDelete="/timeline"
        />
      </div>

      <Card className="border-border/70">
        <CardHeader className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {formattedDate ? (
              <Badge variant="secondary" className="gap-1.5">
                <Calendar className="size-3" />
                {formattedDate}
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="gap-1.5 border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
              >
                <CalendarOff className="size-3" />
                Date unknown
              </Badge>
            )}

            <Badge variant="outline" className="gap-1.5">
              <Paperclip className="size-3" />
              {evidence.length} evidence item(s)
            </Badge>
          </div>

          <CardTitle className="text-2xl">{memory.title}</CardTitle>

          {memory.location && (
            <p className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
              <MapPin className="size-3.5" />
              {memory.location}
            </p>
          )}
        </CardHeader>

        <CardContent className="space-y-6">
          <p className="whitespace-pre-wrap text-sm leading-7 text-foreground/90">
            {memory.summary}
          </p>

          {memory.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {memory.tags.map((tag) => (
                <Badge
                  key={tag}
                  variant="outline"
                  className="text-xs font-normal"
                >
                  #{tag}
                </Badge>
              ))}
            </div>
          )}

          <Separator />

          {evidence.length > 0 ? (
            <EvidenceGallery items={evidence} />
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
              <span>No images or PDFs attached to this memory yet.</span>
              <Button
                variant="outline"
                size="sm"
                nativeButton={false}
                render={<Link href={`/memories/${memory.id}/edit`} />}
              >
                <Pencil className="size-3.5" />
                Attach Evidence
              </Button>
            </div>
          )}
        </CardContent>

        <CardFooter className="border-t border-border/50 pt-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Clock className="size-3" />
            Created {formattedCreated} UTC
          </span>
        </CardFooter>
      </Card>

      <MemoryAiAnalysis
        memoryId={memory.id}
        initialAnalysis={extractionResult.analysis}
        schemaReady={extractionResult.schemaReady}
      />

      <MemoryIndexStatusCard
        memoryId={memory.id}
        initialStatus={indexStatus}
      />
    </div>
  );
}

export default function MemoryDetailPage({ params }: MemoryDetailPageProps) {
  return (
    <div className="mx-auto w-full max-w-3xl">
      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border border-border bg-muted/40" />
        }
      >
        <MemoryDetailLoader params={params} />
      </Suspense>
    </div>
  );
}
