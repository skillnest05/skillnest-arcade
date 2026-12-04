import { NextResponse } from "next/server";
import {
  checkRateLimit,
  createRunToken,
  getArcadeHmacSecret,
  getClientIp,
  isSameOriginPost,
} from "@/lib/security";
import type { RunStartResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store, max-age=0" };
const RUN_START_LIMIT = 30;
const RUN_START_WINDOW_MS = 60_000;

/**
 * Issue a signed run token to authorize a future score submission.
 */
export async function POST(request?: Request) {
  if (!isSameOriginPost(request)) {
    return NextResponse.json(
      { error: "Cross-origin requests are not allowed." },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  const clientIp = getClientIp(request);
  const rate = checkRateLimit(
    "run_start",
    clientIp,
    RUN_START_LIMIT,
    RUN_START_WINDOW_MS,
  );
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many run requests. Please wait a moment." },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(rate.retryAfterSec),
        },
      },
    );
  }

  try {
    const secret = getArcadeHmacSecret();
    const runToken = createRunToken(secret);
    return NextResponse.json<RunStartResponse>(runToken, {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  } catch {
    return NextResponse.json(
      { error: "Run verification service is unavailable." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
