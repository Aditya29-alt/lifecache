"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  GitBranch,
  Lightbulb,
  Loader2,
  MapPin,
  Pencil,
  RefreshCw,
  Save,
  Sparkles,
  Tag,
  Trash2,
  Users,
  X,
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
import { Textarea } from "@/components/ui/textarea";
import type { MemoryAnalysisRecord } from "@/lib/memories/analysis";
import type {
  EpistemicKind,
  MemoryExtractionPayload,
} from "@/lib/schemas/extraction";

interface MemoryAiAnalysisProps {
  memoryId: string;
  initialAnalysis: MemoryAnalysisRecord | null;
  schemaReady: boolean;
}

function KindBadge({ kind }: { kind: EpistemicKind }) {
  if (kind === "explicit_fact") {
    return (
      <Badge variant="secondary" className="text-[10px]">
        Explicit Fact
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className="border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-700 dark:text-amber-300"
    >
      AI Interpretation
    </Badge>
  );
}

function SourceRefsLine({ refs }: { refs: string[] }) {
  if (refs.length === 0) {
    return null;
  }
  return (
    <p className="text-[11px] text-muted-foreground">
      Sources: {refs.join(", ")}
    </p>
  );
}

function cloneExtraction(
  payload: MemoryExtractionPayload,
): MemoryExtractionPayload {
  return JSON.parse(JSON.stringify(payload)) as MemoryExtractionPayload;
}

function parseCommaList(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  );
}

