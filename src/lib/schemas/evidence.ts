import { z } from "zod";
import type { CaptureSourceType } from "@/lib/supabase/types";

export const CAPTURES_BUCKET = "captures" as const;

/** 25 MB limit matching supabase/migrations/0002_storage_policies.sql */
export const MAX_EVIDENCE_FILE_SIZE_BYTES = 26_214_400;

export const EVIDENCE_SIGNED_URL_TTL_SECONDS = 3600;

export const ALLOWED_EVIDENCE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;

export type AllowedEvidenceMimeType =
  (typeof ALLOWED_EVIDENCE_MIME_TYPES)[number];

const MIME_TO_EXTENSIONS: Record<AllowedEvidenceMimeType, readonly string[]> = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
  "application/pdf": [".pdf"],
};

const MIME_TO_SOURCE_TYPE: Record<AllowedEvidenceMimeType, CaptureSourceType> =
  {
    "image/jpeg": "image",
    "image/png": "image",
    "image/webp": "image",
    "application/pdf": "document",
  };

export const evidenceIdSchema = z.string().uuid("Invalid evidence ID.");
export const captureIdSchema = z.string().uuid("Invalid capture ID.");

export const linkEvidenceSchema = z.object({
  captureId: captureIdSchema,
  excerpt: z
    .string()
    .trim()
    .max(1000, "Excerpt must be 1,000 characters or fewer.")
    .nullable()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  rationale: z
    .string()
    .trim()
    .max(1000, "Rationale must be 1,000 characters or fewer.")
    .nullable()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export type LinkEvidenceInput = z.input<typeof linkEvidenceSchema>;

export function isAllowedEvidenceMimeType(
  mimeType: string,
): mimeType is AllowedEvidenceMimeType {
  return (ALLOWED_EVIDENCE_MIME_TYPES as readonly string[]).includes(mimeType);
}

export function getSourceTypeForMime(
  mimeType: AllowedEvidenceMimeType,
): CaptureSourceType {
  return MIME_TO_SOURCE_TYPE[mimeType];
}

/**
 * Extracts a safe lowercase extension (including leading dot) or empty string.
 */
export function getFileExtension(filename: string): string {
  const base = filename.split(/[/\\]/).pop() ?? "";
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === base.length - 1) {
    return "";
  }
  return base.slice(dotIdx).toLowerCase();
}

/**
 * Sanitizes a user-supplied filename to prevent path traversal and invalid object keys.
 */
export function sanitizeStorageFilename(
  rawFilename: string,
  mimeType: AllowedEvidenceMimeType,
): string {
  const withoutDirs = (rawFilename.split(/[/\\]/).pop() ?? "").replace(
    /\0/g,
    "",
  );
  const rawExt = getFileExtension(withoutDirs);
  const allowedExts = MIME_TO_EXTENSIONS[mimeType];
  const finalExt = allowedExts.includes(rawExt) ? rawExt : allowedExts[0];

  const stemRaw =
    rawExt && withoutDirs.toLowerCase().endsWith(rawExt)
      ? withoutDirs.slice(0, withoutDirs.length - rawExt.length)
      : withoutDirs;

  const cleanedStem = stemRaw
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/\.+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

  const safeStem = cleanedStem.length > 0 ? cleanedStem : "evidence";
  return `${safeStem}${finalExt}`;
}

/**
 * Builds and validates the private Storage object key:
 * `{userId}/{captureId}/{safeFilename}`.
 */
export function buildCaptureStoragePath(
  userId: string,
  captureId: string,
  safeFilename: string,
): string {
  if (!userId || !captureId || !safeFilename) {
    throw new Error("Invalid storage path components.");
  }
  if (
    userId.includes("/") ||
    userId.includes("..") ||
    captureId.includes("/") ||
    captureId.includes("..") ||
    safeFilename.includes("/") ||
    safeFilename.includes("\\") ||
    safeFilename.includes("..")
  ) {
    throw new Error("Unsafe storage path detected.");
  }

  return `${userId}/${captureId}/${safeFilename}`;
}

/**
 * Validates file metadata (size, MIME type, and matching file extension).
 * Safe to run on both client and server.
 */
export function validateEvidenceFileMetadata(file: {
  name: string;
  type: string;
  size: number;
}): { ok: true; mimeType: AllowedEvidenceMimeType } | { ok: false; error: string } {
  if (!file.name || file.name.trim().length === 0) {
    return { ok: false, error: "File name is required." };
  }

  if (file.size <= 0) {
    return { ok: false, error: "Empty files cannot be uploaded." };
  }

  if (file.size > MAX_EVIDENCE_FILE_SIZE_BYTES) {
    return {
      ok: false,
      error: "File exceeds the 25 MB maximum size limit.",
    };
  }

  const normalizedMime = file.type.trim().toLowerCase();
  if (!isAllowedEvidenceMimeType(normalizedMime)) {
    return {
      ok: false,
      error:
        "Unsupported file type. Only JPEG, PNG, WebP images and PDF documents are allowed.",
    };
  }

  const ext = getFileExtension(file.name);
  const allowedExts = MIME_TO_EXTENSIONS[normalizedMime];
  if (!ext || !allowedExts.includes(ext)) {
    return {
      ok: false,
      error: `File extension "${ext || "none"}" does not match MIME type ${normalizedMime}.`,
    };
  }

  return { ok: true, mimeType: normalizedMime };
}

/**
 * Inspects leading magic bytes of an uploaded buffer to guard against spoofed MIME types.
 */
export function matchesFileMagicBytes(
  bytes: Uint8Array,
  mimeType: AllowedEvidenceMimeType,
): boolean {
  if (mimeType === "image/jpeg") {
    return (
      bytes.length >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    );
  }

  if (mimeType === "image/png") {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }

  if (mimeType === "image/webp") {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 && // R
      bytes[1] === 0x49 && // I
      bytes[2] === 0x46 && // F
      bytes[3] === 0x46 && // F
      bytes[8] === 0x57 && // W
      bytes[9] === 0x45 && // E
      bytes[10] === 0x42 && // B
      bytes[11] === 0x50 // P
    );
  }

  if (mimeType === "application/pdf") {
    return (
      bytes.length >= 5 &&
      bytes[0] === 0x25 && // %
      bytes[1] === 0x50 && // P
      bytes[2] === 0x44 && // D
      bytes[3] === 0x46 && // F
      bytes[4] === 0x2d // -
    );
  }

  return false;
}

/** Formats byte counts into readable labels (e.g., "1.4 MB"). */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  return `${(kb / 1024).toFixed(2)} MB`;
}
