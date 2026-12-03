export interface LeaderboardEntry {
  handle: string;
  score: number;
  maxCombo: number;
  achievedAt: string;
  isCreatorBenchmark?: boolean;
}

export interface LeaderboardResponse {
  updatedAt: string;
  entries: LeaderboardEntry[];
  source: "github" | "fallback";
}

export interface RunStartResponse {
  runId: string;
  startedAt: number;
  token: string;
}

export interface ScoreSubmitRequest {
  runId: string;
  startedAt: number;
  token: string;
  score: number;
  maxCombo: number;
  handle: string;
  stats: {
    commitsCollected: number;
    jumps: number;
    durationMs: number;
  };
}

export interface ScoreSubmitResponse {
  ok: boolean;
  simulated?: boolean;
  dispatched: boolean;
  handle?: string;
  score?: number;
  message?: string;
  error?: string;
}