export function MemoryAiAnalysis({
  memoryId,
  initialAnalysis,
  schemaReady,
}: MemoryAiAnalysisProps) {
  const router = useRouter();
  const inFlightRef = useRef(false);

  const [analysis, setAnalysis] = useState<MemoryAnalysisRecord | null>(
    initialAnalysis,
  );
  const [analyzing, setAnalyzing] = useState(false);
  const [savingReview, setSavingReview] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(
    initialAnalysis?.status === "failed"
      ? (initialAnalysis.errorMessage ?? "Previous analysis failed.")
      : null,
  );

  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState<MemoryExtractionPayload | null>(null);
  const [tagsInput, setTagsInput] = useState("");
  const [topicsInput, setTopicsInput] = useState("");
  const [applyTags, setApplyTags] = useState(true);
  const [applyLocation, setApplyLocation] = useState(true);
  const [applySummary, setApplySummary] = useState(false);

  function startEditing(source: MemoryExtractionPayload) {
    const copy = cloneExtraction(source);
    setDraft(copy);
    setTagsInput(copy.tags.join(", "));
    setTopicsInput(copy.topics.join(", "));
    setApplyTags(true);
    setApplyLocation(copy.places.length > 0);
    setApplySummary(false);
    setIsEditing(true);
  }

  async function handleAnalyze() {
    if (inFlightRef.current || analyzing || savingReview) {
      return;
    }

    inFlightRef.current = true;
    setAnalyzing(true);
    setErrorMessage(null);
    setIsEditing(false);

    try {
      const response = await fetch(`/api/memories/${memoryId}/analyze`, {
        method: "POST",
      });

      const data = (await response.json()) as {
        analysis?: MemoryAnalysisRecord;
        error?: string;
      };

      if (!response.ok || !data.analysis) {
        const message = data.error ?? "Failed to analyze memory with Gemini.";
        setErrorMessage(message);
        toast.error(message);
        return;
      }

      setAnalysis(data.analysis);
      toast.success("AI extraction complete. Review the details below.");
      router.refresh();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Network error while analyzing.";
      setErrorMessage(message);
      toast.error(message);
    } finally {
      inFlightRef.current = false;
      setAnalyzing(false);
    }
  }

  async function submitReview(
    payload: MemoryExtractionPayload,
    reviewStatus: "accepted" | "edited",
    applyOptions: {
      updateTags: boolean;
      updateLocation: boolean;
      updateSummary: boolean;
    },
  ) {
    if (inFlightRef.current || analyzing || savingReview) {
      return;
    }

    inFlightRef.current = true;
    setSavingReview(true);
    setErrorMessage(null);

    try {
      const response = await fetch(`/api/memories/${memoryId}/analyze`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          extraction: payload,
          reviewStatus,
          applyToMemory: applyOptions,
        }),
      });

      const data = (await response.json()) as {
        analysis?: MemoryAnalysisRecord;
        error?: string;
      };

      if (!response.ok || !data.analysis) {
        const message = data.error ?? "Failed to save reviewed extraction.";
        setErrorMessage(message);
        toast.error(message);
        return;
      }

      setAnalysis(data.analysis);
      setIsEditing(false);
      setDraft(null);
      toast.success(
        reviewStatus === "accepted"
          ? "AI extraction accepted."
          : "Reviewed extraction saved.",
      );
      router.refresh();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Network error while saving.";
      setErrorMessage(message);
      toast.error(message);
    } finally {
      inFlightRef.current = false;
      setSavingReview(false);
    }
  }

  async function handleSaveDraft(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) {
      return;
    }

    const updatedPayload: MemoryExtractionPayload = {
      ...draft,
      tags: parseCommaList(tagsInput),
      topics: parseCommaList(topicsInput),
      people: draft.people.filter((p) => p.name.trim().length > 0),
      places: draft.places.filter((p) => p.name.trim().length > 0),
      events: draft.events.filter((e) => e.title.trim().length > 0),
      dates: draft.dates.filter((d) => d.rawText.trim().length > 0),
      facts: draft.facts.filter((f) => f.statement.trim().length > 0),
      relationships: draft.relationships.filter(
        (r) =>
          r.subject.trim().length > 0 &&
          r.predicate.trim().length > 0 &&
          r.object.trim().length > 0,
      ),
    };

    await submitReview(updatedPayload, "edited", {
      updateTags: applyTags,
      updateLocation: applyLocation,
      updateSummary: applySummary,
    });
  }

  const extraction = analysis?.extraction ?? null;

  return (
    <Card className="border-border/70">
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="flex items-center gap-2 text-lg">
                <Sparkles className="size-4 text-primary" />
                AI Memory Extraction
              </CardTitle>

              {!analysis ? (
                <Badge variant="outline">Not Analyzed</Badge>
              ) : analysis.status === "failed" ? (
                <Badge variant="destructive">Failed</Badge>
              ) : analysis.reviewStatus === "accepted" ? (
                <Badge variant="secondary" className="gap-1">
                  <CheckCircle2 className="size-3" />
                  Accepted
                </Badge>
              ) : analysis.reviewStatus === "edited" ? (
                <Badge variant="secondary" className="gap-1">
                  <CheckCircle2 className="size-3" />
                  Reviewed &amp; Edited
                </Badge>
              ) : (
                <Badge variant="outline">Pending Review</Badge>
              )}

              {analysis?.model && (
                <Badge variant="outline" className="font-mono text-[10px]">
                  {analysis.model}
                </Badge>
              )}
            </div>
            <CardDescription>
              Extracts people, places, events, date references, explicit facts vs.
              interpretations, relationships, and tags using Gemini.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {extraction && !isEditing && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={analyzing || savingReview || !schemaReady}
                  onClick={() => startEditing(extraction)}
                >
                  <Pencil className="size-3.5" />
                  Review &amp; Correct
                </Button>

                {analysis?.reviewStatus === "pending_review" && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={analyzing || savingReview || !schemaReady}
                    onClick={() =>
                      submitReview(extraction, "accepted", {
                        updateTags: true,
                        updateLocation: extraction.places.length > 0,
                        updateSummary: false,
                      })
                    }
                  >
                    {savingReview ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="size-3.5" />
                    )}
                    Accept Extraction
                  </Button>
                )}
              </>
            )}

            <Button
              type="button"
              size="sm"
              disabled={analyzing || savingReview || !schemaReady}
              onClick={handleAnalyze}
            >
              {analyzing ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" />
                  Analyzing with Gemini...
                </>
              ) : analysis?.status === "failed" ? (
                <>
                  <RefreshCw className="size-3.5" />
                  Retry Analysis
                </>
              ) : extraction ? (
                <>
                  <RefreshCw className="size-3.5" />
                  Re-analyze
                </>
              ) : (
                <>
                  <Sparkles className="size-3.5" />
                  Analyze with AI
                </>
              )}
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {!schemaReady && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm text-destructive"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <div>
              AI extraction table is not yet applied. Run{" "}
              <code className="font-mono text-xs">
                supabase/migrations/0004_memory_extractions.sql
              </code>{" "}
              in your Supabase SQL Editor first.
            </div>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm text-destructive"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={analyzing}
              onClick={handleAnalyze}
            >
              <RefreshCw className="size-3" />
              Retry
            </Button>
          </div>
        )}

        {analyzing && (
          <div className="flex items-center gap-3 rounded-lg border border-dashed border-border bg-muted/30 p-4 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin text-primary" />
            Extracting structured people, places, events, dates, facts, and
            relationships...
          </div>
        )}

        {!analyzing && !extraction && !errorMessage && schemaReady && (
          <div className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
            No AI extraction has been generated for this memory yet. Click{" "}
            <span className="font-medium text-foreground">Analyze with AI</span>{" "}
            to extract structured context while preserving your original record.
          </div>
        )}

        {!analyzing && extraction && isEditing && draft && (
          <form onSubmit={handleSaveDraft} className="space-y-5">
            <div className="flex items-center justify-between gap-2 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              <span>
                Review and correct extracted fields before saving. Changes do not
                alter your original memory unless you check the apply options
                below.
              </span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => {
                  setIsEditing(false);
                  setDraft(null);
                }}
              >
                <X className="size-3" />
                Cancel
              </Button>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="ai-summary"
                className="text-sm font-medium text-foreground"
              >
                Extracted Summary
              </label>
              <Textarea
                id="ai-summary"
                rows={3}
                required
                value={draft.summary}
                onChange={(e) =>
                  setDraft({ ...draft, summary: e.target.value })
                }
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="ai-context"
                className="text-sm font-medium text-foreground"
              >
                Context (Optional)
              </label>
              <Textarea
                id="ai-context"
                rows={2}
                value={draft.context ?? ""}
                placeholder="Situational context or null if unknown"
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    context: e.target.value.trim() === "" ? null : e.target.value,
                  })
                }
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="ai-tags"
                  className="text-sm font-medium text-foreground"
                >
                  Tags (comma-separated)
                </label>
                <Input
                  id="ai-tags"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="travel, bengaluru, work"
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="ai-topics"
                  className="text-sm font-medium text-foreground"
                >
                  Topics (comma-separated)
                </label>
                <Input
                  id="ai-topics"
                  value={topicsInput}
                  onChange={(e) => setTopicsInput(e.target.value)}
                  placeholder="relocation, onboarding"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">People</span>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      people: [
                        ...draft.people,
                        {
                          name: "",
                          role: null,
                          kind: "explicit_fact",
                          sourceRefs: ["user.review"],
                        },
                      ],
                    })
                  }
                >
                  Add Person
                </Button>
              </div>
              {draft.people.map((person, idx) => (
                <div
                  key={idx}
                  className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
                >
                  <Input
                    value={person.name}
                    placeholder="Name"
                    onChange={(e) => {
                      const next = [...draft.people];
                      next[idx] = { ...person, name: e.target.value };
                      setDraft({ ...draft, people: next });
                    }}
                  />
                  <Input
                    value={person.role ?? ""}
                    placeholder="Role (optional)"
                    onChange={(e) => {
                      const next = [...draft.people];
                      next[idx] = {
                        ...person,
                        role: e.target.value || null,
                      };
                      setDraft({ ...draft, people: next });
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Remove person"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        people: draft.people.filter((_, i) => i !== idx),
                      })
                    }
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">Places</span>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      places: [
                        ...draft.places,
                        {
                          name: "",
                          placeType: null,
                          kind: "explicit_fact",
                          sourceRefs: ["user.review"],
                        },
                      ],
                    })
                  }
                >
                  Add Place
                </Button>
              </div>
              {draft.places.map((place, idx) => (
                <div
                  key={idx}
                  className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
                >
                  <Input
                    value={place.name}
                    placeholder="Place or location"
                    onChange={(e) => {
                      const next = [...draft.places];
                      next[idx] = { ...place, name: e.target.value };
                      setDraft({ ...draft, places: next });
                    }}
                  />
                  <Input
                    value={place.placeType ?? ""}
                    placeholder="Type (city, venue, etc.)"
                    onChange={(e) => {
                      const next = [...draft.places];
                      next[idx] = {
                        ...place,
                        placeType: e.target.value || null,
                      };
                      setDraft({ ...draft, places: next });
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Remove place"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        places: draft.places.filter((_, i) => i !== idx),
                      })
                    }
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <span className="text-sm font-medium">Facts &amp; Observations</span>
              {draft.facts.map((fact, idx) => (
                <div
                  key={idx}
                  className="flex flex-col gap-2 rounded-md border border-border/70 p-2.5 sm:flex-row sm:items-center"
                >
                  <Input
                    value={fact.statement}
                    onChange={(e) => {
                      const next = [...draft.facts];
                      next[idx] = { ...fact, statement: e.target.value };
                      setDraft({ ...draft, facts: next });
                    }}
                  />
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        const next = [...draft.facts];
                        next[idx] = {
                          ...fact,
                          kind:
                            fact.kind === "explicit_fact"
                              ? "ai_interpretation"
                              : "explicit_fact",
                        };
                        setDraft({ ...draft, facts: next });
                      }}
                    >
                      {fact.kind === "explicit_fact"
                        ? "Explicit Fact"
                        : "AI Interpretation"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Remove fact"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          facts: draft.facts.filter((_, i) => i !== idx),
                        })
                      }
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>

            <Separator />

            <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-3 text-sm">
              <p className="font-medium text-foreground">
                Apply reviewed fields to saved Memory
              </p>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={applyTags}
                  onChange={(e) => setApplyTags(e.target.checked)}
                />
                Sync reviewed tags to Memory record
              </label>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={applyLocation}
                  onChange={(e) => setApplyLocation(e.target.checked)}
                />
                Set primary place as Memory location
              </label>
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={applySummary}
                  onChange={(e) => setApplySummary(e.target.checked)}
                />
                Replace Memory description with reviewed summary
              </label>
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={savingReview}
                onClick={() => {
                  setIsEditing(false);
                  setDraft(null);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={savingReview}>
                {savingReview ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Saving Review...
                  </>
                ) : (
                  <>
                    <Save className="size-4" />
                    Save Reviewed Extraction
                  </>
                )}
              </Button>
            </div>
          </form>
        )}

        {!analyzing && extraction && !isEditing && (
          <div className="space-y-6">
            <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-4">
              <h3 className="text-sm font-semibold text-foreground">
                Extracted Summary &amp; Context
              </h3>
              <p className="text-sm leading-6 text-foreground/90">
                {extraction.summary}
              </p>
              {extraction.context && (
                <p className="text-xs leading-5 text-muted-foreground">
                  <span className="font-medium text-foreground">Context:</span>{" "}
                  {extraction.context}
                </p>
              )}
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <section className="space-y-2.5 rounded-lg border border-border/70 p-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <Users className="size-4 text-muted-foreground" />
                  People &amp; Roles ({extraction.people.length})
                </h3>
                {extraction.people.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No people explicitly identified.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {extraction.people.map((person, i) => (
                      <li key={i} className="space-y-1 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium">
                            {person.name}
                            {person.role ? ` — ${person.role}` : ""}
                          </span>
                          <KindBadge kind={person.kind} />
                        </div>
                        <SourceRefsLine refs={person.sourceRefs} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="space-y-2.5 rounded-lg border border-border/70 p-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <MapPin className="size-4 text-muted-foreground" />
                  Places &amp; Locations ({extraction.places.length})
                </h3>
                {extraction.places.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No places explicitly identified.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {extraction.places.map((place, i) => (
                      <li key={i} className="space-y-1 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium">
                            {place.name}
                            {place.placeType ? ` (${place.placeType})` : ""}
                          </span>
                          <KindBadge kind={place.kind} />
                        </div>
                        <SourceRefsLine refs={place.sourceRefs} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="space-y-2.5 rounded-lg border border-border/70 p-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <Sparkles className="size-4 text-muted-foreground" />
                  Events &amp; Activities ({extraction.events.length})
                </h3>
                {extraction.events.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No discrete events extracted.
                  </p>
                ) : (
                  <ul className="space-y-2.5">
                    {extraction.events.map((evt, i) => (
                      <li key={i} className="space-y-1 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium">{evt.title}</span>
                          <KindBadge kind={evt.kind} />
                        </div>
                        {evt.description && (
                          <p className="text-xs text-muted-foreground">
                            {evt.description}
                          </p>
                        )}
                        {evt.timeReference && (
                          <p className="text-xs text-muted-foreground">
                            Time reference: {evt.timeReference}
                          </p>
                        )}
                        <SourceRefsLine refs={evt.sourceRefs} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="space-y-2.5 rounded-lg border border-border/70 p-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <Calendar className="size-4 text-muted-foreground" />
                  Dates &amp; Time References ({extraction.dates.length})
                </h3>
                {extraction.dates.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No explicit dates or time references mentioned.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {extraction.dates.map((dateItem, i) => (
                      <li key={i} className="space-y-1 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium">
                            {dateItem.rawText}
                          </span>
                          <KindBadge kind={dateItem.kind} />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Normalized: {dateItem.normalizedDate ?? "Unknown"} (
                          {dateItem.precision})
                        </p>
                        <SourceRefsLine refs={dateItem.sourceRefs} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            <section className="space-y-2.5 rounded-lg border border-border/70 p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <Lightbulb className="size-4 text-muted-foreground" />
                Facts &amp; Observations ({extraction.facts.length})
              </h3>
              {extraction.facts.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No additional facts extracted.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {extraction.facts.map((fact, i) => (
                    <li
                      key={i}
                      className="space-y-1 rounded-md bg-muted/25 p-2.5 text-sm"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <span>{fact.statement}</span>
                        <div className="flex items-center gap-1.5">
                          <KindBadge kind={fact.kind} />
                          {fact.confidence !== null && (
                            <Badge variant="outline" className="text-[10px]">
                              {Math.round(fact.confidence * 100)}%
                            </Badge>
                          )}
                        </div>
                      </div>
                      <SourceRefsLine refs={fact.sourceRefs} />
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-2.5 rounded-lg border border-border/70 p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <GitBranch className="size-4 text-muted-foreground" />
                Relationships ({extraction.relationships.length})
              </h3>
              {extraction.relationships.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No explicit entity relationships extracted.
                </p>
              ) : (
                <ul className="space-y-2">
                  {extraction.relationships.map((rel, i) => (
                    <li key={i} className="space-y-1 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          <span className="font-medium">{rel.subject}</span>{" "}
                          <span className="text-muted-foreground">
                            {rel.predicate}
                          </span>{" "}
                          <span className="font-medium">{rel.object}</span>
                        </span>
                        <KindBadge kind={rel.kind} />
                      </div>
                      <SourceRefsLine refs={rel.sourceRefs} />
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-2.5 rounded-lg border border-border/70 p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <Tag className="size-4 text-muted-foreground" />
                Topics &amp; Tags
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {extraction.topics.map((topic) => (
                  <Badge key={`topic-${topic}`} variant="secondary">
                    {topic}
                  </Badge>
                ))}
                {extraction.tags.map((tag) => (
                  <Badge key={`tag-${tag}`} variant="outline">
                    #{tag}
                  </Badge>
                ))}
                {extraction.topics.length === 0 &&
                  extraction.tags.length === 0 && (
                    <span className="text-xs text-muted-foreground">
                      No topics or tags extracted.
                    </span>
                  )}
              </div>
            </section>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
