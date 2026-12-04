import { NextResponse, type NextRequest } from "next/server";
import { listMemoryEvidenceWithUrls } from "@/lib/memories/evidence";
import { indexMemoryForSearch } from "@/lib/memories/indexing";
import { getUserMemoryById } from "@/lib/memories/queries";
import {
  buildCaptureStoragePath,
  CAPTURES_BUCKET,
  EVIDENCE_SIGNED_URL_TTL_SECONDS,
  getSourceTypeForMime,
  linkEvidenceSchema,
  matchesFileMagicBytes,
  sanitizeStorageFilename,
  validateEvidenceFileMetadata,
} from "@/lib/schemas/evidence";
import { memoryIdSchema } from "@/lib/schemas/memory";
import { createClient } from "@/lib/supabase/server";

interface RouteParamsContext {
  params: Promise<{ id: string }>;
}

type AuthorizedMemoryEvidenceResult =
  | { ok: false; errorResponse: NextResponse }
  | {
      ok: true;
      supabase: Awaited<ReturnType<typeof createClient>>;
      user: { id: string };
      memory: NonNullable<Awaited<ReturnType<typeof getUserMemoryById>>>;
    };

async function authorizeMemoryEvidence(
  context: RouteParamsContext,
): Promise<AuthorizedMemoryEvidenceResult> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      ok: false,
      errorResponse: NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      ),
    };
  }

  const { id } = await context.params;
  const parsedId = memoryIdSchema.safeParse(id);
  if (!parsedId.success) {
    return {
      ok: false,
      errorResponse: NextResponse.json(
        { error: parsedId.error.issues[0]?.message ?? "Invalid memory ID." },
        { status: 400 },
      ),
    };
  }

  let memory: Awaited<ReturnType<typeof getUserMemoryById>>;
  try {
    memory = await getUserMemoryById(supabase, user.id, parsedId.data);
  } catch {
    return {
      ok: false,
      errorResponse: NextResponse.json(
        { error: "Failed to verify memory ownership." },
        { status: 500 },
      ),
    };
  }

  if (!memory) {
    return {
      ok: false,
      errorResponse: NextResponse.json(
        { error: "Memory not found." },
        { status: 404 },
      ),
    };
  }

  return { ok: true, supabase, user, memory };
}

/**
 * Lists linked evidence items and short-lived signed URLs for a memory.
 */
export async function GET(
  _request: NextRequest,
  context: RouteParamsContext,
) {
  const auth = await authorizeMemoryEvidence(context);
  if (!auth.ok) {
    return auth.errorResponse;
  }

  try {
    const items = await listMemoryEvidenceWithUrls(
      auth.supabase,
      auth.user.id,
      auth.memory.id,
    );
    return NextResponse.json({ items }, { status: 200 });
  } catch {
    return NextResponse.json(
      { error: "Failed to load memory evidence." },
      { status: 500 },
    );
  }
}

async function handleLinkExistingCapture(
  request: NextRequest,
  auth: Extract<AuthorizedMemoryEvidenceResult, { ok: true }>,
) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  const parsed = linkEvidenceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid evidence link payload.",
      },
      { status: 400 },
    );
  }

  const { captureId, excerpt, rationale } = parsed.data;

  const { data: capture, error: captureError } = await auth.supabase
    .from("captures")
    .select(
      "id, user_id, title, mime_type, file_size_bytes, source_type, storage_path, created_at",
    )
    .eq("id", captureId)
    .eq("user_id", auth.user.id)
    .maybeSingle();

  if (captureError) {
    return NextResponse.json(
      { error: "Failed to verify capture ownership." },
      { status: 500 },
    );
  }

  if (
    !capture ||
    (capture.storage_path &&
      !capture.storage_path.startsWith(`${auth.user.id}/`))
  ) {
    return NextResponse.json({ error: "Capture not found." }, { status: 404 });
  }

  const { data: existingLink, error: duplicateCheckError } = await auth.supabase
    .from("memory_evidence")
    .select("id")
    .eq("memory_id", auth.memory.id)
    .eq("capture_id", capture.id)
    .eq("user_id", auth.user.id)
    .maybeSingle();

  if (duplicateCheckError) {
    return NextResponse.json(
      { error: "Failed to verify existing evidence links." },
      { status: 500 },
    );
  }

  if (existingLink) {
    return NextResponse.json(
      { error: "This capture is already linked to this memory." },
      { status: 409 },
    );
  }

  const { data: evidenceLink, error: linkError } = await auth.supabase
    .from("memory_evidence")
    .insert({
      user_id: auth.user.id,
      memory_id: auth.memory.id,
      capture_id: capture.id,
      excerpt: excerpt ?? null,
      rationale: rationale ?? null,
    })
    .select("id, memory_id, capture_id, excerpt, rationale, created_at")
    .single();

  if (linkError) {
    if (linkError.code === "23505") {
      return NextResponse.json(
        { error: "This capture is already linked to this memory." },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: "Failed to link capture to memory." },
      { status: 500 },
    );
  }

  if (!evidenceLink) {
    return NextResponse.json(
      { error: "Failed to link capture to memory." },
      { status: 500 },
    );
  }

  let signedUrl: string | null = null;
  if (capture.storage_path) {
    const { data: signedData } = await auth.supabase.storage
      .from(CAPTURES_BUCKET)
      .createSignedUrl(capture.storage_path, EVIDENCE_SIGNED_URL_TTL_SECONDS);
    signedUrl = signedData?.signedUrl ?? null;
  }

  const fallbackName =
    capture.storage_path?.split("/").pop() ?? "evidence-file";

  try {
    await indexMemoryForSearch(auth.supabase, auth.user.id, auth.memory.id);
  } catch {
    // Never block evidence linking if embedding generation fails.
  }

  return NextResponse.json(
    {
      evidence: {
        evidenceId: evidenceLink.id,
        captureId: capture.id,
        memoryId: auth.memory.id,
        fileName: capture.title ?? fallbackName,
        mimeType: capture.mime_type ?? "application/octet-stream",
        fileSizeBytes: capture.file_size_bytes ?? 0,
        sourceType: capture.source_type,
        signedUrl,
        fileAvailable: Boolean(signedUrl),
        excerpt: evidenceLink.excerpt,
        rationale: evidenceLink.rationale,
        createdAt: evidenceLink.created_at,
      },
    },
    { status: 201 },
  );
}

