import { describe, expect, it } from "vitest";
import type {
  LeaderboardEntry,
  LeaderboardResponse,
  RunStartResponse,
  ScoreSubmitRequest,
  ScoreSubmitResponse,
} from "@/lib/types";

describe("shared arcade types", () => {
  it("supports constructing valid leaderboard and run submission payloads", () => {
    const entry: LeaderboardEntry = {
      handle: "skillnest05",
      score: 4200,
      maxCombo: 12,
      achievedAt: "2026-12-03T00:00:00Z",
      isCreatorBenchmark: true,
    };

    const leaderboard: LeaderboardResponse = {
      updatedAt: "2026-12-03T00:00:00Z",
      entries: [entry],
      source: "github",
    };

    const runStart: RunStartResponse = {
      runId: "run_123",
      startedAt: 1764720000000,
      token: "signed-token",
    };

    const submitReq: ScoreSubmitRequest = {
      runId: runStart.runId,
      startedAt: runStart.startedAt,
      token: runStart.token,
      score: 4200,
      maxCombo: 12,
      handle: "octocat",
      stats: {
        commitsCollected: 42,
        jumps: 18,
        durationMs: 32500,
      },
    };

    const submitRes: ScoreSubmitResponse = {
      ok: true,
      simulated: false,
      dispatched: true,
      handle: "octocat",
      score: 4200,
      message: "Score dispatched",
    };

    expect(leaderboard.entries).toHaveLength(1);
    expect(leaderboard.source).toBe("github");
    expect(submitReq.stats.commitsCollected).toBe(42);
    expect(submitRes.ok).toBe(true);
    expect(submitRes.dispatched).toBe(true);
  });
});
