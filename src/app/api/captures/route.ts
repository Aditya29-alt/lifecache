import { NextResponse } from "next/server";
import { listUserFileCaptures } from "@/lib/memories/evidence";
import { createClient } from "@/lib/supabase/server";

/**
 * Lists uploaded image/document captures belonging to the authenticated user
 * so existing evidence can be linked across memories without exposing Storage paths.
 */
export async function GET() {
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

  try {
    const captures = await listUserFileCaptures(supabase, user.id);
    return NextResponse.json({ captures }, { status: 200 });
  } catch {
    return NextResponse.json(
      { error: "Failed to load captures." },
      { status: 500 },
    );
  }
}