/**
 * Links an existing capture (`application/json`) or uploads a new image/PDF
 * (`multipart/form-data`) to private Supabase Storage and links it to the memory.
 */
export async function POST(
  request: NextRequest,
  context: RouteParamsContext,
) {
  const auth = await authorizeMemoryEvidence(context);
  if (!auth.ok) {
    return auth.errorResponse;
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    return handleLinkExistingCapture(request, auth);
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid multipart/form-data or JSON." },
      { status: 400 },
    );
  }

  const uploadedEntry = formData.get("file");
  if (!(uploadedEntry instanceof File)) {
    return NextResponse.json(
      { error: "A file field is required." },
      { status: 400 },
    );
  }

  const metaCheck = validateEvidenceFileMetadata({
    name: uploadedEntry.name,
    type: uploadedEntry.type,
    size: uploadedEntry.size,
  });

  if (!metaCheck.ok) {
    return NextResponse.json({ error: metaCheck.error }, { status: 400 });
  }

  const buffer = new Uint8Array(await uploadedEntry.arrayBuffer());
  if (buffer.byteLength <= 0 || buffer.byteLength !== uploadedEntry.size) {
    return NextResponse.json(
      { error: "Uploaded file payload is invalid or empty." },
      { status: 400 },
    );
  }

  if (!matchesFileMagicBytes(buffer, metaCheck.mimeType)) {
    return NextResponse.json(
      {
        error: "File contents do not match the declared image or PDF format.",
      },
      { status: 400 },
    );
  }

  const captureId = crypto.randomUUID();
  const safeFilename = sanitizeStorageFilename(
    uploadedEntry.name,
    metaCheck.mimeType,
  );
  const storagePath = buildCaptureStoragePath(
    auth.user.id,
    captureId,
    safeFilename,
  );
  const sourceType = getSourceTypeForMime(metaCheck.mimeType);

  const { error: uploadError } = await auth.supabase.storage
    .from(CAPTURES_BUCKET)
    .upload(storagePath, buffer, {
      contentType: metaCheck.mimeType,
      upsert: false,
    });

  if (uploadError) {
    return NextResponse.json(
      { error: "Failed to upload file to storage. Please try again." },
      { status: 500 },
    );
  }

  const { data: capture, error: captureError } = await auth.supabase
    .from("captures")
    .insert({
      id: captureId,
      user_id: auth.user.id,
      source_type: sourceType,
      title: safeFilename,
      storage_bucket: CAPTURES_BUCKET,
      storage_path: storagePath,
      mime_type: metaCheck.mimeType,
      file_size_bytes: buffer.byteLength,
      occurred_at: auth.memory.occurred_start,
      metadata: {
        original_filename: uploadedEntry.name,
      },
      processing_status: "pending",
    })
    .select(
      "id, title, mime_type, file_size_bytes, source_type, storage_path, created_at",
    )
    .single();

  if (captureError || !capture) {
    await auth.supabase.storage.from(CAPTURES_BUCKET).remove([storagePath]);
    return NextResponse.json(
      { error: "Failed to record uploaded capture. Please try again." },
      { status: 500 },
    );
  }

  const { data: evidenceLink, error: linkError } = await auth.supabase
    .from("memory_evidence")
    .insert({
      user_id: auth.user.id,
      memory_id: auth.memory.id,
      capture_id: capture.id,
    })
    .select("id, memory_id, capture_id, excerpt, rationale, created_at")
    .single();

  if (linkError || !evidenceLink) {
    await auth.supabase
      .from("captures")
      .delete()
      .eq("id", capture.id)
      .eq("user_id", auth.user.id);
    await auth.supabase.storage.from(CAPTURES_BUCKET).remove([storagePath]);

    if (linkError?.code === "23505") {
      return NextResponse.json(
        { error: "This capture is already linked to this memory." },
        { status: 409 },
      );
    }

    return NextResponse.json(
      { error: "Failed to link evidence to memory. Please try again." },
      { status: 500 },
    );
  }

  const { data: signedData } = await auth.supabase.storage
    .from(CAPTURES_BUCKET)
    .createSignedUrl(storagePath, EVIDENCE_SIGNED_URL_TTL_SECONDS);

  const signedUrl = signedData?.signedUrl ?? null;

  try {
    await indexMemoryForSearch(auth.supabase, auth.user.id, auth.memory.id);
  } catch {
    // Never block evidence upload response if embedding generation fails.
  }

  return NextResponse.json(
    {
      evidence: {
        evidenceId: evidenceLink.id,
        captureId: capture.id,
        memoryId: auth.memory.id,
        fileName: capture.title ?? safeFilename,
        mimeType: capture.mime_type ?? metaCheck.mimeType,
        fileSizeBytes: capture.file_size_bytes ?? buffer.byteLength,
        sourceType: capture.source_type,
        signedUrl,
        fileAvailable: Boolean(signedUrl),
        excerpt: evidenceLink.excerpt ?? null,
        rationale: evidenceLink.rationale ?? null,
        createdAt: evidenceLink.created_at,
      },
    },
    { status: 201 },
  );
}
