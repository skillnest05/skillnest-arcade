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

const GITHUB_SEGMENT_REGEX = /^[a-zA-Z0-9._-]{1,100}$/;

function parseSafeGitHubSegment(
  value: string | undefined,
  fallback: string,
): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    return fallback;
  }
  if (!GITHUB_SEGMENT_REGEX.test(trimmed)) {
    throw new Error("Invalid GitHub repository configuration.");
  }
  return trimmed;
}

/**
 * Resolve and validate the target GitHub owner/repository from environment variables.
 */
export function getGitHubRepoTarget(): { owner: string; repo: string } {
  return {
    owner: parseSafeGitHubSegment(process.env.GITHUB_REPO_OWNER, "skillnest05"),
    repo: parseSafeGitHubSegment(process.env.GITHUB_REPO_NAME, "skillnest05"),
  };
}

/**
 * Dispatch a verified score submission to GitHub Actions via repository_dispatch,
 * or return a preview-mode result when dispatch credentials are unset.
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
      message: "Score verified in local preview mode (GitHub sync disabled).",
    };
  }

  let owner: string;
  let repo: string;
  try {
    ({ owner, repo } = getGitHubRepoTarget());
  } catch {
    return {
      ok: false,
      simulated: false,
      dispatched: false,
      error: "Repository sync configuration is invalid.",
    };
  }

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
        error: "Unable to sync score to GitHub right now.",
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
      error: "Unable to reach GitHub leaderboard sync service.",
    };
  }
}
