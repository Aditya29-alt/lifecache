import { NextResponse, type NextRequest } from "next/server";
import { indexMemoryForSearch } from "@/lib/memories/indexing";
import { CAPTURES_BUCKET, evidenceIdSchema } from "@/lib/schemas/evidence";
import { memoryIdSchema } from "@/lib/schemas/memory";
import { createClient } from "@/lib/supabase/server";

interface RouteParamsContext {
  params: Promise<{ id: string; evidenceId: string }>;
}

/**
 * Unlinks and removes an uploaded evidence attachment owned by the authenticated user.
 */
export async function DELETE(
  _request: NextRequest,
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

  const { id, evidenceId } = await context.params;
  const parsedMemoryId = memoryIdSchema.safeParse(id);
  const parsedEvidenceId = evidenceIdSchema.safeParse(evidenceId);

  if (!parsedMemoryId.success || !parsedEvidenceId.success) {
    return NextResponse.json(
      { error: "Invalid memory or evidence ID." },
      { status: 400 },
    );
  }

  const { data: link, error: lookupError } = await supabase
    .from("memory_evidence")
    .select("id, capture_id")
    .eq("id", parsedEvidenceId.data)
    .eq("memory_id", parsedMemoryId.data)
    .eq("user_id", user.id)
    .maybeSingle();

  if (lookupError) {
    return NextResponse.json(
      { error: "Failed to inspect evidence record." },
      { status: 500 },
    );
  }

  if (!link) {
    return NextResponse.json({ error: "Evidence not found." }, { status: 404 });
  }

  const { data: capture } = await supabase
    .from("captures")
    .select("id, storage_path")
    .eq("id", link.capture_id)
    .eq("user_id", user.id)
    .maybeSingle();

  const { data: deletedLink, error: deleteLinkError } = await supabase
    .from("memory_evidence")
    .delete()
    .eq("id", link.id)
    .eq("memory_id", parsedMemoryId.data)
    .eq("user_id", user.id)
    .select("id")
    .maybeSingle();

  if (deleteLinkError) {
    return NextResponse.json(
      { error: "Failed to remove evidence link." },
      { status: 500 },
    );
  }

  if (!deletedLink) {
    return NextResponse.json({ error: "Evidence not found." }, { status: 404 });
  }

  if (capture) {
    const { count } = await supabase
      .from("memory_evidence")
      .select("id", { count: "exact", head: true })
      .eq("capture_id", capture.id)
      .eq("user_id", user.id);

    if ((count ?? 0) === 0) {
      await supabase
        .from("captures")
        .delete()
        .eq("id", capture.id)
        .eq("user_id", user.id);

      if (
        capture.storage_path &&
        capture.storage_path.startsWith(`${user.id}/`)
      ) {
        await supabase.storage
          .from(CAPTURES_BUCKET)
          .remove([capture.storage_path]);
      }
    }
  }

  try {
    await indexMemoryForSearch(supabase, user.id, parsedMemoryId.data);
  } catch {
    // Best-effort index refresh after evidence removal.
  }

  return NextResponse.json(
    { deletedEvidenceId: deletedLink.id },
    { status: 200 },
  );
}
