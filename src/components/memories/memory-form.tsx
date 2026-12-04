"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Calendar, CheckCircle2, Loader2, Plus, Save, X } from "lucide-react";
import { toast } from "sonner";
import {
  MemoryEvidenceSection,
  type QueuedEvidenceFile,
} from "@/components/memories/memory-evidence-section";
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
import type { MemoryEvidenceItem } from "@/lib/memories/evidence";
import { uploadEvidenceFileWithProgress } from "@/lib/memories/upload-client";
import { createMemorySchema } from "@/lib/schemas/memory";
import type { Memory } from "@/lib/supabase/types";

interface MemoryMutationResponse {
  memory?: Memory;
  error?: string;
}

interface MemoryFormProps {
  mode: "create" | "edit";
  initialMemory?: Memory;
  initialEvidence?: MemoryEvidenceItem[];
}

function toDateInputValue(isoString: string | null | undefined): string {
  if (!isoString) {
    return "";
  }
  return isoString.slice(0, 10);
}

/**
 * Shared create/edit form for LifeCache memories with private Storage evidence uploads.
 * Preserves unknown dates as null.
 */
export function MemoryForm({
  mode,
  initialMemory,
  initialEvidence = [],
}: MemoryFormProps) {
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
  const [savedEvidenceCount, setSavedEvidenceCount] = useState(0);

  const [createdMemoryId, setCreatedMemoryId] = useState<string | null>(null);
  const [queuedFiles, setQueuedFiles] = useState<QueuedEvidenceFile[]>([]);
  const [uploadedItems, setUploadedItems] =
    useState<MemoryEvidenceItem[]>(initialEvidence);

  const activeMemoryId = isEdit
    ? initialMemory?.id
    : createdMemoryId ?? undefined;

  function handleAddFiles(files: File[]) {
    const newItems: QueuedEvidenceFile[] = files.map((file) => ({
      localId: crypto.randomUUID(),
      file,
      previewUrl: file.type.startsWith("image/")
        ? URL.createObjectURL(file)
        : null,
      status: "queued",
      progress: 0,
    }));

    setQueuedFiles((prev) => [...prev, ...newItems]);
  }

  function handleRemoveQueuedFile(localId: string) {
    setQueuedFiles((prev) => {
      const target = prev.find((item) => item.localId === localId);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((item) => item.localId !== localId);
    });
  }

  async function uploadQueuedFiles(
    targetMemoryId: string,
  ): Promise<{ uploadedCount: number; failedCount: number }> {
    const pending = queuedFiles.filter(
      (item) => item.status === "queued" || item.status === "error",
    );

    if (pending.length === 0) {
      return { uploadedCount: 0, failedCount: 0 };
    }

    let uploadedCount = 0;
    let failedCount = 0;

    for (const item of pending) {
      setQueuedFiles((prev) =>
        prev.map((q) =>
          q.localId === item.localId
            ? { ...q, status: "uploading", progress: 0, error: undefined }
            : q,
        ),
      );

      try {
        const evidence = await uploadEvidenceFileWithProgress(
          targetMemoryId,
          item.file,
          (progress) => {
            setQueuedFiles((prev) =>
              prev.map((q) =>
                q.localId === item.localId ? { ...q, progress } : q,
              ),
            );
          },
        );

        uploadedCount += 1;
        setUploadedItems((prev) => [...prev, evidence]);
        setQueuedFiles((prev) => {
          const target = prev.find((q) => q.localId === item.localId);
          if (target?.previewUrl) {
            URL.revokeObjectURL(target.previewUrl);
          }
          return prev.filter((q) => q.localId !== item.localId);
        });
      } catch (err) {
        failedCount += 1;
        const message =
          err instanceof Error ? err.message : "Failed to upload file.";
        setQueuedFiles((prev) =>
          prev.map((q) =>
            q.localId === item.localId
              ? { ...q, status: "error", error: message }
              : q,
          ),
        );
      }
    }

    return { uploadedCount, failedCount };
  }

  async function handleRemoveUploadedItem(evidenceId: string) {
    if (!activeMemoryId) {
      return;
    }

    const response = await fetch(
      `/api/memories/${activeMemoryId}/evidence/${evidenceId}`,
      { method: "DELETE" },
    );

    const data = (await response.json()) as {
      deletedEvidenceId?: string;
      error?: string;
    };

    if (!response.ok || !data.deletedEvidenceId) {
      const message = data.error ?? "Failed to remove evidence.";
      toast.error(message);
      setErrorMessage(message);
      return;
    }

    setUploadedItems((prev) =>
      prev.filter((item) => item.evidenceId !== evidenceId),
    );
    toast.success("Evidence removed.");
    router.refresh();
  }

  async function handleLinkExistingCapture(captureId: string) {
    if (!activeMemoryId) {
      return;
    }

    const response = await fetch(`/api/memories/${activeMemoryId}/evidence`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ captureId }),
    });

    const data = (await response.json()) as {
      evidence?: MemoryEvidenceItem;
      error?: string;
    };

    if (!response.ok || !data.evidence) {
      const message = data.error ?? "Failed to link existing capture.";
      toast.error(message);
      setErrorMessage(message);
      return;
    }

    setUploadedItems((prev) => [...prev, data.evidence!]);
    toast.success(`Linked "${data.evidence.fileName}".`);
    router.refresh();
  }

  async function handleUploadQueuedNow() {
    if (!activeMemoryId || inFlightRef.current || submitting) {
      return;
    }
    inFlightRef.current = true;
    setSubmitting(true);
    setErrorMessage(null);

    try {
      const { uploadedCount, failedCount } =
        await uploadQueuedFiles(activeMemoryId);
      if (uploadedCount > 0 && failedCount === 0) {
        toast.success(`Uploaded ${uploadedCount} evidence file(s).`);
        router.refresh();
      } else if (failedCount > 0) {
        const message = `${failedCount} file(s) failed to upload. Review errors below.`;
        setErrorMessage(message);
        toast.error(message);
      }
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  }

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
      let targetMemory: Memory | undefined;

      if (isEdit && initialMemory) {
        const response = await fetch(`/api/memories/${initialMemory.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: parsed.data.title,
            description: parsed.data.description,
            occurredAt: parsed.data.occurredAt,
          }),
        });
        const data = (await response.json()) as MemoryMutationResponse;
        if (!response.ok || !data.memory) {
          const message = data.error ?? "Failed to update memory.";
          setErrorMessage(message);
          toast.error(message);
          return;
        }
        targetMemory = data.memory;
      } else if (createdMemoryId) {
        const response = await fetch(`/api/memories/${createdMemoryId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: parsed.data.title,
            description: parsed.data.description,
            occurredAt: parsed.data.occurredAt,
          }),
        });
        const data = (await response.json()) as MemoryMutationResponse;
        if (!response.ok || !data.memory) {
          const message = data.error ?? "Failed to update saved memory.";
          setErrorMessage(message);
          toast.error(message);
          return;
        }
        targetMemory = data.memory;
      } else {
        const response = await fetch("/api/memories", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: parsed.data.title,
            description: parsed.data.description,
            occurredAt: parsed.data.occurredAt,
          }),
        });
        const data = (await response.json()) as MemoryMutationResponse;
        if (!response.ok || !data.memory) {
          const message = data.error ?? "Failed to save memory.";
          setErrorMessage(message);
          toast.error(message);
          return;
        }
        targetMemory = data.memory;
        setCreatedMemoryId(data.memory.id);
      }

      const { uploadedCount, failedCount } = await uploadQueuedFiles(
        targetMemory.id,
      );

      if (failedCount > 0) {
        const message = `Memory saved, but ${failedCount} evidence upload(s) failed. Remove or retry failed files below.`;
        setErrorMessage(message);
        toast.error(message);
        router.refresh();
        return;
      }

      if (isEdit) {
        toast.success(
          uploadedCount > 0
            ? `Memory updated with ${uploadedCount} new attachment(s).`
            : "Memory updated.",
        );
        router.push("/timeline");
        router.refresh();
        return;
      }

      const totalEvidence = uploadedItems.length + uploadedCount;
      setSavedMemory(targetMemory);
      setSavedEvidenceCount(totalEvidence);
      setCreatedMemoryId(null);
      setUploadedItems([]);
      setTitle("");
      setDescription("");
      setOccurredAt("");
      toast.success(
        totalEvidence > 0
          ? `Memory saved with ${totalEvidence} attachment(s).`
          : "Memory saved to your vault.",
      );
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
            ? "Update the memory details or manage supporting evidence. Clearing the date preserves it as unknown without inventing a date."
            : "Store a chronological experience with optional images or PDF documents. Leave the date blank if unknown — LifeCache never invents dates."}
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

          <MemoryEvidenceSection
            memoryId={activeMemoryId}
            queuedFiles={queuedFiles}
            onAddFiles={handleAddFiles}
            onRemoveQueuedFile={handleRemoveQueuedFile}
            uploadedItems={uploadedItems}
            onRemoveUploadedItem={handleRemoveUploadedItem}
            onLinkExistingCapture={
              activeMemoryId ? handleLinkExistingCapture : undefined
            }
            onUploadQueuedNow={
              activeMemoryId ? handleUploadQueuedNow : undefined
            }
            disabled={submitting}
          />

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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-medium text-foreground">
                  <CheckCircle2 className="size-4 text-primary" />
                  Saved: {savedMemory.title}
                </div>
                <div className="flex items-center gap-2">
                  {savedEvidenceCount > 0 && (
                    <Badge variant="outline">
                      {savedEvidenceCount} attachment(s)
                    </Badge>
                  )}
                  <Badge variant="secondary">
                    {savedMemory.occurred_start
                      ? savedMemory.occurred_start.slice(0, 10)
                      : "Date unknown"}
                  </Badge>
                </div>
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
                {createdMemoryId ? "Save & Retry Uploads" : "Save Memory"}
              </>
            )}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
