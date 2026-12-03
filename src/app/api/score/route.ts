import { NextResponse } from "next/server";
import { dispatchScoreToGitHub } from "@/lib/github-dispatch";
import {
  consumeRunId,
  getArcadeHmacSecret,
  MAX_COMBO,
  MAX_RUN_DURATION_MS,
  MAX_SCORE,
  maxTheoreticalScore,
  MIN_COMBO,
  MIN_RUN_DURATION_MS,
  MIN_SCORE,
  normalizeHandle,
  releaseRunId,
  verifyRunToken,
} from "@/lib/security";
import type { ScoreSubmitResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

function scoreError(
  status: number,
  error: string,
  extra?: Partial<ScoreSubmitResponse>,
) {
  return NextResponse.json<ScoreSubmitResponse>(
    {
      ok: false,
      dispatched: false,
      error,
      ...extra,
    },
    { status },
  );
}

/**
 * Validate run token authenticity, server elapsed time, score plausibility,
 * player handle, and replay status before dispatching the score to GitHub.
 */
export async function POST(request: Request) {
  // 1. Parse JSON cleanly
  let parsedBody: unknown;
  try {
    parsedBody = await request.json();
  } catch {
    return scoreError(400, "Malformed JSON request body.");
  }

  if (
    !parsedBody ||
    typeof parsedBody !== "object" ||
    Array.isArray(parsedBody)
  ) {
    return scoreError(400, "Request body must be a JSON object.");
  }

  const body = parsedBody as Record<string, unknown>;

  // 2. Verify runId, startedAt, and token via HMAC
  let secret: string;
  try {
    secret = getArcadeHmacSecret();
  } catch {
    return scoreError(500, "Arcade run signing secret is not configured.");
  }

  const runId = body.runId;
  const startedAt = body.startedAt;
  const token = body.token;

  if (
    typeof runId !== "string" ||
    typeof startedAt !== "number" ||
    typeof token !== "string" ||
    !verifyRunToken(secret, runId, startedAt, token)
  ) {
    return scoreError(401, "Invalid or tampered run token.");
  }

  // 3. Check server elapsed time bounds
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

  // 4. Validate integer score, combo bounds, and theoretical score ceiling
  const score = body.score;
  const maxCombo = body.maxCombo;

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

  // 5. Validate and normalize player handle before consuming runId
  const handle = normalizeHandle(body.handle);
  if (!handle) {
    return scoreError(
      400,
      "Handle must be 2-20 characters using letters, numbers, '_' or '-' (optional leading @).",
    );
  }

  // 6. Check and consume runId only after all input/plausibility validations pass
  if (!consumeRunId(runId)) {
    return scoreError(409, "This run has already been submitted.");
  }

  // 7. Dispatch to GitHub Actions (or simulate when GITHUB_DISPATCH_TOKEN is unset)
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
      dispatchResult.error ?? "Failed to dispatch score to GitHub.",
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
    { status: 200 },
  );
}
