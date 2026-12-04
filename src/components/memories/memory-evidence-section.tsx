"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Download,
  ExternalLink,
  FileText,
  ImageIcon,
  Link2,
  Loader2,
  Paperclip,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  MemoryEvidenceItem,
  UserCaptureSummary,
} from "@/lib/memories/evidence";
import {
  formatFileSize,
  validateEvidenceFileMetadata,
} from "@/lib/schemas/evidence";

export interface QueuedEvidenceFile {
  localId: string;
  file: File;
  previewUrl: string | null;
  status: "queued" | "uploading" | "uploaded" | "error";
  progress: number;
  error?: string;
}

interface MemoryEvidenceSectionProps {
  memoryId?: string;
  queuedFiles: QueuedEvidenceFile[];
  onAddFiles: (files: File[]) => void;
  onRemoveQueuedFile: (localId: string) => void;
  uploadedItems: MemoryEvidenceItem[];
  onRemoveUploadedItem: (evidenceId: string) => Promise<void>;
  onLinkExistingCapture?: (captureId: string) => Promise<void>;
  onUploadQueuedNow?: () => Promise<void>;
  disabled?: boolean;
}

function getFileTypeLabel(mimeType: string): string {
  switch (mimeType) {
    case "image/jpeg":
      return "JPEG";
    case "image/png":
      return "PNG";
    case "image/webp":
      return "WebP";
    case "application/pdf":
      return "PDF";
    default:
      return "FILE";
  }
}

