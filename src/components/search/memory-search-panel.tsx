"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Database,
  FileText,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  Sparkles,
  Tag,
} from "lucide-react";
import { toast } from "sonner";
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
import type { FailedMemoryIndexItem } from "@/lib/memories/indexing";
import type { SemanticSearchResultItem } from "@/lib/memories/search";

const EXAMPLE_QUERIES = [
  "What do I remember about Pune visits?",
  "What was my final year project?",
  "Memories with college friends",
  "Hackathon demos and deadlines",
];

interface MemorySearchPanelProps {
  initialIndexedCount: number;
  totalMemoryCount: number;
  initialFailedIndexes: FailedMemoryIndexItem[];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function renderHighlightedSnippet(
  snippet: string,
  matchedTerms: string[],
): ReactNode {
  const cleanTerms = Array.from(
    new Set(
      matchedTerms
        .map((term) => term.trim())
        .filter((term) => term.length >= 2),
    ),
  );

  if (cleanTerms.length === 0) {
    return snippet;
  }

  const regex = new RegExp(`(${cleanTerms.map(escapeRegExp).join("|")})`, "gi");
  const segments = snippet.split(regex);
  const lowerTermSet = new Set(cleanTerms.map((term) => term.toLowerCase()));

  return segments.map((segment, index) => {
    if (lowerTermSet.has(segment.toLowerCase())) {
      return (
        <mark
          key={`${segment}-${index}`}
          className="rounded bg-amber-200/80 px-1 py-0.5 font-medium text-foreground dark:bg-amber-500/30"
        >
          {segment}
        </mark>
      );
    }
    return <span key={`${segment}-${index}`}>{segment}</span>;
  });
}

function formatMemoryDate(occurredStart: string | null): string {
  if (!occurredStart) {
    return "Undated";
  }
  const parsed = new Date(occurredStart);
  if (Number.isNaN(parsed.getTime())) {
    return occurredStart;
  }
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(parsed);
}

export function MemorySearchPanel({
  initialIndexedCount,
  totalMemoryCount,
  initialFailedIndexes,
}: MemorySearchPanelProps) {
  const [query, setQuery] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [showFilters, setShowFilters] = useState(false);

  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [lastSearchedQuery, setLastSearchedQuery] = useState("");
  const [results, setResults] = useState<SemanticSearchResultItem[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [indexedCount, setIndexedCount] = useState(initialIndexedCount);
  const [failedIndexes, setFailedIndexes] =
    useState<FailedMemoryIndexItem[]>(initialFailedIndexes);
  const [isSyncingAll, setIsSyncingAll] = useState(false);
  const [retryingMemoryId, setRetryingMemoryId] = useState<string | null>(null);

  const unindexedCount = Math.max(0, totalMemoryCount - indexedCount);

  async function executeSearch(searchTerm: string) {
    const trimmed = searchTerm.trim();
    if (!trimmed) {
      setSearchError("Enter a question or phrase to search your memories.");
      return;
    }

    setIsSearching(true);
    setSearchError(null);
    setHasSearched(true);
    setLastSearchedQuery(trimmed);

    try {
      const params = new URLSearchParams({ q: trimmed });
      if (startDate.trim()) {
        params.set("startDate", startDate.trim());
      }
      if (endDate.trim()) {
        params.set("endDate", endDate.trim());
      }

      const response = await fetch(`/api/search?${params.toString()}`, {
        method: "GET",
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        results?: SemanticSearchResultItem[];
      } | null;

      if (!response.ok) {
        const message =
          payload?.error ?? "Unable to search your memories right now.";
        setSearchError(message);
        setResults([]);
        return;
      }

      setResults(payload?.results ?? []);
    } catch {
      setSearchError("Network error while running semantic search.");
      setResults([]);
    } finally {
      setIsSearching(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void executeSearch(query);
  }

  function handleExampleClick(example: string) {
    setQuery(example);
    void executeSearch(example);
  }

  async function handleRetryMemory(memoryId: string) {
    setRetryingMemoryId(memoryId);
    try {
      const response = await fetch(`/api/memories/${memoryId}/embed`, {
        method: "POST",
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        result?: { status?: string };
      } | null;

      if (!response.ok) {
        toast.error(payload?.error ?? "Failed to retry memory embedding.");
        return;
      }

      setFailedIndexes((prev) =>
        prev.filter((item) => item.memoryId !== memoryId),
      );
      toast.success("Memory embeddings generated.");
    } catch {
      toast.error("Network error while retrying embeddings.");
    } finally {
      setRetryingMemoryId(null);
    }
  }

  async function handleSyncPendingOrFailed() {
    setIsSyncingAll(true);
    try {
      const response = await fetch("/api/search/reindex", {
        method: "POST",
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        processed?: number;
        succeeded?: number;
        failed?: number;
      } | null;

      if (!response.ok) {
        toast.error(payload?.error ?? "Could not index memories right now.");
        return;
      }

      const succeeded = payload?.succeeded ?? 0;
      const failed = payload?.failed ?? 0;
      if (succeeded > 0) {
        setIndexedCount((prev) => Math.min(totalMemoryCount, prev + succeeded));
        toast.success(
          `Indexed ${succeeded} memor${succeeded === 1 ? "y" : "ies"} for semantic search.`,
        );
      } else if ((payload?.processed ?? 0) === 0) {
        toast.info("All recent memories are already indexed.");
      }

      if (failed > 0) {
        toast.warning(
          `${failed} memor${failed === 1 ? "y" : "ies"} failed to embed and can be retried.`,
        );
      } else if (succeeded > 0) {
        setFailedIndexes([]);
      }

      if (lastSearchedQuery) {
        void executeSearch(lastSearchedQuery);
      }
    } catch {
      toast.error("Network error while indexing memories.");
    } finally {
      setIsSyncingAll(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Sparkles className="size-4 text-primary" />
                Ask Your Memory Vault
              </CardTitle>
              <CardDescription className="mt-1">
                Search by meaning, people, places, events, and evidence—even
                when exact keywords differ.
              </CardDescription>
            </div>
            <Badge variant="outline" className="gap-1.5">
              <Database className="size-3" />
              {indexedCount} / {totalMemoryCount} indexed
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Ask a question or describe a memory..."
                  aria-label="Search memories"
                  maxLength={500}
                  className="h-10 pl-9"
                  disabled={isSearching}
                />
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="submit"
                  disabled={isSearching}
                  className="h-10 px-5"
                >
                  {isSearching ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      Searching
                    </>
                  ) : (
                    <>
                      <Search className="size-4" />
                      Search
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="h-10"
                  onClick={() => setShowFilters((prev) => !prev)}
                >
                  {showFilters ? "Hide Dates" : "Date Range"}
                </Button>
              </div>
            </div>

            {showFilters && (
              <div className="grid gap-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label
                    htmlFor="search-start-date"
                    className="text-xs font-medium text-muted-foreground"
                  >
                    From date
                  </label>
                  <Input
                    id="search-start-date"
                    type="date"
                    value={startDate}
                    onChange={(event) => setStartDate(event.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="search-end-date"
                    className="text-xs font-medium text-muted-foreground"
                  >
                    To date
                  </label>
                  <Input
                    id="search-end-date"
                    type="date"
                    value={endDate}
                    onChange={(event) => setEndDate(event.target.value)}
                  />
                </div>
              </div>
            )}
          </form>

          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">
              Try asking:
            </p>
            <div className="flex flex-wrap gap-2">
              {EXAMPLE_QUERIES.map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => handleExampleClick(example)}
                  disabled={isSearching}
                  className="rounded-full border bg-background px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:bg-muted hover:text-foreground disabled:opacity-50"
                >
                  {example}
                </button>
              ))}
            </div>
          </div>

          {unindexedCount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3.5 py-2.5 text-sm">
              <div className="flex items-center gap-2 text-muted-foreground">
                <CheckCircle2 className="size-4 text-primary" />
                <span>
                  {unindexedCount} saved memor
                  {unindexedCount === 1 ? "y is" : "ies are"} not indexed for
                  semantic search yet.
                </span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleSyncPendingOrFailed}
                disabled={isSyncingAll}
              >
                {isSyncingAll ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="size-3.5" />
                )}
                Index Pending Memories
              </Button>
            </div>
          )}

          {failedIndexes.length > 0 && (
            <div className="space-y-2 rounded-lg border border-amber-300/80 bg-amber-50/70 p-3.5 dark:border-amber-800 dark:bg-amber-950/30">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-sm font-medium text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="size-4" />
                  {failedIndexes.length} memor
                  {failedIndexes.length === 1 ? "y" : "ies"} failed embedding
                  generation
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleSyncPendingOrFailed}
                  disabled={isSyncingAll}
                >
                  {isSyncingAll ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="size-3.5" />
                  )}
                  Retry All
                </Button>
              </div>
              <ul className="space-y-1.5 text-xs">
                {failedIndexes.map((item) => (
                  <li
                    key={item.memoryId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border bg-background/80 px-2.5 py-1.5"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-medium text-foreground">
                        {item.memoryTitle}
                      </span>
                      {item.error && (
                        <span className="ml-2 text-muted-foreground">
                          — {item.error}
                        </span>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={retryingMemoryId === item.memoryId}
                      onClick={() => handleRetryMemory(item.memoryId)}
                    >
                      {retryingMemoryId === item.memoryId ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="size-3.5" />
                      )}
                      Retry
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      {searchError && (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="flex items-center gap-2.5 py-4 text-sm text-destructive">
            <AlertTriangle className="size-4 shrink-0" />
            <span>{searchError}</span>
          </CardContent>
        </Card>
      )}

      {isSearching && (
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-2 py-10 text-center">
            <Loader2 className="size-6 animate-spin text-primary" />
            <p className="text-sm font-medium">
              Embedding query and searching your private vault…
            </p>
            <p className="text-xs text-muted-foreground">
              Combining Gemini vector similarity with PostgreSQL keyword ranking
            </p>
          </CardContent>
        </Card>
      )}

      {!isSearching && hasSearched && !searchError && results.length === 0 && (
        <Card>
          <CardContent className="space-y-3 py-10 text-center">
            <p className="text-base font-medium">
              No matching memories found for &ldquo;{lastSearchedQuery}&rdquo;
            </p>
            <p className="mx-auto max-w-md text-sm text-muted-foreground">
              Try broader wording, remove date filters, or ensure your older
              memories and reviewed AI extractions have been indexed.
            </p>
            {unindexedCount > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleSyncPendingOrFailed}
                disabled={isSyncingAll}
              >
                <RefreshCw className="size-3.5" />
                Index Pending Memories ({unindexedCount})
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {!isSearching && results.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>
              Found <strong className="text-foreground">{results.length}</strong>{" "}
              matching memor{results.length === 1 ? "y" : "ies"} for &ldquo;
              {lastSearchedQuery}&rdquo;
            </span>
          </div>

          {results.map((result) => {
            const relevancePercent = Math.max(
              1,
              Math.min(100, Math.round(result.combinedScore * 100)),
            );

            return (
              <Card
                key={result.memoryId}
                className="transition-colors hover:border-primary/40"
              >
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <CardTitle className="text-base">
                        <Link
                          href={`/memories/${result.memoryId}`}
                          className="hover:underline"
                        >
                          {result.title}
                        </Link>
                      </CardTitle>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="size-3.5" />
                          {formatMemoryDate(result.occurredStart)}
                        </span>
                        {result.location && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="size-3.5" />
                            {result.location}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="secondary">
                        {relevancePercent}% relevance
                      </Badge>
                      <Badge variant="outline">
                        {result.matchSource === "evidence"
                          ? "Evidence match"
                          : "Memory match"}
                      </Badge>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-3 pt-0">
                  <div className="rounded-md border bg-muted/35 p-3 text-sm leading-relaxed text-foreground">
                    {renderHighlightedSnippet(
                      result.matchedSnippet,
                      result.matchedTerms,
                    )}
                  </div>

                  {result.matchedEvidence.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-muted-foreground">
                        Matched evidence sources
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {result.matchedEvidence.map((evidence) => (
                          <Link
                            key={evidence.captureId}
                            href={`/memories/${result.memoryId}`}
                            className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1 text-xs transition-colors hover:bg-muted"
                          >
                            <FileText className="size-3.5 text-muted-foreground" />
                            <span className="font-medium">{evidence.title}</span>
                            <span className="text-muted-foreground">
                              ({evidence.sourceType})
                            </span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}

                  {result.tags.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Tag className="size-3.5 text-muted-foreground" />
                      {result.tags.map((tag) => (
                        <Badge key={tag} variant="outline" className="text-xs">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  )}

                  <Separator />

                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      Semantic {(result.semanticScore * 100).toFixed(0)}% ·
                      Keyword {(result.lexicalScore * 100).toFixed(0)}% ·{" "}
                      {result.matchingChunkCount} matched chunk
                      {result.matchingChunkCount === 1 ? "" : "s"}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      nativeButton={false}
                      render={<Link href={`/memories/${result.memoryId}`} />}
                    >
                      Open Memory
                      <ArrowUpRight className="size-3.5" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
