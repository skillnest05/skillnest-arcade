import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getLeaderboard } from "@/app/api/leaderboard/route";
import { POST as startRun } from "@/app/api/run/start/route";
import { POST as submitScore } from "@/app/api/score/route";
import {
  clearConsumedRunIds,
  clearRateLimits,
  createRunToken,
  maxTheoreticalScore,
  verifyRunToken,
} from "@/lib/security";
import type {
  LeaderboardResponse,
  RunStartResponse,
  ScoreSubmitResponse,
} from "@/lib/types";

const TEST_SECRET = "vitest-arcade-secret-key-999";

function makeScoreRequest(body: unknown): Request {
  return new Request("http://localhost:3000/api/score", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Arcade API routes", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T12:00:00.000Z"));
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("ARCADE_HMAC_SECRET", TEST_SECRET);
    vi.stubEnv("GITHUB_DISPATCH_TOKEN", "");
    vi.stubEnv("GITHUB_REPO_OWNER", "skillnest05");
    vi.stubEnv("GITHUB_REPO_NAME", "skillnest05");
    clearConsumedRunIds();
    clearRateLimits();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearConsumedRunIds();
    clearRateLimits();
  });

  describe("POST /api/run/start", () => {
    it("issues a valid HMAC-signed run token", async () => {
      const response = await startRun();
      expect(response.status).toBe(200);
      const data = (await response.json()) as RunStartResponse;
      expect(data.runId).toBeTruthy();
      expect(data.startedAt).toBe(Date.now());
      expect(
        verifyRunToken(TEST_SECRET, data.runId, data.startedAt, data.token),
      ).toBe(true);
    });

    it("returns 500 in production when ARCADE_HMAC_SECRET is unset", async () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("ARCADE_HMAC_SECRET", "");
      const response = await startRun();
      expect(response.status).toBe(500);
    });
  });

  describe("POST /api/score", () => {
    it("rejects malformed JSON bodies with 400", async () => {
      const req = new Request("http://localhost:3000/api/score", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{not-valid-json",
      });
      const response = await submitScore(req);
      expect(response.status).toBe(400);
    });

    it("returns 500 in production when ARCADE_HMAC_SECRET is unset", async () => {
      const run = createRunToken(TEST_SECRET, Date.now() - 5000);
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("ARCADE_HMAC_SECRET", "");

      const response = await submitScore(
        makeScoreRequest({
          ...run,
          score: 1000,
          maxCombo: 3,
          handle: "@SkillNest_05",
        }),
      );
      expect(response.status).toBe(500);
    });

    it("rejects tampered startedAt or token with 401", async () => {
      const run = createRunToken(TEST_SECRET, Date.now() - 10_000);

      const tamperedTimeRes = await submitScore(
        makeScoreRequest({
          runId: run.runId,
          startedAt: run.startedAt - 5000,
          token: run.token,
          score: 1500,
          maxCombo: 3,
          handle: "SkillNest_05",
        }),
      );
      expect(tamperedTimeRes.status).toBe(401);

      const tamperedTokenRes = await submitScore(
        makeScoreRequest({
          runId: run.runId,
          startedAt: run.startedAt,
          token: "0".repeat(64),
          score: 1500,
          maxCombo: 3,
          handle: "SkillNest_05",
        }),
      );
      expect(tamperedTokenRes.status).toBe(401);
    });

    it("rejects runs shorter than 2000ms, future-dated runs, or expired runs (> 3600000ms) with 400", async () => {
      const now = Date.now();
      const tooShort = createRunToken(TEST_SECRET, now - 1999);
      const shortRes = await submitScore(
        makeScoreRequest({
          ...tooShort,
          score: 500,
          maxCombo: 2,
          handle: "SkillNest_05",
        }),
      );
      expect(shortRes.status).toBe(400);

      const futureRun = createRunToken(TEST_SECRET, now + 5000);
      const futureRes = await submitScore(
        makeScoreRequest({
          ...futureRun,
          score: 500,
          maxCombo: 2,
          handle: "SkillNest_05",
        }),
      );
      expect(futureRes.status).toBe(400);

      const expired = createRunToken(TEST_SECRET, now - 3_600_001);
      const expiredRes = await submitScore(
        makeScoreRequest({
          ...expired,
          score: 500,
          maxCombo: 2,
          handle: "SkillNest_05",
        }),
      );
      expect(expiredRes.status).toBe(400);
    });

    it("rejects out-of-range scores, combos, and scores above maxTheoreticalScore(elapsedMs) with 400", async () => {
      const elapsedMs = 5000;
      const run = createRunToken(TEST_SECRET, Date.now() - elapsedMs);
      const ceiling = maxTheoreticalScore(elapsedMs);

      const overCeilingRes = await submitScore(
        makeScoreRequest({
          ...run,
          score: ceiling + 1,
          maxCombo: 4,
          handle: "SkillNest_05",
        }),
      );
      expect(overCeilingRes.status).toBe(400);

      const zeroScoreRes = await submitScore(
        makeScoreRequest({
          ...run,
          score: 0,
          maxCombo: 4,
          handle: "SkillNest_05",
        }),
      );
      expect(zeroScoreRes.status).toBe(400);

      const badComboRes = await submitScore(
        makeScoreRequest({
          ...run,
          score: 1000,
          maxCombo: 51,
          handle: "SkillNest_05",
        }),
      );
      expect(badComboRes.status).toBe(400);
    });

    it("rejects invalid handles with 400 without consuming runId, allowing resubmission, then blocks replay with 409", async () => {
      const run = createRunToken(TEST_SECRET, Date.now() - 10_000);

      // Invalid handle should return 400 and NOT consume runId
      const badHandleRes = await submitScore(
        makeScoreRequest({
          ...run,
          score: 2400,
          maxCombo: 5,
          handle: "<script>",
        }),
      );
      expect(badHandleRes.status).toBe(400);

      // Same run with fixed handle succeeds cleanly
      const validRes = await submitScore(
        makeScoreRequest({
          ...run,
          score: 2400,
          maxCombo: 5,
          handle: "@SkillNest_05",
          stats: {
            commitsCollected: 12,
            jumps: 8,
            durationMs: 10_000,
          },
        }),
      );
      expect(validRes.status).toBe(200);
      const body = (await validRes.json()) as ScoreSubmitResponse;
      expect(body).toMatchObject({
        ok: true,
        simulated: true,
        dispatched: false,
        handle: "SkillNest_05",
        score: 2400,
      });

      // Replaying the same runId returns 409
      const replayRes = await submitScore(
        makeScoreRequest({
          ...run,
          score: 2400,
          maxCombo: 5,
          handle: "@SkillNest_05",
        }),
      );
      expect(replayRes.status).toBe(409);
    });

    it("simulates cleanly when GITHUB_DISPATCH_TOKEN is unset without calling fetch", async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);

      const run = createRunToken(TEST_SECRET, Date.now() - 8000);
      const response = await submitScore(
        makeScoreRequest({
          ...run,
          score: 1850,
          maxCombo: 4,
          handle: "@Dev_Aria",
        }),
      );

      expect(response.status).toBe(200);
      const data = (await response.json()) as ScoreSubmitResponse;
      expect(data.ok).toBe(true);
      expect(data.simulated).toBe(true);
      expect(data.dispatched).toBe(false);
      expect(data.handle).toBe("Dev_Aria");
      expect(data.score).toBe(1850);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("dispatches repository_dispatch score-submitted event when GITHUB_DISPATCH_TOKEN is set", async () => {
      vi.stubEnv("GITHUB_DISPATCH_TOKEN", "ghp_mock_dispatch_token");
      const fetchMock = vi
        .fn()
        .mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);

      const run = createRunToken(TEST_SECRET, Date.now() - 12_000);
      const response = await submitScore(
        makeScoreRequest({
          ...run,
          score: 3200,
          maxCombo: 7,
          handle: "@SkillNest_05",
        }),
      );

      expect(response.status).toBe(200);
      const data = (await response.json()) as ScoreSubmitResponse;
      expect(data).toMatchObject({
        ok: true,
        simulated: false,
        dispatched: true,
        handle: "SkillNest_05",
        score: 3200,
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(
        "https://api.github.com/repos/skillnest05/skillnest05/dispatches",
      );
      expect(init.method).toBe("POST");
      const headers = init.headers as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer ghp_mock_dispatch_token");
      const payload = JSON.parse(String(init.body)) as {
        event_type: string;
        client_payload: {
          handle: string;
          score: number;
          maxCombo: number;
          submittedAt: string;
        };
      };
      expect(payload.event_type).toBe("score-submitted");
      expect(payload.client_payload).toEqual({
        handle: "SkillNest_05",
        score: 3200,
        maxCombo: 7,
        submittedAt: "2026-12-03T12:00:00.000Z",
      });
    });

    it("returns 502 when GitHub repository_dispatch fails and releases runId for retry until 200", async () => {
      vi.stubEnv("GITHUB_DISPATCH_TOKEN", "ghp_mock_dispatch_token");
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(new Response("Bad Gateway", { status: 502 }))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", fetchMock);

      const run = createRunToken(TEST_SECRET, Date.now() - 12_000);
      const payload = {
        ...run,
        score: 3200,
        maxCombo: 7,
        handle: "SkillNest_05",
      };

      const failedRes = await submitScore(makeScoreRequest(payload));
      expect(failedRes.status).toBe(502);
      const failedData = (await failedRes.json()) as ScoreSubmitResponse;
      expect(failedData.ok).toBe(false);
      expect(failedData.dispatched).toBe(false);

      // Retrying with the same runId succeeds once upstream recovers
      const retryRes = await submitScore(makeScoreRequest(payload));
      expect(retryRes.status).toBe(200);
      const retryData = (await retryRes.json()) as ScoreSubmitResponse;
      expect(retryData.ok).toBe(true);
      expect(retryData.dispatched).toBe(true);

      // Replay after a 200 dispatch is still blocked with 409
      const replayRes = await submitScore(makeScoreRequest(payload));
      expect(replayRes.status).toBe(409);
    });
    it("rejects cross-origin POST, unsupported media type, oversized payloads, invalid stats, and bursts", async () => {
      const crossOriginRes = await submitScore(
        new Request("http://localhost:3000/api/score", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            host: "localhost:3000",
            origin: "https://attacker.example",
          },
          body: JSON.stringify({}),
        }),
      );
      expect(crossOriginRes.status).toBe(403);

      const wrongTypeRes = await submitScore(
        new Request("http://localhost:3000/api/score", {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: "{}",
        }),
      );
      expect(wrongTypeRes.status).toBe(415);

      const oversizedRes = await submitScore(
        new Request("http://localhost:3000/api/score", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pad: "x".repeat(20_000) }),
        }),
      );
      expect(oversizedRes.status).toBe(413);

      const run = createRunToken(TEST_SECRET, Date.now() - 8000);
      const badStatsRes = await submitScore(
        makeScoreRequest({
          ...run,
          score: 1200,
          maxCombo: 3,
          handle: "@SkillNest_05",
          stats: { commitsCollected: 1, jumps: 2, durationMs: 99_999 },
        }),
      );
      expect(badStatsRes.status).toBe(400);

      for (let i = 0; i < 12; i += 1) {
        await submitScore(makeScoreRequest({}));
      }
      const rateLimitedRes = await submitScore(makeScoreRequest({}));
      expect(rateLimitedRes.status).toBe(429);
      expect(rateLimitedRes.headers.get("Retry-After")).toBeTruthy();
    });
  });

  describe("GET /api/leaderboard", () => {
    it("fetches raw leaderboard.json with revalidate 15 and tags source as github", async () => {
      const upstream = {
        updatedAt: "2026-12-03T11:55:00Z",
        entries: [
          {
            handle: "dev_aria",
            score: 4200,
            maxCombo: 9,
            achievedAt: "2026-12-03T11:55:00Z",
          },
          {
            handle: "skillnest05",
            score: 1500,
            maxCombo: 3,
            achievedAt: "2026-12-03T00:00:00Z",
            isCreatorBenchmark: true,
          },
        ],
      };

      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify(upstream), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      vi.stubGlobal("fetch", fetchMock);

      const response = await getLeaderboard();
      expect(response.status).toBe(200);
      const data = (await response.json()) as LeaderboardResponse;
      expect(data).toEqual({
        updatedAt: "2026-12-03T11:55:00Z",
        entries: upstream.entries,
        source: "github",
      });

      expect(fetchMock).toHaveBeenCalledWith(
        "https://raw.githubusercontent.com/skillnest05/skillnest05/main/data/leaderboard.json",
        expect.objectContaining({
          next: { revalidate: 15 },
          signal: expect.any(AbortSignal),
        }),
      );
    });

    it("falls back gracefully to the @skillnest05 benchmark on upstream 500 HTTP response", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(new Response("Upstream error", { status: 500 })),
      );

      const response = await getLeaderboard();
      expect(response.status).toBe(200);
      const data = (await response.json()) as LeaderboardResponse;
      expect(data.source).toBe("fallback");
      expect(data.entries[0]?.handle).toBe("skillnest05");
      expect(data.entries[0]?.score).toBe(1500);
    });

    it("falls back gracefully to the @skillnest05 benchmark on HTTP or network errors", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockRejectedValue(new Error("Network offline")),
      );

      const response = await getLeaderboard();
      expect(response.status).toBe(200);
      const data = (await response.json()) as LeaderboardResponse;
      expect(data).toEqual({
        updatedAt: "2026-12-03T00:00:00Z",
        entries: [
          {
            handle: "skillnest05",
            score: 1500,
            maxCombo: 3,
            achievedAt: "2026-12-03T00:00:00Z",
            isCreatorBenchmark: true,
          },
        ],
        source: "fallback",
      });
    });

    it("falls back gracefully on invalid JSON payload", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(new Response("{broken-json", { status: 200 })),
      );

      const response = await getLeaderboard();
      expect(response.status).toBe(200);
      const data = (await response.json()) as LeaderboardResponse;
      expect(data.source).toBe("fallback");
      expect(data.entries[0]?.handle).toBe("skillnest05");
      expect(data.entries[0]?.score).toBe(1500);
    });
  });
});
