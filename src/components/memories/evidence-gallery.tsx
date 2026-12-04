"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Download,
  ExternalLink,
  FileText,
  ImageIcon,
  Paperclip,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { MemoryEvidenceItem } from "@/lib/memories/evidence";
import { formatFileSize } from "@/lib/schemas/evidence";

interface EvidenceGalleryProps {
  items: MemoryEvidenceItem[];
  compact?: boolean;
}

export function EvidenceGallery({
  items,
  compact = false,
}: EvidenceGalleryProps) {
  const [previewItem, setPreviewItem] = useState<MemoryEvidenceItem | null>(
    null,
  );
  const [loadingCaptureId, setLoadingCaptureId] = useState<string | null>(null);

  if (items.length === 0) {
    return null;
  }

  async function openSignedCapture(captureId: string, download: boolean) {
    if (loadingCaptureId) {
      return;
    }
    setLoadingCaptureId(captureId);
    try {
      const url = `/api/captures/${captureId}/url${download ? "?download=1" : ""}`;
      const response = await fetch(url);
      const data = (await response.json()) as {
        signedUrl?: string;
        error?: string;
      };

      if (!response.ok || !data.signedUrl) {
        toast.error(data.error ?? "Evidence file is unavailable.");
        return;
      }

      window.open(data.signedUrl, "_blank", "noopener,noreferrer");
    } catch {
      toast.error("Failed to open evidence file.");
    } finally {
      setLoadingCaptureId(null);
    }
  }

  return (
    <>
      <div
        className={
          compact
            ? "space-y-2 rounded-lg border border-border/60 bg-muted/25 p-2.5"
            : "space-y-3"
        }
      >
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Paperclip className="size-3.5" />
          Evidence ({items.length})
        </div>

        <div className={compact ? "flex flex-wrap gap-2" : "grid gap-3 sm:grid-cols-2"}>
          {items.map((item) => {
            const isImage = item.sourceType === "image";
            const available = item.fileAvailable && Boolean(item.signedUrl);
            const busy = loadingCaptureId === item.captureId;

            if (compact) {
              if (isImage && available && item.signedUrl) {
                return (
                  <button
                    key={item.evidenceId}
                    type="button"
                    onClick={() => setPreviewItem(item)}
                    title={`Preview ${item.fileName} (${formatFileSize(item.fileSizeBytes)})`}
                    className="group relative block size-14 overflow-hidden rounded-md border border-border bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={item.signedUrl}
                      alt={item.fileName}
                      className="size-full object-cover transition-transform group-hover:scale-105"
                    />
                  </button>
                );
              }

              if (!available) {
                return (
                  <span
                    key={item.evidenceId}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-xs text-destructive"
                  >
                    <AlertTriangle className="size-3.5 shrink-0" />
                    <span className="truncate">{item.fileName}</span>
                    <span className="shrink-0">(Unavailable)</span>
                  </span>
                );
              }

              return (
                <button
                  key={item.evidenceId}
                  type="button"
                  disabled={busy}
                  onClick={() => openSignedCapture(item.captureId, false)}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground transition-colors hover:bg-muted disabled:opacity-60"
                >
                  <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{item.fileName}</span>
                  <span className="shrink-0 text-muted-foreground">
                    ({formatFileSize(item.fileSizeBytes)})
                  </span>
                </button>
              );
            }

            return (
              <div
                key={item.evidenceId}
                className="flex flex-col justify-between gap-3 rounded-lg border border-border/70 bg-card p-3"
              >
                <div className="flex items-start gap-3">
                  {isImage && available && item.signedUrl ? (
                    <button
                      type="button"
                      onClick={() => setPreviewItem(item)}
                      className="shrink-0 overflow-hidden rounded-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.signedUrl}
                        alt={item.fileName}
                        className="size-16 object-cover transition-transform hover:scale-105"
                      />
                    </button>
                  ) : (
                    <div className="flex size-16 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">
                      {!available ? (
                        <AlertTriangle className="size-5 text-destructive" />
                      ) : isImage ? (
                        <ImageIcon className="size-5" />
                      ) : (
                        <FileText className="size-5" />
                      )}
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="truncate text-sm font-medium text-foreground">
                      {item.fileName}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <Badge variant="secondary" className="text-[10px]">
                        {isImage ? "Image" : "PDF"}
                      </Badge>
                      <span>{formatFileSize(item.fileSizeBytes)}</span>
                      {!available && (
                        <Badge variant="destructive" className="text-[10px]">
                          File unavailable
                        </Badge>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-border/50 pt-2">
                  {isImage && available && item.signedUrl ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => setPreviewItem(item)}
                    >
                      <ImageIcon className="size-3" />
                      Preview
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={!available || busy}
                      onClick={() => openSignedCapture(item.captureId, false)}
                    >
                      <ExternalLink className="size-3" />
                      View
                    </Button>
                  )}

                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={!available || busy}
                    onClick={() => openSignedCapture(item.captureId, true)}
                  >
                    <Download className="size-3" />
                    Download
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <Dialog
        open={previewItem !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPreviewItem(null);
          }
        }}
      >
        <DialogContent>
          {previewItem && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-4">
                <DialogHeader>
                  <DialogTitle className="truncate">
                    {previewItem.fileName}
                  </DialogTitle>
                  <DialogDescription>
                    {previewItem.mimeType} &bull;{" "}
                    {formatFileSize(previewItem.fileSizeBytes)}
                  </DialogDescription>
                </DialogHeader>
                <DialogClose
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Close preview"
                    />
                  }
                >
                  <X className="size-4" />
                </DialogClose>
              </div>

              {previewItem.signedUrl ? (
                <div className="overflow-hidden rounded-lg border border-border bg-muted/30">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={previewItem.signedUrl}
                    alt={previewItem.fileName}
                    className="max-h-[70vh] w-full object-contain"
                  />
                </div>
              ) : (
                <div className="flex h-48 items-center justify-center rounded-lg border border-dashed border-border text-sm text-muted-foreground">
                  Preview unavailable.
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!previewItem.fileAvailable}
                  onClick={() =>
                    openSignedCapture(previewItem.captureId, false)
                  }
                >
                  <ExternalLink className="size-3.5" />
                  Open Original
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={!previewItem.fileAvailable}
                  onClick={() =>
                    openSignedCapture(previewItem.captureId, true)
                  }
                >
                  <Download className="size-3.5" />
                  Download
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
