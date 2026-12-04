import { NextResponse } from "next/server";
import { getGitHubRepoTarget } from "@/lib/github-dispatch";
import {
  MAX_COMBO,
  MAX_SCORE,
  MIN_COMBO,
  MIN_SCORE,
  normalizeHandle,
} from "@/lib/security";
import type { LeaderboardEntry, LeaderboardResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

const MAX_UPSTREAM_BYTES = 262_144;
const MAX_LEADERBOARD_ENTRIES = 10;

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
  const safeHandle = normalizeHandle(candidate.handle);
  if (
    !safeHandle ||
    typeof candidate.score !== "number" ||
    !Number.isInteger(candidate.score) ||
    candidate.score < MIN_SCORE ||
    candidate.score > MAX_SCORE ||
    typeof candidate.maxCombo !== "number" ||
    !Number.isInteger(candidate.maxCombo) ||
    candidate.maxCombo < MIN_COMBO ||
    candidate.maxCombo > MAX_COMBO ||
    typeof candidate.achievedAt !== "string" ||
    candidate.achievedAt.length === 0 ||
    candidate.achievedAt.length > 64 ||
    Number.isNaN(Date.parse(candidate.achievedAt))
  ) {
    return null;
  }

  const entry: LeaderboardEntry = {
    handle: safeHandle,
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
 * Fetch and validate the public leaderboard JSON from GitHub raw content,
 * falling back to the @skillnest05 benchmark on upstream or schema errors.
 */
export async function GET() {
  let owner: string;
  let repo: string;
  try {
    ({ owner, repo } = getGitHubRepoTarget());
  } catch {
    return NextResponse.json<LeaderboardResponse>(createFallbackResponse(), {
      status: 200,
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  }

  const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/main/data/leaderboard.json`;

  try {
    const response = await fetch(rawUrl, {
      next: { revalidate: 15 },
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) {
      return NextResponse.json<LeaderboardResponse>(createFallbackResponse(), {
        status: 200,
        headers: { "Cache-Control": "no-store, max-age=0" },
      });
    }

    const declaredSize = Number(response.headers.get("content-length") ?? "0");
    if (Number.isFinite(declaredSize) && declaredSize > MAX_UPSTREAM_BYTES) {
      return NextResponse.json<LeaderboardResponse>(createFallbackResponse(), {
        status: 200,
        headers: { "Cache-Control": "no-store, max-age=0" },
      });
    }

    const rawText = await response.text();
    if (Buffer.byteLength(rawText, "utf8") > MAX_UPSTREAM_BYTES) {
      return NextResponse.json<LeaderboardResponse>(createFallbackResponse(), {
        status: 200,
        headers: { "Cache-Control": "no-store, max-age=0" },
      });
    }

    const payload: unknown = JSON.parse(rawText);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return NextResponse.json<LeaderboardResponse>(createFallbackResponse(), {
        status: 200,
        headers: { "Cache-Control": "no-store, max-age=0" },
      });
    }

    const record = payload as Record<string, unknown>;
    if (
      typeof record.updatedAt !== "string" ||
      record.updatedAt.length > 64 ||
      !Array.isArray(record.entries)
    ) {
      return NextResponse.json<LeaderboardResponse>(createFallbackResponse(), {
        status: 200,
        headers: { "Cache-Control": "no-store, max-age=0" },
      });
    }

    const parsedEntries = record.entries
      .slice(0, MAX_LEADERBOARD_ENTRIES)
      .map(parseLeaderboardEntry)
      .filter((entry): entry is LeaderboardEntry => entry !== null);

    if (record.entries.length > 0 && parsedEntries.length === 0) {
      return NextResponse.json<LeaderboardResponse>(createFallbackResponse(), {
        status: 200,
        headers: { "Cache-Control": "no-store, max-age=0" },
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
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  }
}
