"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Calendar, CheckCircle2, Loader2, Plus, Save, X } from "lucide-react";
import { toast } from "sonner";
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
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { createMemorySchema } from "@/lib/schemas/memory";
import type { Memory } from "@/lib/supabase/types";

interface MemoryMutationResponse {
  memory?: Memory;
  error?: string;
}

interface MemoryFormProps {
  mode: "create" | "edit";
  initialMemory?: Memory;
}

function toDateInputValue(isoString: string | null | undefined): string {
  if (!isoString) {
    return "";
  }
  return isoString.slice(0, 10);
}

/**
 * Shared create/edit form for LifeCache memories. Preserves unknown dates as null.
 */
export function MemoryForm({ mode, initialMemory }: MemoryFormProps) {
  const router = useRouter();
  const isEdit = mode === "edit";
  const inFlightRef = useRef(false);

  const [title, setTitle] = useState(initialMemory?.title ?? "");
  const [description, setDescription] = useState(initialMemory?.summary ?? "");
  const [occurredAt, setOccurredAt] = useState(
    toDateInputValue(initialMemory?.occurred_start),
  );
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedMemory, setSavedMemory] = useState<Memory | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlightRef.current || submitting) {
      return;
    }

    setErrorMessage(null);
    setSavedMemory(null);

    const parsed = createMemorySchema.safeParse({
      title,
      description,
      occurredAt: occurredAt.trim() === "" ? null : occurredAt,
    });

    if (!parsed.success) {
      setErrorMessage(
        parsed.error.issues[0]?.message ?? "Please check your memory details.",
      );
      return;
    }

    if (isEdit && !initialMemory) {
      setErrorMessage("Missing memory record to update.");
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);

    try {
      const endpoint = isEdit
        ? `/api/memories/${initialMemory!.id}`
        : "/api/memories";
      const method = isEdit ? "PATCH" : "POST";

      const response = await fetch(endpoint, {
        method,
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title: parsed.data.title,
          description: parsed.data.description,
          occurredAt: parsed.data.occurredAt,
        }),
      });

      const data = (await response.json()) as MemoryMutationResponse;

      if (!response.ok || !data.memory) {
        const message =
          data.error ??
          (isEdit ? "Failed to update memory." : "Failed to save memory.");
        setErrorMessage(message);
        toast.error(message);
        return;
      }

      if (isEdit) {
        toast.success("Memory updated.");
        router.push("/timeline");
        router.refresh();
        return;
      }

      setSavedMemory(data.memory);
      setTitle("");
      setDescription("");
      setOccurredAt("");
      toast.success("Memory saved to your vault.");
      router.refresh();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Network error while saving.";
      setErrorMessage(message);
      toast.error(message);
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <Card className="border-border/70">
      <CardHeader className="space-y-1.5">
        <CardTitle className="text-xl">
          {isEdit ? "Edit Memory" : "Record a Memory"}
        </CardTitle>
        <CardDescription>
          {isEdit
            ? "Update the memory details below. Clearing the date preserves it as unknown without inventing a date."
            : "Store a chronological experience in your private vault. Leave the date blank if you are unsure when it happened — LifeCache preserves unknown dates without inventing one."}
        </CardDescription>
      </CardHeader>

      <form onSubmit={handleSubmit}>
        <CardContent className="space-y-5">
          <div className="space-y-1.5">
            <label
              htmlFor="memory-title"
              className="text-sm font-medium text-foreground"
            >
              Title
            </label>
            <Input
              id="memory-title"
              name="title"
              type="text"
              required
              maxLength={200}
              placeholder="e.g., First week working in Bengaluru"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={submitting}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="memory-description"
              className="text-sm font-medium text-foreground"
            >
              Description
            </label>
            <Textarea
              id="memory-description"
              name="description"
              required
              rows={5}
              maxLength={10000}
              placeholder="Write what happened, key people, places, or context you want preserved..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={submitting}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="memory-date"
                className="flex items-center gap-1.5 text-sm font-medium text-foreground"
              >
                <Calendar className="size-3.5 text-muted-foreground" />
                Date (Optional)
              </label>
              {occurredAt && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => setOccurredAt("")}
                  disabled={submitting}
                >
                  <X className="size-3" />
                  Clear date
                </Button>
              )}
            </div>
            <Input
              id="memory-date"
              name="occurredAt"
              type="date"
              value={occurredAt}
              onChange={(e) => setOccurredAt(e.target.value)}
              disabled={submitting}
              className="max-w-xs"
            />
            <p className="text-xs text-muted-foreground">
              Leave blank if the exact date is unknown.
            </p>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {errorMessage}
            </div>
          )}

          {savedMemory && (
            <div
              role="status"
              className="space-y-2 rounded-lg border border-border bg-muted/50 p-4 text-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-medium text-foreground">
                  <CheckCircle2 className="size-4 text-primary" />
                  Saved: {savedMemory.title}
                </div>
                <Badge variant="secondary">
                  {savedMemory.occurred_start
                    ? savedMemory.occurred_start.slice(0, 10)
                    : "Date unknown"}
                </Badge>
              </div>
              <p className="line-clamp-2 text-muted-foreground">
                {savedMemory.summary}
              </p>
            </div>
          )}
        </CardContent>

        <CardFooter className="flex flex-wrap items-center justify-between gap-3 pt-4">
          <Button
            type="button"
            variant="outline"
            nativeButton={false}
            render={<Link href="/timeline" />}
            disabled={submitting}
          >
            {isEdit ? "Cancel" : "Back to Timeline"}
          </Button>
          <Button type="submit" disabled={submitting}>
            {submitting ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                {isEdit ? "Saving changes..." : "Saving memory..."}
              </>
            ) : isEdit ? (
              <>
                <Save className="size-4" />
                Save Changes
              </>
            ) : (
              <>
                <Plus className="size-4" />
                Save Memory
              </>
            )}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
