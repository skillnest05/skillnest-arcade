import { NextResponse } from "next/server";
import { createRunToken, getArcadeHmacSecret } from "@/lib/security";
import type { RunStartResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * Issue a signed run token to authorize a future score submission.
 */
export async function POST() {
  try {
    const secret = getArcadeHmacSecret();
    const runToken = createRunToken(secret);
    return NextResponse.json<RunStartResponse>(runToken, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json(
      { error: "Arcade run signing secret is not configured." },
      { status: 500 },
    );
  }
}
