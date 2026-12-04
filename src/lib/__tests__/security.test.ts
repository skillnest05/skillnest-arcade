import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkRateLimit,
  clearConsumedRunIds,
  clearRateLimits,
  consumeRunId,
  createRunToken,
  getArcadeHmacSecret,
  isSameOriginPost,
  MAX_TRACKED_RUN_IDS,
  maxTheoreticalScore,
  normalizeHandle,
  validateOptionalStats,
  verifyRunToken,
} from "@/lib/security";

describe("security utilities", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    clearConsumedRunIds();
    clearRateLimits();
  });

  describe("createRunToken and verifyRunToken", () => {
    const secret = "test-hmac-secret-0123456789abcdef";

    it("creates a signed run token that passes verification", () => {
      const startedAt = 1_764_720_000_000;
      const run = createRunToken(secret, startedAt);

      expect(run.runId).toBeTruthy();
      expect(typeof run.runId).toBe("string");
      expect(run.startedAt).toBe(startedAt);
      expect(run.token).toMatch(/^[0-9a-f]{64}$/);
      expect(verifyRunToken(secret, run.runId, run.startedAt, run.token)).toBe(
        true,
      );
    });

    it("rejects tampered startedAt, runId, token, or mismatched secret", () => {
      const run = createRunToken(secret, 1_764_720_000_000);

      expect(
        verifyRunToken(secret, run.runId, run.startedAt + 1, run.token),
      ).toBe(false);
      expect(
        verifyRunToken(secret, `${run.runId}-x`, run.startedAt, run.token),
      ).toBe(false);

      const tamperedToken =
        (run.token[0] === "a" ? "b" : "a") + run.token.slice(1);
      expect(
        verifyRunToken(secret, run.runId, run.startedAt, tamperedToken),
      ).toBe(false);
      expect(
        verifyRunToken(secret, run.runId, run.startedAt, "short-token"),
      ).toBe(false);
      expect(
        verifyRunToken("wrong-secret", run.runId, run.startedAt, run.token),
      ).toBe(false);
      expect(verifyRunToken("", run.runId, run.startedAt, run.token)).toBe(
        false,
      );
      expect(
        verifyRunToken(secret, "bad:runid", run.startedAt, run.token),
      ).toBe(false);
    });

    it("throws when creating a token with an empty secret", () => {
      expect(() => createRunToken("")).toThrow();
    });
  });

  describe("normalizeHandle", () => {
    it("strips an optional single leading @ and preserves valid characters", () => {
      expect(normalizeHandle("@SkillNest_05")).toBe("SkillNest_05");
      expect(normalizeHandle("Dev_Aria-1")).toBe("Dev_Aria-1");
      expect(normalizeHandle("  @octocat  ")).toBe("octocat");
      expect(normalizeHandle("ab")).toBe("ab");
      expect(normalizeHandle("a".repeat(20))).toBe("a".repeat(20));
    });

    it("returns null for empty, 1-char, too-long, non-string, or unsafe handles", () => {
      expect(normalizeHandle("")).toBeNull();
      expect(normalizeHandle("   ")).toBeNull();
      expect(normalizeHandle("@")).toBeNull();
      expect(normalizeHandle("a")).toBeNull();
      expect(normalizeHandle("@a")).toBeNull();
      expect(normalizeHandle("a".repeat(21))).toBeNull();
      expect(normalizeHandle("<script>")).toBeNull();
      expect(normalizeHandle("@@double")).toBeNull();
      expect(normalizeHandle("bad handle")).toBeNull();
      expect(normalizeHandle("user/repo")).toBeNull();
      expect(normalizeHandle(null)).toBeNull();
      expect(normalizeHandle(undefined)).toBeNull();
      expect(normalizeHandle(42)).toBeNull();
    });
  });

  describe("maxTheoreticalScore", () => {
    it("matches the pinned ceiling formula and caps at 500000", () => {
      expect(maxTheoreticalScore(-100)).toBe(500);
      expect(maxTheoreticalScore(0)).toBe(500);
      expect(maxTheoreticalScore(2000)).toBe(7500);
      expect(maxTheoreticalScore(10_000)).toBe(35_500);
      expect(maxTheoreticalScore(1_000_000)).toBe(500_000);
      expect(maxTheoreticalScore(Number.NaN)).toBe(0);
    });
  });

  describe("getArcadeHmacSecret", () => {
    it("allows a dev/test fallback when ARCADE_HMAC_SECRET is unset outside production", () => {
      vi.stubEnv("NODE_ENV", "test");
      vi.stubEnv("ARCADE_HMAC_SECRET", "");
      expect(getArcadeHmacSecret().length).toBeGreaterThan(0);
    });

    it("prefers ARCADE_HMAC_SECRET when configured", () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("ARCADE_HMAC_SECRET", "prod-secret-value");
      expect(getArcadeHmacSecret()).toBe("prod-secret-value");
    });

    it("throws in production when ARCADE_HMAC_SECRET is unset or too short", () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("ARCADE_HMAC_SECRET", "");
      expect(() => getArcadeHmacSecret()).toThrow(/ARCADE_HMAC_SECRET/);
      vi.stubEnv("ARCADE_HMAC_SECRET", "short-key");
      expect(() => getArcadeHmacSecret()).toThrow(/16 characters/);
    });
  });

  describe("rate limit, origin, and stats validators", () => {
    it("enforces same-origin on browser Origin headers and enforces sliding-window limits", () => {
      const sameOriginReq = new Request("https://skillnest-arcade.vercel.app/api/score", {
        method: "POST",
        headers: {
          host: "skillnest-arcade.vercel.app",
          origin: "https://skillnest-arcade.vercel.app",
        },
      });
      const crossOriginReq = new Request("https://skillnest-arcade.vercel.app/api/score", {
        method: "POST",
        headers: {
          host: "skillnest-arcade.vercel.app",
          origin: "https://evil.example",
        },
      });
      expect(isSameOriginPost(sameOriginReq)).toBe(true);
      expect(isSameOriginPost(crossOriginReq)).toBe(false);

      expect(checkRateLimit("test", "1.2.3.4", 2, 60_000, 1_000).allowed).toBe(true);
      expect(checkRateLimit("test", "1.2.3.4", 2, 60_000, 2_000).allowed).toBe(true);
      const blocked = checkRateLimit("test", "1.2.3.4", 2, 60_000, 3_000);
      expect(blocked.allowed).toBe(false);
      expect(blocked.retryAfterSec).toBeGreaterThan(0);
    });

    it("rejects tampered or negative optional run stats", () => {
      expect(validateOptionalStats(undefined, 10_000)).toEqual({ ok: true });
      expect(
        validateOptionalStats(
          { commitsCollected: 5, jumps: 4, durationMs: 10_000 },
          10_000,
        ),
      ).toEqual({ ok: true });
      expect(
        validateOptionalStats(
          { commitsCollected: -1, jumps: 4, durationMs: 10_000 },
          10_000,
        ).ok,
      ).toBe(false);
      expect(
        validateOptionalStats(
          { commitsCollected: 5, jumps: 4, durationMs: 50_000 },
          10_000,
        ).ok,
      ).toBe(false);
    });
  });

  describe("consumeRunId replay guard", () => {
    it("allows the first submission and rejects replays", () => {
      expect(consumeRunId("run-1")).toBe(true);
      expect(consumeRunId("run-1")).toBe(false);
      expect(consumeRunId("run-2")).toBe(true);
    });

    it("evicts the oldest entry when exceeding MAX_TRACKED_RUN_IDS", () => {
      for (let i = 0; i < MAX_TRACKED_RUN_IDS; i += 1) {
        expect(consumeRunId(`run-${i}`)).toBe(true);
      }
      expect(consumeRunId("run-0")).toBe(false);
      expect(consumeRunId("run-overflow")).toBe(true);
      expect(consumeRunId("run-1")).toBe(false);
      expect(consumeRunId("run-0")).toBe(true);
    });
  });
});
