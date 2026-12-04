import { NextResponse } from "next/server";
import { dispatchScoreToGitHub } from "@/lib/github-dispatch";
import {
  checkRateLimit,
  consumeRunId,
  getArcadeHmacSecret,
  getClientIp,
  isSameOriginPost,
  MAX_COMBO,
  MAX_RUN_DURATION_MS,
  MAX_SCORE,
  maxTheoreticalScore,
  MIN_COMBO,
  MIN_RUN_DURATION_MS,
  MIN_SCORE,
  normalizeHandle,
  readBoundedJsonBody,
  releaseRunId,
  validateOptionalStats,
  verifyRunToken,
} from "@/lib/security";
import type { ScoreSubmitResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store, max-age=0" };
const SCORE_RATE_LIMIT = 15;
const SCORE_RATE_WINDOW_MS = 60_000;

function scoreError(
  status: number,
  error: string,
  extra?: Partial<ScoreSubmitResponse>,
  extraHeaders?: Record<string, string>,
) {
  return NextResponse.json<ScoreSubmitResponse>(
    {
      ok: false,
      dispatched: false,
      error,
      ...extra,
    },
    { status, headers: { ...NO_STORE_HEADERS, ...extraHeaders } },
  );
}

/**
 * Validate origin, rate limits, request payload bounds, HMAC signature,
 * elapsed-time score ceiling, player handle, and replay status before dispatching.
 */
export async function POST(request: Request) {
  if (!isSameOriginPost(request)) {
    return scoreError(403, "Cross-origin requests are not allowed.");
  }

  const clientIp = getClientIp(request);
  const rate = checkRateLimit(
    "score_submit",
    clientIp,
    SCORE_RATE_LIMIT,
    SCORE_RATE_WINDOW_MS,
  );
  if (!rate.allowed) {
    return scoreError(
      429,
      "Too many score submissions. Please wait a moment.",
      undefined,
      { "Retry-After": String(rate.retryAfterSec) },
    );
  }

  const parsed = await readBoundedJsonBody(request);
  if (!parsed.ok) {
    return scoreError(parsed.status, parsed.error);
  }
  const body = parsed.data;

  let secret: string;
  try {
    secret = getArcadeHmacSecret();
  } catch {
    return scoreError(500, "Run verification service is unavailable.");
  }

  const { runId, startedAt, token } = body;
  if (
    typeof runId !== "string" ||
    typeof startedAt !== "number" ||
    typeof token !== "string" ||
    !verifyRunToken(secret, runId, startedAt, token)
  ) {
    return scoreError(401, "Invalid or tampered run token.");
  }

  const nowMs = Date.now();
  const serverElapsedMs = nowMs - startedAt;
  if (serverElapsedMs < MIN_RUN_DURATION_MS) {
    return scoreError(
      400,
      `Run duration must be at least ${MIN_RUN_DURATION_MS}ms.`,
    );
  }
  if (serverElapsedMs > MAX_RUN_DURATION_MS) {
    return scoreError(
      400,
      `Run token expired after ${MAX_RUN_DURATION_MS}ms.`,
    );
  }

  const { score, maxCombo } = body;
  if (
    typeof score !== "number" ||
    !Number.isInteger(score) ||
    score < MIN_SCORE ||
    score > MAX_SCORE
  ) {
    return scoreError(
      400,
      `Score must be an integer between ${MIN_SCORE} and ${MAX_SCORE}.`,
    );
  }

  if (
    typeof maxCombo !== "number" ||
    !Number.isInteger(maxCombo) ||
    maxCombo < MIN_COMBO ||
    maxCombo > MAX_COMBO
  ) {
    return scoreError(
      400,
      `maxCombo must be an integer between ${MIN_COMBO} and ${MAX_COMBO}.`,
    );
  }

  const ceiling = maxTheoreticalScore(serverElapsedMs);
  if (score > ceiling) {
    return scoreError(
      400,
      `Score ${score} exceeds theoretical ceiling (${ceiling}) for elapsed time.`,
    );
  }

  const statsCheck = validateOptionalStats(body.stats, serverElapsedMs);
  if (!statsCheck.ok) {
    return scoreError(400, statsCheck.error);
  }

  const handle = normalizeHandle(body.handle);
  if (!handle) {
    return scoreError(
      400,
      "Handle must be 2-20 characters using letters, numbers, '_' or '-' (optional leading @).",
    );
  }

  if (!consumeRunId(runId)) {
    return scoreError(409, "This run has already been submitted.");
  }

  const dispatchResult = await dispatchScoreToGitHub({
    handle,
    score,
    maxCombo,
    submittedAt: new Date(nowMs).toISOString(),
  });

  if (!dispatchResult.ok) {
    releaseRunId(runId);
    return scoreError(
      502,
      dispatchResult.error ?? "Unable to sync score to GitHub right now.",
      {
        simulated: false,
        handle,
        score,
      },
    );
  }

  return NextResponse.json<ScoreSubmitResponse>(
    {
      ok: true,
      simulated: dispatchResult.simulated,
      dispatched: dispatchResult.dispatched,
      handle,
      score,
      message: dispatchResult.message,
    },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}
