import { NextResponse, type NextRequest } from "next/server";
import {
  captureIdSchema,
  CAPTURES_BUCKET,
  EVIDENCE_SIGNED_URL_TTL_SECONDS,
} from "@/lib/schemas/evidence";
import { createClient } from "@/lib/supabase/server";

interface RouteParamsContext {
  params: Promise<{ captureId: string }>;
}

/**
 * Generates a short-lived signed URL for viewing or downloading an authenticated user's
 * private capture file from Supabase Storage.
 */
export async function GET(
  request: NextRequest,
  context: RouteParamsContext,
) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401 },
    );
  }

  const { captureId } = await context.params;
  const parsedCaptureId = captureIdSchema.safeParse(captureId);
  if (!parsedCaptureId.success) {
    return NextResponse.json(
      { error: "Invalid capture ID." },
      { status: 400 },
    );
  }

  const { data: capture, error: captureError } = await supabase
    .from("captures")
    .select("id, user_id, title, storage_path")
    .eq("id", parsedCaptureId.data)
    .eq("user_id", user.id)
    .maybeSingle();

  if (captureError) {
    return NextResponse.json(
      { error: "Failed to verify capture ownership." },
      { status: 500 },
    );
  }

  if (
    !capture ||
    !capture.storage_path ||
    !capture.storage_path.startsWith(`${user.id}/`)
  ) {
    return NextResponse.json({ error: "Capture not found." }, { status: 404 });
  }

  const shouldDownload = request.nextUrl.searchParams.get("download") === "1";
  const { data: signedData, error: signError } = await supabase.storage
    .from(CAPTURES_BUCKET)
    .createSignedUrl(
      capture.storage_path,
      EVIDENCE_SIGNED_URL_TTL_SECONDS,
      shouldDownload ? { download: capture.title ?? true } : undefined,
    );

  if (signError || !signedData?.signedUrl) {
    const message = signError?.message?.toLowerCase() ?? "";
    if (message.includes("not found") || message.includes("404")) {
      return NextResponse.json(
        { error: "Evidence file is missing or unavailable." },
        { status: 404 },
      );
    }
    return NextResponse.json(
      { error: "Failed to generate signed URL." },
      { status: 500 },
    );
  }

  return NextResponse.json(
    {
      signedUrl: signedData.signedUrl,
      expiresIn: EVIDENCE_SIGNED_URL_TTL_SECONDS,
    },
    { status: 200 },
  );
}
