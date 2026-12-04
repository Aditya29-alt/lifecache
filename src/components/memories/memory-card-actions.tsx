"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

interface MemoryCardActionsProps {
  memoryId: string;
  memoryTitle: string;
  redirectOnDelete?: string;
}

export function MemoryCardActions({
  memoryId,
  memoryTitle,
  redirectOnDelete,
}: MemoryCardActionsProps) {
  const router = useRouter();
  const inFlightRef = useRef(false);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  function handleOpenChange(nextOpen: boolean) {
    if (deleting) {
      return;
    }
    setDialogOpen(nextOpen);
    if (!nextOpen) {
      setErrorMessage(null);
    }
  }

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
      setDialogOpen(false);
      if (redirectOnDelete) {
        router.push(redirectOnDelete);
      }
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

      <AlertDialog open={dialogOpen} onOpenChange={handleOpenChange}>
        <AlertDialogTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            />
          }
        >
          <Trash2 className="size-3" />
          Delete
        </AlertDialogTrigger>

        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this memory?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove{" "}
              <span className="font-medium text-foreground">
                &ldquo;{memoryTitle}&rdquo;
              </span>{" "}
              from your LifeCache vault. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>

          {errorMessage && (
            <div
              role="alert"
              className="mt-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {errorMessage}
            </div>
          )}

          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              onClick={handleConfirmDelete}
              disabled={deleting}
            >
              {deleting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Deleting...
                </>
              ) : (
                <>
                  <Trash2 className="size-4" />
                  Confirm Delete
                </>
              )}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
