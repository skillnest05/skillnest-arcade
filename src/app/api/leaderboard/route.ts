import { NextResponse } from "next/server";
import { getGitHubRepoTarget } from "@/lib/github-dispatch";
import type { LeaderboardEntry, LeaderboardResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

const FALLBACK_LEADERBOARD: LeaderboardResponse = {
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
};

function createFallbackResponse(): LeaderboardResponse {
  return {
    updatedAt: FALLBACK_LEADERBOARD.updatedAt,
    entries: FALLBACK_LEADERBOARD.entries.map((entry) => ({ ...entry })),
    source: "fallback",
  };
}

function parseLeaderboardEntry(raw: unknown): LeaderboardEntry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.handle !== "string" ||
    typeof candidate.score !== "number" ||
    !Number.isFinite(candidate.score) ||
    typeof candidate.maxCombo !== "number" ||
    !Number.isFinite(candidate.maxCombo) ||
    typeof candidate.achievedAt !== "string"
  ) {
    return null;
  }

  const entry: LeaderboardEntry = {
    handle: candidate.handle,
    score: candidate.score,
    maxCombo: candidate.maxCombo,
    achievedAt: candidate.achievedAt,
  };
  if (typeof candidate.isCreatorBenchmark === "boolean") {
    entry.isCreatorBenchmark = candidate.isCreatorBenchmark;
  }
  return entry;
}

/**
 * Fetch the public leaderboard JSON from GitHub raw content with a 15s revalidate cache,
 * gracefully falling back to the @skillnest05 creator benchmark on any error.
 */
export async function GET() {
  const { owner, repo } = getGitHubRepoTarget();
  const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/main/data/leaderboard.json`;

  try {
    const response = await fetch(rawUrl, {
      next: { revalidate: 15 },
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) {
      return NextResponse.json<LeaderboardResponse>(createFallbackResponse(), {
        status: 200,
      });
    }

    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return NextResponse.json<LeaderboardResponse>(createFallbackResponse(), {
        status: 200,
      });
    }

    const record = payload as Record<string, unknown>;
    if (
      typeof record.updatedAt !== "string" ||
      !Array.isArray(record.entries)
    ) {
      return NextResponse.json<LeaderboardResponse>(createFallbackResponse(), {
        status: 200,
      });
    }

    const parsedEntries = record.entries
      .map(parseLeaderboardEntry)
      .filter((entry): entry is LeaderboardEntry => entry !== null);

    if (record.entries.length > 0 && parsedEntries.length === 0) {
      return NextResponse.json<LeaderboardResponse>(createFallbackResponse(), {
        status: 200,
      });
    }

    return NextResponse.json<LeaderboardResponse>(
      {
        updatedAt: record.updatedAt,
        entries: parsedEntries,
        source: "github",
      },
      { status: 200 },
    );
  } catch {
    return NextResponse.json<LeaderboardResponse>(createFallbackResponse(), {
      status: 200,
    });
  }
}
