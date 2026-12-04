import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import {
  AlertTriangle,
  Calendar,
  CalendarOff,
  ChevronLeft,
  ChevronRight,
  Clock,
  Layers,
  Plus,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import TimelineLoading from "@/app/(app)/timeline/loading";
import { MemoryCard } from "@/components/memories/memory-card";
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
import { listEvidenceMapForMemories } from "@/lib/memories/evidence";
import {
  listUserMemories,
  partitionMemoriesByDate,
} from "@/lib/memories/queries";
import { listMemoriesQuerySchema } from "@/lib/schemas/memory";
import { createClient } from "@/lib/supabase/server";

const TIMELINE_PAGE_SIZE = 12;

interface TimelinePageProps {
  searchParams: Promise<{ page?: string }>;
}

async function TimelineWorkspace({ searchParams }: TimelinePageProps) {
  await connection();
  const params = await searchParams;
  const parsedQuery = listMemoriesQuerySchema.safeParse({
    page: params.page,
    limit: TIMELINE_PAGE_SIZE,
  });
  const currentPage = parsedQuery.success ? parsedQuery.data.page : 1;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  let listResult: Awaited<ReturnType<typeof listUserMemories>> | null = null;
  let loadError: string | null = null;

  try {
    listResult = await listUserMemories(supabase, user.id, {
      page: currentPage,
      limit: TIMELINE_PAGE_SIZE,
    });
  } catch (err) {
    loadError =
      err instanceof Error
        ? err.message
        : "Unable to load memories from Supabase.";
  }

  const capturesResult = await supabase
    .from("captures")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .in("source_type", ["image", "document"]);

  const schemaReady = loadError === null && !capturesResult.error;
  const captureCount = capturesResult.count ?? 0;
  const memories = listResult?.memories ?? [];
  const pagination = listResult?.pagination ?? {
    page: currentPage,
    limit: TIMELINE_PAGE_SIZE,
    total: 0,
    totalPages: 0,
    hasMore: false,
  };

  const { dated, undated } = partitionMemoriesByDate(memories);
  const evidenceMap =
    memories.length > 0
      ? await listEvidenceMapForMemories(
          supabase,
          user.id,
          memories.map((m) => m.id),
        ).catch(() => new Map())
      : new Map();

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">
              Memory Timeline
            </h1>
            <Badge variant={schemaReady ? "secondary" : "outline"}>
              {schemaReady ? "RLS Connected" : "Connection Issue"}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            Signed in as {user.email}. Chronological memories and undated
            entries are isolated to your account.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href="/api/health" />}
          >
            Inspect Health API
          </Button>
          <Button
            size="sm"
            nativeButton={false}
            render={<Link href="/memories/new" />}
          >
            <Plus className="size-3.5" />
            New Memory
          </Button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-2">
              <Clock className="size-4" />
              Saved Memories
            </CardDescription>
            <CardTitle className="text-3xl font-semibold">
              {pagination.total}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Ordered newest first, with undated items grouped separately
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-2">
              <Layers className="size-4" />
              Captured Fragments
            </CardDescription>
            <CardTitle className="text-3xl font-semibold">
              {captureCount}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Evidence artifacts linked to your vault
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-2">
              <ShieldCheck className="size-4" />
              Isolation Status
            </CardDescription>
            <CardTitle className="text-lg font-semibold">
              Per-User RLS
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Private Storage bucket &amp; queries scoped by auth.uid()
          </CardContent>
        </Card>
      </div>

      {loadError ? (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-destructive">
              <AlertTriangle className="size-4" />
              Failed to load memories
            </CardTitle>
            <CardDescription>
              {loadError}. Confirm that your Supabase migrations are applied and
              try again.
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={<Link href="/timeline" />}
            >
              <RefreshCw className="size-3.5" />
              Retry
            </Button>
          </CardFooter>
        </Card>
      ) : pagination.total === 0 ? (
        <Card className="border-dashed">
          <CardHeader>
            <CardTitle className="text-base">No memories recorded yet</CardTitle>
            <CardDescription>
              Start building your chronological vault by recording your first
              experience. If you do not remember the exact date, leave it blank
              and LifeCache will keep it clearly marked as undated.
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <Button
              nativeButton={false}
              render={<Link href="/memories/new" />}
            >
              <Plus className="size-4" />
              Create Your First Memory
            </Button>
          </CardFooter>
        </Card>
      ) : memories.length === 0 ? (
        <Card className="border-dashed">
          <CardHeader>
            <CardTitle className="text-base">
              No memories on page {currentPage}
            </CardTitle>
            <CardDescription>
              This page is beyond the end of your timeline. Return to page 1 to
              view your saved memories.
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link href="/timeline" />}
            >
              Go to Page 1
            </Button>
          </CardFooter>
        </Card>
      ) : (
        <div className="space-y-8">
          {dated.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
                  <Calendar className="size-4 text-muted-foreground" />
                  Chronological Memories
                </h2>
                <Badge variant="secondary">{dated.length}</Badge>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                {dated.map((memory) => (
                  <MemoryCard
                    key={memory.id}
                    memory={memory}
                    evidence={evidenceMap.get(memory.id)}
                  />
                ))}
              </div>
            </section>
          )}

          {dated.length > 0 && undated.length > 0 && <Separator />}

          {undated.length > 0 && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
                    <CalendarOff className="size-4 text-muted-foreground" />
                    Undated Memories
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Dates unknown — ordered by creation time without invented
                    dates.
                  </p>
                </div>
                <Badge variant="outline">{undated.length}</Badge>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                {undated.map((memory) => (
                  <MemoryCard
                    key={memory.id}
                    memory={memory}
                    evidence={evidenceMap.get(memory.id)}
                  />
                ))}
              </div>
            </section>
          )}

          {pagination.totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
              <p className="text-sm text-muted-foreground">
                Page {pagination.page} of {pagination.totalPages} (
                {pagination.total} total)
              </p>
              <div className="flex items-center gap-2">
                {pagination.page > 1 ? (
                  <Button
                    variant="outline"
                    size="sm"
                    nativeButton={false}
                    render={
                      <Link href={`/timeline?page=${pagination.page - 1}`} />
                    }
                  >
                    <ChevronLeft className="size-4" />
                    Previous
                  </Button>
                ) : (
                  <Button variant="outline" size="sm" disabled>
                    <ChevronLeft className="size-4" />
                    Previous
                  </Button>
                )}

                {pagination.hasMore ? (
                  <Button
                    variant="outline"
                    size="sm"
                    nativeButton={false}
                    render={
                      <Link href={`/timeline?page=${pagination.page + 1}`} />
                    }
                  >
                    Next
                    <ChevronRight className="size-4" />
                  </Button>
                ) : (
                  <Button variant="outline" size="sm" disabled>
                    Next
                    <ChevronRight className="size-4" />
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function TimelinePage({ searchParams }: TimelinePageProps) {
  return (
    <Suspense fallback={<TimelineLoading />}>
      <TimelineWorkspace searchParams={searchParams} />
    </Suspense>
  );
}