export function MemoryEvidenceSection({
  memoryId,
  queuedFiles,
  onAddFiles,
  onRemoveQueuedFile,
  uploadedItems,
  onRemoveUploadedItem,
  onLinkExistingCapture,
  onUploadQueuedNow,
  disabled = false,
}: MemoryEvidenceSectionProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const latestQueuedRef = useRef<QueuedEvidenceFile[]>(queuedFiles);

  const [draggingOver, setDraggingOver] = useState(false);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [openingCaptureId, setOpeningCaptureId] = useState<string | null>(null);

  const [showExistingPicker, setShowExistingPicker] = useState(false);
  const [loadingCaptures, setLoadingCaptures] = useState(false);
  const [existingCaptures, setExistingCaptures] = useState<
    UserCaptureSummary[]
  >([]);
  const [linkingCaptureId, setLinkingCaptureId] = useState<string | null>(null);

  useEffect(() => {
    latestQueuedRef.current = queuedFiles;
  }, [queuedFiles]);

  useEffect(() => {
    return () => {
      for (const item of latestQueuedRef.current) {
        if (item.previewUrl) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
    };
  }, []);

  function handleCandidateFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) {
      return;
    }

    setSelectionError(null);
    const validFiles: File[] = [];
    const errors: string[] = [];

    for (const file of Array.from(fileList)) {
      const check = validateEvidenceFileMetadata({
        name: file.name,
        type: file.type,
        size: file.size,
      });
      if (check.ok) {
        validFiles.push(file);
      } else {
        errors.push(`${file.name}: ${check.error}`);
      }
    }

    if (errors.length > 0) {
      const message = errors[0] ?? "One or more selected files are invalid.";
      setSelectionError(message);
      toast.error(message);
    }

    if (validFiles.length > 0) {
      onAddFiles(validFiles);
    }
  }

  async function handleToggleExistingPicker() {
    const nextOpen = !showExistingPicker;
    setShowExistingPicker(nextOpen);
    if (!nextOpen) {
      return;
    }

    setLoadingCaptures(true);
    try {
      const response = await fetch("/api/captures");
      const data = (await response.json()) as {
        captures?: UserCaptureSummary[];
        error?: string;
      };
      if (!response.ok || !data.captures) {
        toast.error(data.error ?? "Failed to load uploaded files.");
        return;
      }
      setExistingCaptures(data.captures);
    } catch {
      toast.error("Network error while loading existing files.");
    } finally {
      setLoadingCaptures(false);
    }
  }

  async function handleLinkCapture(captureId: string) {
    if (!onLinkExistingCapture || linkingCaptureId) {
      return;
    }
    setLinkingCaptureId(captureId);
    try {
      await onLinkExistingCapture(captureId);
    } finally {
      setLinkingCaptureId(null);
    }
  }

  async function handleDeleteUploaded(evidenceId: string) {
    if (removingId) {
      return;
    }
    setRemovingId(evidenceId);
    try {
      await onRemoveUploadedItem(evidenceId);
    } finally {
      setRemovingId(null);
    }
  }

  async function handleOpenSignedCapture(
    captureId: string,
    download: boolean,
  ) {
    if (openingCaptureId) {
      return;
    }
    setOpeningCaptureId(captureId);
    try {
      const url = `/api/captures/${captureId}/url${download ? "?download=1" : ""}`;
      const response = await fetch(url);
      const data = (await response.json()) as {
        signedUrl?: string;
        error?: string;
      };

      if (!response.ok || !data.signedUrl) {
        toast.error(data.error ?? "Unable to generate file link.");
        return;
      }

      window.open(data.signedUrl, "_blank", "noopener,noreferrer");
    } catch {
      toast.error("Failed to open evidence file.");
    } finally {
      setOpeningCaptureId(null);
    }
  }

  const hasPendingUploads = queuedFiles.some(
    (f) => f.status === "queued" || f.status === "error",
  );
  const linkedCaptureIds = new Set(uploadedItems.map((i) => i.captureId));
  const linkableCaptures = existingCaptures.filter(
    (c) => !linkedCaptureIds.has(c.captureId),
  );

  return (
    <div className="space-y-4 rounded-xl border border-border/70 bg-muted/20 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-sm font-medium text-foreground">
            <Paperclip className="size-4 text-muted-foreground" />
            Supporting Evidence (Optional)
          </div>
          <p className="text-xs text-muted-foreground">
            Attach JPEG, PNG, WebP images or PDF documents (max 25 MB per file).
          </p>
        </div>
        <div className="flex items-center gap-2">
          {memoryId && onLinkExistingCapture && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={disabled}
              onClick={handleToggleExistingPicker}
            >
              <Link2 className="size-3" />
              {showExistingPicker ? "Hide Existing" : "Link Existing File"}
            </Button>
          )}
          <Badge variant="outline" className="text-xs">
            Private Storage
          </Badge>
        </div>
      </div>

      {memoryId && showExistingPicker && onLinkExistingCapture && (
        <div className="space-y-2 rounded-lg border border-border bg-background p-3">
          <p className="text-xs font-medium text-muted-foreground">
            Link an already-uploaded file from your vault:
          </p>
          {loadingCaptures ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              Loading your uploads...
            </div>
          ) : linkableCaptures.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No additional unlinked uploads found.
            </p>
          ) : (
            <ul className="max-h-44 space-y-1.5 overflow-y-auto">
              {linkableCaptures.map((cap) => (
                <li
                  key={cap.captureId}
                  className="flex items-center justify-between gap-2 rounded-md border border-border/60 px-2.5 py-1.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Badge variant="secondary" className="text-[10px]">
                      {getFileTypeLabel(cap.mimeType)}
                    </Badge>
                    <span className="truncate font-medium text-foreground">
                      {cap.fileName}
                    </span>
                    <span className="shrink-0 text-muted-foreground">
                      {formatFileSize(cap.fileSizeBytes)}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={disabled || linkingCaptureId === cap.captureId}
                    onClick={() => handleLinkCapture(cap.captureId)}
                  >
                    {linkingCaptureId === cap.captureId ? (
                      <>
                        <Loader2 className="size-3 animate-spin" />
                        Linking...
                      </>
                    ) : (
                      "Link"
                    )}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-label="Drop images or PDF files here, or click to select files"
        onClick={() => {
          if (!disabled) {
            inputRef.current?.click();
          }
        }}
        onKeyDown={(e) => {
          if (!disabled && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) {
            setDraggingOver(true);
          }
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setDraggingOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDraggingOver(false);
          if (!disabled) {
            handleCandidateFiles(e.dataTransfer.files);
          }
        }}
        className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors ${
          draggingOver
            ? "border-primary bg-primary/5"
            : "border-border/80 bg-background/70 hover:border-primary/50"
        } ${disabled ? "pointer-events-none opacity-60" : ""}`}
      >
        <UploadCloud className="size-6 text-muted-foreground" />
        <div className="space-y-1">
          <p className="text-sm font-medium text-foreground">
            Drag and drop files here, or click to browse
          </p>
          <p className="text-xs text-muted-foreground">
            Supports multiple .jpg, .png, .webp, and .pdf files
          </p>
        </div>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
          className="sr-only"
          disabled={disabled}
          onChange={(e) => {
            handleCandidateFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {selectionError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          <span>{selectionError}</span>
        </div>
      )}

      {queuedFiles.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Selected Files ({queuedFiles.length})
            </span>
            {memoryId && hasPendingUploads && onUploadQueuedNow && (
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={onUploadQueuedNow}
                disabled={disabled}
              >
                <UploadCloud className="size-3.5" />
                Upload Selected Now
              </Button>
            )}
          </div>

          <ul className="space-y-2">
            {queuedFiles.map((item) => {
              const isPdf = item.file.type === "application/pdf";
              return (
                <li
                  key={item.localId}
                  className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background p-3"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      {item.previewUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.previewUrl}
                          alt={item.file.name}
                          className="size-10 shrink-0 rounded-md border border-border object-cover"
                        />
                      ) : (
                        <div className="flex size-10 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">
                          {isPdf ? (
                            <FileText className="size-4" />
                          ) : (
                            <ImageIcon className="size-4" />
                          )}
                        </div>
                      )}

                      <div className="min-w-0 space-y-0.5">
                        <p className="truncate text-sm font-medium text-foreground">
                          {item.file.name}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <Badge variant="outline" className="text-[10px]">
                            {getFileTypeLabel(item.file.type)}
                          </Badge>
                          <span>{formatFileSize(item.file.size)}</span>
                          {item.status === "uploading" && (
                            <span className="font-medium text-primary">
                              Uploading &amp; linking {item.progress}%
                            </span>
                          )}
                          {item.status === "uploaded" && (
                            <span className="font-medium text-emerald-600 dark:text-emerald-400">
                              Linked
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Remove ${item.file.name}`}
                      disabled={disabled || item.status === "uploading"}
                      onClick={() => onRemoveQueuedFile(item.localId)}
                    >
                      <X className="size-3.5" />
                    </Button>
                  </div>

                  {item.status === "uploading" && (
                    <div
                      role="progressbar"
                      aria-valuenow={item.progress}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                    >
                      <div
                        className="h-full bg-primary transition-all"
                        style={{ width: `${item.progress}%` }}
                      />
                    </div>
                  )}

                  {item.status === "error" && item.error && (
                    <p role="alert" className="text-xs text-destructive">
                      {item.error}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {uploadedItems.length > 0 && (
        <div className="space-y-2.5 pt-1">
          <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Linked Evidence ({uploadedItems.length})
          </span>

          <div className="grid gap-3 sm:grid-cols-2">
            {uploadedItems.map((item) => {
              const isImage = item.sourceType === "image";
              const available = item.fileAvailable && Boolean(item.signedUrl);
              const isRemoving = removingId === item.evidenceId;
              const isOpening = openingCaptureId === item.captureId;

              return (
                <div
                  key={item.evidenceId}
                  className="flex flex-col justify-between gap-3 rounded-lg border border-border/70 bg-background p-3"
                >
                  <div className="flex items-start gap-3">
                    {isImage && available && item.signedUrl ? (
                      <a
                        href={item.signedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0 overflow-hidden rounded-md border border-border"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={item.signedUrl}
                          alt={item.fileName}
                          className="size-14 object-cover"
                        />
                      </a>
                    ) : (
                      <div className="flex size-14 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">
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
                          {getFileTypeLabel(item.mimeType)}
                        </Badge>
                        <span>{formatFileSize(item.fileSizeBytes)}</span>
                        {!available && (
                          <Badge variant="destructive" className="text-[10px]">
                            Unavailable
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2">
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={!available || isOpening}
                        onClick={() =>
                          handleOpenSignedCapture(item.captureId, false)
                        }
                      >
                        <ExternalLink className="size-3" />
                        View
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        disabled={!available || isOpening}
                        onClick={() =>
                          handleOpenSignedCapture(item.captureId, true)
                        }
                      >
                        <Download className="size-3" />
                        Download
                      </Button>
                    </div>

                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      disabled={disabled || isRemoving}
                      onClick={() => handleDeleteUploaded(item.evidenceId)}
                    >
                      {isRemoving ? (
                        <>
                          <Loader2 className="size-3 animate-spin" />
                          Removing...
                        </>
                      ) : (
                        <>
                          <Trash2 className="size-3" />
                          Remove
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
