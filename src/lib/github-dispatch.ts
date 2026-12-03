export interface DispatchScoreInput {
  handle: string;
  score: number;
  maxCombo: number;
  submittedAt?: string;
}

export interface DispatchScoreResult {
  ok: boolean;
  simulated: boolean;
  dispatched: boolean;
  message?: string;
  error?: string;
}

/**
 * Resolve the target GitHub owner/repository from environment variables.
 */
export function getGitHubRepoTarget(): { owner: string; repo: string } {
  const owner = process.env.GITHUB_REPO_OWNER?.trim() || "skillnest05";
  const repo = process.env.GITHUB_REPO_NAME?.trim() || "skillnest05";
  return { owner, repo };
}

/**
 * Dispatch a verified score submission to GitHub Actions via repository_dispatch,
 * or return a clean simulated success payload when GITHUB_DISPATCH_TOKEN is unset.
 */
export async function dispatchScoreToGitHub(
  input: DispatchScoreInput,
): Promise<DispatchScoreResult> {
  const token = process.env.GITHUB_DISPATCH_TOKEN?.trim();
  if (!token) {
    return {
      ok: true,
      simulated: true,
      dispatched: false,
      message:
        "GITHUB_DISPATCH_TOKEN not configured; score verified locally in simulation mode.",
    };
  }

  const { owner, repo } = getGitHubRepoTarget();
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/dispatches`;
  const submittedAt = input.submittedAt ?? new Date().toISOString();

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "skillnest-arcade",
      },
      body: JSON.stringify({
        event_type: "score-submitted",
        client_payload: {
          handle: input.handle,
          score: input.score,
          maxCombo: input.maxCombo,
          submittedAt,
        },
      }),
      signal: AbortSignal.timeout(8_000),
    });

    if (!response.ok) {
      return {
        ok: false,
        simulated: false,
        dispatched: false,
        error: `GitHub dispatch failed with HTTP ${response.status}.`,
      };
    }

    return {
      ok: true,
      simulated: false,
      dispatched: true,
      message: "Score dispatched to GitHub Actions leaderboard sync.",
    };
  } catch {
    return {
      ok: false,
      simulated: false,
      dispatched: false,
      error: "Failed to reach GitHub repository_dispatch API.",
    };
  }
}
