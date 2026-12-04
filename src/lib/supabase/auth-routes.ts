export const PROTECTED_ROUTE_PREFIXES = [
  "/timeline",
  "/capture",
  "/ask",
  "/graph",
  "/memories",
] as const;

export const AUTH_ROUTES = ["/login", "/signup"] as const;

/** Checks whether a pathname requires an authenticated Supabase session. */
export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/** Checks whether a pathname is a guest-only auth screen. */
export function isAuthPath(pathname: string): boolean {
  return AUTH_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );
}

/**
 * Normalizes an optional post-login redirect target to a safe same-origin path.
 * Falls back to "/timeline" if missing or potentially unsafe (open redirect).
 */
export function sanitizeRedirectPath(nextPath: string | null | undefined): string {
  if (!nextPath) {
    return "/timeline";
  }

  const trimmed = nextPath.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return "/timeline";
  }

  return trimmed;
}
