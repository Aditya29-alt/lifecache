import { NextResponse, type NextRequest } from "next/server";
import { sanitizeRedirectPath } from "@/lib/supabase/auth-routes";
import { createClient } from "@/lib/supabase/server";

/**
 * Handles Supabase Auth email verification / PKCE code exchange callbacks.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const nextPath = sanitizeRedirectPath(searchParams.get("next"));

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}${nextPath}`);
    }
  }

  const loginUrl = new URL("/login", origin);
  loginUrl.searchParams.set(
    "error",
    "Could not verify authentication callback. Please sign in again.",
  );
  return NextResponse.redirect(loginUrl);
}
