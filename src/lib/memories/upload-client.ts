import type { MemoryEvidenceItem } from "@/lib/memories/evidence";

interface UploadEvidenceResponse {
  evidence?: MemoryEvidenceItem;
  error?: string;
}

/**
 * Uploads a single evidence file using XMLHttpRequest so callers receive
 * real browser upload progress events (0-100%).
 */
export function uploadEvidenceFileWithProgress(
  memoryId: string,
  file: File,
  onProgress: (percent: number) => void,
): Promise<MemoryEvidenceItem> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append("file", file);

    xhr.open("POST", `/api/memories/${memoryId}/evidence`);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const percent = Math.min(
          100,
          Math.round((event.loaded / event.total) * 100),
        );
        onProgress(percent);
      }
    };

    xhr.onload = () => {
      let parsed: UploadEvidenceResponse = {};
      try {
        parsed = JSON.parse(xhr.responseText) as UploadEvidenceResponse;
      } catch {
        parsed = {};
      }

      if (xhr.status >= 200 && xhr.status < 300 && parsed.evidence) {
        onProgress(100);
        resolve(parsed.evidence);
        return;
      }

      reject(
        new Error(
          parsed.error ??
            `Upload failed with status ${xhr.status || "unknown"}.`,
        ),
      );
    };

    xhr.onerror = () => {
      reject(new Error("Network error while uploading evidence file."));
    };

    xhr.send(formData);
  });
}
