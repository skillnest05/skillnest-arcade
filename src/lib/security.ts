import crypto from "node:crypto";
import type { RunStartResponse } from "@/lib/types";

export const MIN_RUN_DURATION_MS = 2_000;
export const MAX_RUN_DURATION_MS = 3_600_000;
export const MIN_SCORE = 1;
export const MAX_SCORE = 500_000;
export const MIN_COMBO = 1;
export const MAX_COMBO = 50;
export const MAX_TRACKED_RUN_IDS = 10_000;

const HANDLE_REGEX = /^[a-zA-Z0-9_-]{2,20}$/;
const DEV_ONLY_FALLBACK_SECRET =
  "skillnest-arcade-dev-only-insecure-hmac-secret";

const globalForReplay = globalThis as typeof globalThis & {
  __skillnestConsumedRunIds?: Set<string>;
};

function getConsumedRunIdSet(): Set<string> {
  if (!globalForReplay.__skillnestConsumedRunIds) {
    globalForReplay.__skillnestConsumedRunIds = new Set<string>();
  }
  return globalForReplay.__skillnestConsumedRunIds;
}

function signRunPayload(
  secret: string,
  runId: string,
  startedAt: number,
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`${runId}:${startedAt}`)
    .digest("hex");
}

/**
 * Resolve the server-side HMAC secret, throwing in production when unset
 * and falling back to a dev/test-only secret outside production.
 */
export function getArcadeHmacSecret(): string {
  const configured = process.env.ARCADE_HMAC_SECRET?.trim();
  if (configured) {
    return configured;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("ARCADE_HMAC_SECRET must be set in production.");
  }
  return DEV_ONLY_FALLBACK_SECRET;
}

/**
 * Issue a signed run token tied to a generated runId and server timestamp.
 */
export function createRunToken(
  secret: string,
  nowMs: number = Date.now(),
): RunStartResponse {
  if (typeof secret !== "string" || secret.length === 0) {
    throw new Error("HMAC secret must be a non-empty string.");
  }
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) {
    throw new Error("nowMs must be a finite number.");
  }

  const runId = crypto.randomUUID();
  const startedAt = Math.trunc(nowMs);
  const token = signRunPayload(secret, runId, startedAt);

  return { runId, startedAt, token };
}

/**
 * Verify an HMAC-SHA256 run token in constant time.
 */
export function verifyRunToken(
  secret: string,
  runId: string,
  startedAt: number,
  token: string,
): boolean {
  if (
    typeof secret !== "string" ||
    secret.length === 0 ||
    typeof runId !== "string" ||
    runId.length === 0 ||
    runId.length > 200 ||
    runId.includes(":") ||
    typeof startedAt !== "number" ||
    !Number.isFinite(startedAt) ||
    typeof token !== "string" ||
    token.length === 0
  ) {
    return false;
  }

  const expectedHex = signRunPayload(secret, runId, startedAt);
  const providedBuf = Buffer.from(token, "utf8");
  const expectedBuf = Buffer.from(expectedHex, "utf8");

  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Compute the pinned maximum plausible score for a given elapsed run duration.
 */
export function maxTheoreticalScore(elapsedMs: number): number {
  if (typeof elapsedMs !== "number" || !Number.isFinite(elapsedMs)) {
    return 0;
  }
  return Math.min(
    MAX_SCORE,
    Math.floor(500 + (Math.max(0, elapsedMs) / 1000) * 3500),
  );
}

/**
 * Strip an optional single leading '@' and validate a GitHub-safe player handle.
 */
export function normalizeHandle(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const stripped = raw.trim().replace(/^@/, "");
  if (!HANDLE_REGEX.test(stripped)) {
    return null;
  }
  return stripped;
}

/**
 * Record a runId in a bounded in-memory replay set; returns false if already consumed.
 */
export function consumeRunId(runId: string): boolean {
  const consumed = getConsumedRunIdSet();
  if (consumed.has(runId)) {
    return false;
  }
  if (consumed.size >= MAX_TRACKED_RUN_IDS) {
    const oldest = consumed.values().next().value;
    if (oldest !== undefined) {
      consumed.delete(oldest);
    }
  }
  consumed.add(runId);
  return true;
}

/**
 * Release a previously consumed runId (e.g. after a transient upstream dispatch failure).
 */
export function releaseRunId(runId: string): void {
  getConsumedRunIdSet().delete(runId);
}

/**
 * Clear tracked runIds (intended for test isolation).
 */
export function clearConsumedRunIds(): void {
  getConsumedRunIdSet().clear();
}
