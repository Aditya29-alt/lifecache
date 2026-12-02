"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

interface MemoryCardActionsProps {
  memoryId: string;
  memoryTitle: string;
}

export function MemoryCardActions({
  memoryId,
  memoryTitle,
}: MemoryCardActionsProps) {
  const router = useRouter();
  const inFlightRef = useRef(false);

  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleConfirmDelete() {
    if (inFlightRef.current || deleting) {
      return;
    }

    inFlightRef.current = true;
    setDeleting(true);
    setErrorMessage(null);

    try {
      const response = await fetch(`/api/memories/${memoryId}`, {
        method: "DELETE",
      });

      const data = (await response.json()) as {
        deletedId?: string;
        error?: string;
      };

      if (!response.ok || !data.deletedId) {
        const message = data.error ?? "Failed to delete memory.";
        setErrorMessage(message);
        toast.error(message);
        return;
      }

      toast.success(`Deleted "${memoryTitle}".`);
      setConfirming(false);
      router.refresh();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Network error while deleting.";
      setErrorMessage(message);
      toast.error(message);
    } finally {
      inFlightRef.current = false;
      setDeleting(false);
    }
  }

  if (confirming) {
    return (
      <div className="flex w-full flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-destructive">
            Delete this memory?
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                setConfirming(false);
                setErrorMessage(null);
              }}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="xs"
              onClick={handleConfirmDelete}
              disabled={deleting}
            >
              {deleting ? (
                <>
                  <Loader2 className="size-3 animate-spin" />
                  Deleting...
                </>
              ) : (
                <>
                  <Trash2 className="size-3" />
                  Confirm Delete
                </>
              )}
            </Button>
          </div>
        </div>

        {errorMessage && (
          <p role="alert" className="text-xs text-destructive">
            {errorMessage}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      <Button
        variant="outline"
        size="xs"
        nativeButton={false}
        render={<Link href={`/memories/${memoryId}/edit`} />}
      >
        <Pencil className="size-3" />
        Edit
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
        onClick={() => {
          setErrorMessage(null);
          setConfirming(true);
        }}
      >
        <Trash2 className="size-3" />
        Delete
      </Button>
    </div>
  );
}
