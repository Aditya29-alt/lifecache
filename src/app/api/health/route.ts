import { connection, NextResponse } from "next/server";
import { getEnvReadiness } from "@/lib/env";

/**
 * Runtime health check endpoint reporting service availability and
 * non-sensitive environment readiness booleans.
 */
export async function GET() {
  await connection();

  const readiness = getEnvReadiness();

  return NextResponse.json(
    {
      status: "ok",
      app: "lifecache",
      timestamp: new Date().toISOString(),
      checks: readiness,
    },
    { status: 200 },
  );
}
