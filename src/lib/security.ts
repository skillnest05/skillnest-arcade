import crypto from "node:crypto";
import type { RunStartResponse } from "@/lib/types";

export const MIN_RUN_DURATION_MS = 2_000;
export const MAX_RUN_DURATION_MS = 3_600_000;
export const MIN_SCORE = 1;
export const MAX_SCORE = 500_000;
export const MIN_COMBO = 1;
export const MAX_COMBO = 50;
export const MAX_TRACKED_RUN_IDS = 10_000;
export const MIN_PRODUCTION_SECRET_LENGTH = 16;
export const MAX_JSON_BODY_BYTES = 16_384;
const MAX_RATE_LIMIT_KEYS = 10_000;

const HANDLE_REGEX = /^[a-zA-Z0-9_-]{2,20}$/;
const DEV_ONLY_FALLBACK_SECRET =
  "skillnest-arcade-dev-only-insecure-hmac-secret";

const globalSecurityState = globalThis as typeof globalThis & {
  __skillnestConsumedRunIds?: Set<string>;
  __skillnestRateLimits?: Map<string, number[]>;
};

function getConsumedRunIdSet(): Set<string> {
  if (!globalSecurityState.__skillnestConsumedRunIds) {
    globalSecurityState.__skillnestConsumedRunIds = new Set<string>();
  }
  return globalSecurityState.__skillnestConsumedRunIds;
}

function getRateLimitMap(): Map<string, number[]> {
  if (!globalSecurityState.__skillnestRateLimits) {
    globalSecurityState.__skillnestRateLimits = new Map<string, number[]>();
  }
  return globalSecurityState.__skillnestRateLimits;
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
 * Resolve the server-side HMAC secret, requiring >= 16 chars in production
 * and using a dev/test fallback outside production.
 */
export function getArcadeHmacSecret(): string {
  const configured = process.env.ARCADE_HMAC_SECRET?.trim();
  if (configured) {
    if (
      process.env.NODE_ENV === "production" &&
      configured.length < MIN_PRODUCTION_SECRET_LENGTH
    ) {
      throw new Error(
        `ARCADE_HMAC_SECRET must be at least ${MIN_PRODUCTION_SECRET_LENGTH} characters in production.`,
      );
    }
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
 * Extract a bounded client IP identifier for sliding-window rate limiting.
 */
export function getClientIp(request?: Request): string {
  if (!request) {
    return "local";
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp && realIp.length <= 64) {
    return realIp;
  }
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first && first.length <= 64) {
      return first;
    }
  }
  return "local";
}

/**
 * Enforce same-origin browser requests when an Origin header is supplied.
 */
export function isSameOriginPost(request?: Request): boolean {
  if (!request) {
    return true;
  }
  const origin = request.headers.get("origin")?.trim();
  if (!origin) {
    return true;
  }
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }
  const forwardedHost = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  const hostHeader = forwardedHost || request.headers.get("host")?.trim();
  if (hostHeader) {
    return parsedOrigin.host.toLowerCase() === hostHeader.toLowerCase();
  }
  try {
    const reqUrl = new URL(request.url);
    return parsedOrigin.host.toLowerCase() === reqUrl.host.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Sliding-window per-key rate limiter backed by a bounded Map.
 */
export function checkRateLimit(
  bucket: string,
  key: string,
  limit: number,
  windowMs: number,
  nowMs: number = Date.now(),
): { allowed: boolean; retryAfterSec: number } {
  const store = getRateLimitMap();
  const compositeKey = `${bucket}:${key}`;
  const cutoff = nowMs - windowMs;
  const recent = (store.get(compositeKey) ?? []).filter((ts) => ts >= cutoff);

  if (recent.length >= limit) {
    const oldest = recent[0] ?? nowMs;
    const retryAfterSec = Math.max(
      1,
      Math.ceil((oldest + windowMs - nowMs) / 1000),
    );
    store.set(compositeKey, recent);
    return { allowed: false, retryAfterSec };
  }

  if (!store.has(compositeKey) && store.size >= MAX_RATE_LIMIT_KEYS) {
    const oldestKey = store.keys().next().value;
    if (oldestKey !== undefined) {
      store.delete(oldestKey);
    }
  }

  recent.push(nowMs);
  store.set(compositeKey, recent);
  return { allowed: true, retryAfterSec: 0 };
}

/**
 * Clear rate-limit buckets (intended for test isolation).
 */
export function clearRateLimits(): void {
  getRateLimitMap().clear();
}

/**
 * Parse a JSON object request body with strict content-type and byte-size limits.
 */
export async function readBoundedJsonBody(
  request: Request,
  maxBytes: number = MAX_JSON_BODY_BYTES,
): Promise<
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: number; error: string }
> {
  const contentType = request.headers.get("content-type")?.trim().toLowerCase();
  if (contentType !== undefined && !contentType.includes("application/json")) {
    return {
      ok: false,
      status: 415,
      error: "Content-Type must be application/json.",
    };
  }

  const rawLength = request.headers.get("content-length");
  if (rawLength !== null) {
    const declared = Number(rawLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: "Request payload exceeds size limit.",
      };
    }
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      status: 400,
      error: "Unable to read request body.",
    };
  }

  if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
    return {
      ok: false,
      status: 413,
      error: "Request payload exceeds size limit.",
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      status: 400,
      error: "Malformed JSON request body.",
    };
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed) ||
    Object.getPrototypeOf(parsed) !== Object.prototype
  ) {
    return {
      ok: false,
      status: 400,
      error: "Request body must be a JSON object.",
    };
  }

  return { ok: true, data: parsed as Record<string, unknown> };
}

/**
 * Validate optional client telemetry stats against server-measured run bounds.
 */
export function validateOptionalStats(
  rawStats: unknown,
  serverElapsedMs: number,
): { ok: true } | { ok: false; error: string } {
  if (rawStats === undefined) {
    return { ok: true };
  }
  if (
    !rawStats ||
    typeof rawStats !== "object" ||
    Array.isArray(rawStats) ||
    Object.getPrototypeOf(rawStats) !== Object.prototype
  ) {
    return { ok: false, error: "Invalid run stats object." };
  }

  const stats = rawStats as Record<string, unknown>;
  const { commitsCollected, jumps, durationMs } = stats;

  if (
    typeof commitsCollected !== "number" ||
    !Number.isInteger(commitsCollected) ||
    commitsCollected < 0 ||
    commitsCollected > 10_000
  ) {
    return { ok: false, error: "Invalid commitsCollected count." };
  }

  if (
    typeof jumps !== "number" ||
    !Number.isInteger(jumps) ||
    jumps < 0 ||
    jumps > 20_000
  ) {
    return { ok: false, error: "Invalid jumps count." };
  }

  const maxStatsDuration = Math.min(
    MAX_RUN_DURATION_MS,
    Math.max(0, serverElapsedMs) + 5_000,
  );
  if (
    typeof durationMs !== "number" ||
    !Number.isInteger(durationMs) ||
    durationMs < 0 ||
    durationMs > maxStatsDuration
  ) {
    return { ok: false, error: "Invalid durationMs value." };
  }

  return { ok: true };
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
