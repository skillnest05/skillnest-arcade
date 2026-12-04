"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CommitRunnerCanvas,
  type GameOverSummary,
  type HudSnapshot,
} from "@/components/CommitRunnerCanvas";
import { LeaderboardPanel } from "@/components/LeaderboardPanel";
import { isSoundMuted, toggleSoundMuted, unlockAudio } from "@/lib/sound";
import type {
  LeaderboardEntry,
  LeaderboardResponse,
  RunStartResponse,
  ScoreSubmitRequest,
  ScoreSubmitResponse,
} from "@/lib/types";

const HANDLE_STORAGE_KEY = "skillnest_arcade_handle";
const HANDLE_CLIENT_REGEX = /^[a-zA-Z0-9_-]{2,20}$/;

function parseClientHandle(raw: string): string | null {
  const stripped = raw.trim().replace(/^@/, "");
  if (!HANDLE_CLIENT_REGEX.test(stripped)) {
    return null;
  }
  return stripped;
}

const INITIAL_HUD: HudSnapshot = {
  score: 0,
  combo: 1,
  maxCombo: 1,
  multiplierActive: false,
  multiplierTimerSec: 0,
  shieldActive: false,
  turboTimerSec: 0,
  magnetTimerSec: 0,
  elapsedSec: 0,
  commitsCollected: 0,
};

const MODULES = [
  {
    name: "EssayAI",
    effect: "2× Score Multiplier",
    duration: "8.0s",
    color: "bg-[var(--accent-ice)]",
  },
  {
    name: "NexusDesk",
    effect: "Single-Hit Shield",
    duration: "1 charge",
    color: "bg-[var(--accent-amber)]",
  },
  {
    name: "APIx",
    effect: "Turbo Smash + Speed",
    duration: "5.0s",
    color: "bg-[var(--accent-commit-bright)]",
  },
  {
    name: "MahaSetu",
    effect: "Commit Magnet Aura",
    duration: "7.0s",
    color: "bg-[var(--accent-signal)]",
  },
] as const;

export default function ArcadePage() {
  const [cabinetStatus, setCabinetStatus] = useState<
    "ready" | "playing" | "gameover"
  >("ready");
  const [runSeed, setRunSeed] = useState<number>(20261203);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [summary, setSummary] = useState<GameOverSummary | null>(null);
  const [muted, setMuted] = useState<boolean>(false);
  const [focusMode, setFocusMode] = useState<boolean>(false);

  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [leaderboardSource, setLeaderboardSource] = useState<
    "github" | "fallback"
  >("fallback");
  const [leaderboardUpdatedAt, setLeaderboardUpdatedAt] = useState<string>("");
  const [leaderboardLoading, setLeaderboardLoading] = useState<boolean>(true);

  const [handleInput, setHandleInput] = useState<string>("");
  const [submitStatus, setSubmitStatus] = useState<
    "idle" | "submitting" | "success" | "error"
  >("idle");
  const [submitResult, setSubmitResult] = useState<ScoreSubmitResponse | null>(
    null,
  );
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [highlightedHandle, setHighlightedHandle] = useState<string | null>(
    null,
  );

  const runTokenRef = useRef<RunStartResponse | null>(null);
  const runTokenPromiseRef = useRef<Promise<RunStartResponse | null> | null>(
    null,
  );

  const fetchLeaderboard = useCallback(async () => {
    setLeaderboardLoading(true);
    try {
      const response = await fetch("/api/leaderboard", { cache: "no-store" });
      if (!response.ok) {
        return;
      }
      const data = (await response.json()) as LeaderboardResponse;
      if (Array.isArray(data.entries)) {
        setEntries(data.entries);
        setLeaderboardSource(data.source);
        setLeaderboardUpdatedAt(data.updatedAt);
      }
    } catch {
      // Keep current entries on transient fetch errors.
    } finally {
      setLeaderboardLoading(false);
    }
  }, []);

  useEffect(() => {
    setMuted(isSoundMuted());
    try {
      const savedHandle = window.localStorage.getItem(HANDLE_STORAGE_KEY);
      if (savedHandle && parseClientHandle(savedHandle)) {
        setHandleInput(savedHandle.trim());
      }
    } catch {
      // Ignore storage access errors.
    }
    void fetchLeaderboard();
  }, [fetchLeaderboard]);

  // Lock background page scroll while Focus Mode is active
  useEffect(() => {
    if (!focusMode) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [focusMode]);

  const requestRunToken = useCallback((): Promise<RunStartResponse | null> => {
    const promise = fetch("/api/run/start", { method: "POST" })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as RunStartResponse;
      })
      .catch(() => null);

    runTokenPromiseRef.current = promise;
    void promise.then((tok) => {
      if (runTokenPromiseRef.current === promise) {
        runTokenRef.current = tok;
      }
    });
    return promise;
  }, []);

  const handleStartRun = useCallback(() => {
    unlockAudio();
    runTokenRef.current = null;
    setSummary(null);
    setSubmitStatus("idle");
    setSubmitResult(null);
    setSubmitError(null);
    setHud(INITIAL_HUD);
    setRunSeed((prev) => ((prev * 1664525 + 1013904223) >>> 0) || 1);
    setCabinetStatus("playing");
    void requestRunToken();
  }, [requestRunToken]);

  const handleGameOver = useCallback((gameSummary: GameOverSummary) => {
    setSummary(gameSummary);
    setCabinetStatus("gameover");
  }, []);

  const handleToggleMute = () => {
    const nextMuted = toggleSoundMuted();
    setMuted(nextMuted);
  };

  // Global keyboard shortcuts: F toggles focus mode, Esc exits focus mode, Space/R retries on gameover
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const inInput =
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (inInput) {
        return;
      }

      if (e.key === "Escape" && focusMode) {
        e.preventDefault();
        setFocusMode(false);
        return;
      }

      if (!e.repeat && (e.key === "f" || e.key === "F")) {
        e.preventDefault();
        setFocusMode((prev) => !prev);
        return;
      }

      if (cabinetStatus === "gameover" && !e.repeat) {
        if (
          e.code === "Space" &&
          target &&
          (target.tagName === "BUTTON" || target.tagName === "A")
        ) {
          return;
        }
        if (e.key === "r" || e.key === "R" || e.code === "Space") {
          e.preventDefault();
          handleStartRun();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [cabinetStatus, focusMode, handleStartRun]);

  const normalizedHandle = useMemo(
    () => parseClientHandle(handleInput),
    [handleInput],
  );

  const durationTooShort = summary !== null && summary.durationMs < 2000;
  const scoreTooLow = summary !== null && summary.score < 1;
  const hasHandleText = handleInput.trim().length > 0;
  const handleInvalid = hasHandleText && normalizedHandle === null;

  const canSubmitScore =
    summary !== null &&
    !durationTooShort &&
    !scoreTooLow &&
    normalizedHandle !== null &&
    submitStatus !== "submitting" &&
    submitStatus !== "success";

  const handleSyncScore = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!summary || !canSubmitScore || !normalizedHandle) {
      return;
    }

    setSubmitStatus("submitting");
    setSubmitError(null);
    setSubmitResult(null);

    try {
      window.localStorage.setItem(HANDLE_STORAGE_KEY, handleInput.trim());
    } catch {
      // Ignore storage access errors.
    }

    let tokenData = runTokenRef.current;
    if (!tokenData && runTokenPromiseRef.current) {
      tokenData = await runTokenPromiseRef.current;
    }

    if (!tokenData) {
      setSubmitStatus("error");
      setSubmitError(
        "Run verification token could not be issued. Start a new run and try again.",
      );
      return;
    }

    const payload: ScoreSubmitRequest = {
      runId: tokenData.runId,
      startedAt: tokenData.startedAt,
      token: tokenData.token,
      score: Math.floor(summary.score),
      maxCombo: Math.max(1, Math.trunc(summary.maxCombo)),
      handle: handleInput.trim(),
      stats: {
        commitsCollected: summary.commitsCollected,
        jumps: summary.jumps,
        durationMs: summary.durationMs,
      },
    };

    try {
      const response = await fetch("/api/score", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = (await response.json()) as ScoreSubmitResponse;

      if (!response.ok || !result.ok) {
        setSubmitStatus("error");
        setSubmitError(
          result.error ??
            `Score submission rejected (HTTP ${response.status}).`,
        );
        return;
      }

      setSubmitStatus("success");
      setSubmitResult(result);
      setHighlightedHandle(result.handle ?? normalizedHandle);
      void fetchLeaderboard();
    } catch {
      setSubmitStatus("error");
      setSubmitError("Network error while contacting /api/score.");
    }
  };

  const topTarget = entries[0];

  const gameOverPanel =
    cabinetStatus === "gameover" && summary ? (
      <div
        className={
          focusMode
            ? "absolute inset-0 z-20 flex items-start justify-center overflow-y-auto overscroll-contain bg-[#07080a]/92 p-4 backdrop-blur-xs sm:items-center"
            : "border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 md:absolute md:inset-0 md:z-20 md:flex md:items-center md:justify-center md:overflow-y-auto md:border-t-0 md:bg-[#07080a]/88 md:p-5 md:backdrop-blur-xs"
        }
      >
        <div className="w-full max-w-lg rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 shadow-2xl sm:p-5">
          <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
            <div>
              <div className="font-mono text-[10px] font-semibold tracking-widest text-[var(--accent-danger)] uppercase">
                Collision · Run Complete
              </div>
              <h2 className="mt-0.5 font-[family-name:var(--font-display)] text-lg font-bold tracking-tight text-[var(--ink-primary)]">
                Sync Run Telemetry
              </h2>
            </div>

            <button
              type="button"
              onClick={handleStartRun}
              className="min-h-[40px] cursor-pointer rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 font-mono text-xs font-semibold tracking-wider text-[var(--ink-primary)] transition hover:border-[var(--ink-secondary)] active:translate-y-[1px]"
            >
              Play Again [R]
            </button>
          </div>

          <div className="mt-3 grid grid-cols-2 divide-x divide-y divide-[var(--border-subtle)] overflow-hidden rounded border border-[var(--border-subtle)] bg-[var(--bg-well)] sm:grid-cols-4 sm:divide-y-0">
            <div className="px-3 py-2.5">
              <div className="font-mono text-[10px] tracking-wider text-[var(--ink-muted)] uppercase">
                Score
              </div>
              <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[var(--accent-signal)]">
                {summary.score.toLocaleString()}
              </div>
            </div>
            <div className="px-3 py-2.5">
              <div className="font-mono text-[10px] tracking-wider text-[var(--ink-muted)] uppercase">
                Duration
              </div>
              <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[var(--ink-primary)]">
                {(summary.durationMs / 1000).toFixed(2)}s
              </div>
            </div>
            <div className="px-3 py-2.5">
              <div className="font-mono text-[10px] tracking-wider text-[var(--ink-muted)] uppercase">
                Max Combo
              </div>
              <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[var(--ink-primary)]">
                ×{summary.maxCombo}
              </div>
            </div>
            <div className="px-3 py-2.5">
              <div className="font-mono text-[10px] tracking-wider text-[var(--ink-muted)] uppercase">
                Commits
              </div>
              <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[var(--accent-commit-bright)]">
                {summary.commitsCollected}
              </div>
            </div>
          </div>

          <form onSubmit={handleSyncScore} className="mt-3.5 space-y-2.5">
            <div className="flex flex-col gap-2 sm:flex-row">
              <label className="sr-only" htmlFor="player-handle-input">
                GitHub handle or tag
              </label>
              <input
                id="player-handle-input"
                type="text"
                value={handleInput}
                onChange={(e) => setHandleInput(e.target.value)}
                placeholder="@github-handle"
                maxLength={21}
                disabled={submitStatus === "success"}
                className="min-h-[44px] min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[var(--bg-well)] px-3.5 py-2 font-mono text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--accent-signal)] focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={!canSubmitScore}
                className="min-h-[44px] cursor-pointer rounded bg-[var(--accent-signal)] px-4 py-2 font-mono text-xs font-bold tracking-wider text-black uppercase transition hover:brightness-110 active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-40 sm:whitespace-nowrap"
              >
                {submitStatus === "submitting"
                  ? "Publishing..."
                  : submitStatus === "success"
                    ? "Published"
                    : "Publish to GitHub"}
              </button>
            </div>

            {durationTooShort && (
              <p className="rounded border border-[var(--accent-amber)]/40 bg-[var(--bg-well)] px-3 py-2 font-mono text-[11px] text-[var(--accent-amber)]">
                Run lasted {(summary.durationMs / 1000).toFixed(2)}s — survive
                at least 2.00s to qualify for leaderboard sync.
              </p>
            )}

            {!durationTooShort && scoreTooLow && (
              <p className="rounded border border-[var(--accent-amber)]/40 bg-[var(--bg-well)] px-3 py-2 font-mono text-[11px] text-[var(--accent-amber)]">
                Score must be at least 1 point before publishing.
              </p>
            )}

            {!durationTooShort && !scoreTooLow && handleInvalid && (
              <p className="rounded border border-[var(--accent-danger)]/50 bg-[var(--bg-well)] px-3 py-2 font-mono text-[11px] text-[#ff7b72]">
                Handle must be 2–20 chars using letters, numbers, &quot;_&quot;
                or &quot;-&quot;.
              </p>
            )}

            {!durationTooShort &&
              !scoreTooLow &&
              !hasHandleText &&
              submitStatus === "idle" && (
                <p className="font-mono text-[11px] text-[var(--ink-secondary)]">
                  Enter your 2–20 char GitHub handle to publish your personal
                  best.
                </p>
              )}

            {submitError && (
              <p
                role="alert"
                className="rounded border border-[var(--accent-danger)]/60 bg-[var(--bg-well)] px-3 py-2 font-mono text-xs text-[#ff7b72]"
              >
                {submitError}
              </p>
            )}

            {submitResult?.ok && (
              <div
                role="status"
                className={`rounded border px-3 py-2 font-mono text-xs ${
                  submitResult.simulated
                    ? "border-[var(--accent-amber)]/50 bg-[var(--bg-well)] text-[var(--accent-amber)]"
                    : "border-[var(--accent-commit)]/60 bg-[var(--bg-well)] text-[var(--accent-commit-bright)]"
                }`}
              >
                {submitResult.simulated ? (
                  <span>
                    <strong>Preview:</strong> Verified{" "}
                    {submitResult.score?.toLocaleString()} pts for @
                    {submitResult.handle} (
                    {submitResult.message ?? "GitHub sync disabled in local preview"}).
                  </span>
                ) : (
                  <span>
                    <strong>Dispatched:</strong>{" "}
                    {submitResult.score?.toLocaleString()} pts for @
                    {submitResult.handle} queued for README sync.
                  </span>
                )}
              </div>
            )}
          </form>
        </div>
      </div>
    ) : null;

  return (
    <div className="relative min-h-dvh bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      {/* Subtle architectural dot-grid field at top of canvas */}
      <div
        aria-hidden="true"
        className="bg-telemetry-grid pointer-events-none fixed inset-x-0 top-0 h-[420px] [mask-image:linear-gradient(to_bottom,black,transparent)]"
      />

      {/* Top Instrument Bar */}
      <header className="relative mx-auto flex max-w-6xl items-center justify-between gap-3 px-3 py-3 sm:px-6 sm:py-4">
        <div className="flex min-w-0 items-center gap-2.5">
          {/* Minimal 2x2 Commit Matrix Emblem */}
          <span
            aria-hidden="true"
            className="grid shrink-0 grid-cols-2 gap-[2px] rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5"
          >
            <span className="h-2 w-2 rounded-[1px] bg-[var(--accent-commit)]" />
            <span className="h-2 w-2 rounded-[1px] bg-[var(--accent-commit-bright)]" />
            <span className="h-2 w-2 rounded-[1px] bg-[var(--border-strong)]" />
            <span className="h-2 w-2 rounded-[1px] bg-[var(--accent-signal)]" />
          </span>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate font-[family-name:var(--font-display)] text-base font-extrabold tracking-tight text-[var(--ink-primary)] sm:text-xl">
                Commit Runner
              </h1>
              <a
                href="https://github.com/skillnest05"
                target="_blank"
                rel="noopener noreferrer"
                className="hidden rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10px] text-[var(--ink-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)] sm:inline-block"
              >
                @skillnest05
              </a>
            </div>
            <p className="hidden font-mono text-[11px] text-[var(--ink-secondary)] sm:block">
              60fps repository benchmark · live README leaderboard
            </p>
          </div>
        </div>

        {/* Hairline-Segmented Telemetry Readout */}
        <div className="flex shrink-0 items-stretch divide-x divide-[var(--border-subtle)] overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <div className="px-2.5 py-1.5 sm:px-3.5">
            <div className="font-mono text-[9px] tracking-wider text-[var(--ink-muted)] uppercase">
              Score
            </div>
            <div className="font-mono text-sm font-bold tabular-nums text-[var(--ink-primary)] sm:text-base">
              {hud.score.toLocaleString()}
            </div>
          </div>

          <div className="px-2.5 py-1.5 sm:px-3">
            <div className="font-mono text-[9px] tracking-wider text-[var(--ink-muted)] uppercase">
              Combo
            </div>
            <div className="flex items-center gap-1 font-mono text-sm font-bold tabular-nums text-[var(--ink-primary)] sm:text-base">
              <span>×{hud.combo}</span>
              {hud.multiplierActive && (
                <span className="rounded bg-[var(--accent-ice)]/20 px-1 py-0.5 text-[9px] font-bold text-[var(--accent-ice)]">
                  2×
                </span>
              )}
            </div>
          </div>

          <div className="hidden px-3.5 py-1.5 md:block">
            <div className="font-mono text-[9px] tracking-wider text-[var(--ink-muted)] uppercase">
              #1 Target
            </div>
            <div className="max-w-[240px] truncate font-mono text-xs font-semibold tabular-nums text-[var(--ink-primary)]">
              {topTarget
                ? `@${topTarget.handle} · ${topTarget.score.toLocaleString()}`
                : "No runs yet"}
            </div>
          </div>

          <button
            type="button"
            onClick={handleToggleMute}
            aria-pressed={muted}
            aria-label={muted ? "Unmute sound" : "Mute sound"}
            className="flex min-w-[44px] cursor-pointer items-center justify-center px-2.5 font-mono text-[11px] font-medium text-[var(--ink-secondary)] transition hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)] sm:px-3"
          >
            {muted ? (
              <span className="text-[var(--ink-muted)]">MUTE</span>
            ) : (
              <span className="text-[var(--accent-commit-bright)]">SFX</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setFocusMode(true)}
            aria-label="Expand fullscreen play mode"
            className="flex min-w-[44px] cursor-pointer items-center justify-center gap-1.5 px-2.5 font-mono text-[11px] font-semibold text-[var(--accent-signal)] transition hover:bg-[var(--accent-signal)]/10 sm:px-3"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              className="h-3.5 w-3.5"
            >
              <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" />
            </svg>
            <span className="hidden sm:inline">EXPAND</span>
          </button>
        </div>
      </header>

      {/* Main Play Stage (Full-bleed on mobile; cleanly framed on desktop; promotes to fixed Focus Mode) */}
      <main className="relative mx-auto flex max-w-6xl flex-col gap-6 pb-10 sm:px-6">
        <section
          aria-label="Commit Runner Playfield"
          className={
            focusMode
              ? "fixed inset-0 z-50 flex h-dvh w-screen flex-col justify-between bg-[var(--bg-canvas)]"
              : "overflow-hidden border-y border-[var(--border-subtle)] bg-[var(--bg-surface)] sm:rounded-lg sm:border"
          }
        >
          {/* Focus Mode Slim Top Bar */}
          {focusMode && (
            <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-5">
              <div className="flex items-center gap-4 font-mono">
                <div>
                  <span className="text-[10px] text-[var(--ink-muted)] uppercase">
                    Score{" "}
                  </span>
                  <span className="text-sm font-bold tabular-nums text-[var(--ink-primary)]">
                    {hud.score.toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-[var(--ink-muted)] uppercase">
                    Combo{" "}
                  </span>
                  <span className="text-sm font-bold tabular-nums text-[var(--accent-signal)]">
                    ×{hud.combo}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleToggleMute}
                  className="min-h-[34px] cursor-pointer rounded border border-[var(--border-subtle)] bg-[var(--bg-well)] px-2.5 font-mono text-[11px] font-medium text-[var(--ink-secondary)]"
                >
                  {muted ? "MUTE" : "SFX"}
                </button>
                <button
                  type="button"
                  onClick={() => setFocusMode(false)}
                  className="min-h-[34px] cursor-pointer rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 font-mono text-[11px] font-semibold text-[var(--ink-primary)]"
                >
                  EXIT ✕
                </button>
              </div>
            </div>
          )}

          {/* Relative Canvas Stage + Launch / Gameover Overlays */}
          <div
            className={`relative ${
              focusMode
                ? "flex min-h-0 flex-1 flex-col justify-center bg-[var(--bg-well)]"
                : ""
            }`}
          >
            <CommitRunnerCanvas
              cabinetStatus={cabinetStatus}
              runSeed={runSeed}
              focusMode={focusMode}
              onStartRun={handleStartRun}
              onHudUpdate={setHud}
              onGameOver={handleGameOver}
            />

            {/* Minimal Ready Launch Overlay (keeps runner track visible beneath) */}
            {cabinetStatus === "ready" && (
              <div
                className={`pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-center p-3 pb-10 sm:p-4 md:pb-4 ${
                  focusMode
                    ? "bottom-[112px] sm:bottom-[96px] [@media(max-height:500px)]:bottom-[64px] lg:bottom-0"
                    : "h-[min(45dvh,320px)] min-h-[260px] md:inset-0 md:h-auto"
                }`}
              >
                <div className="pointer-events-auto flex max-w-md flex-col items-center rounded-lg border border-[var(--border-strong)] bg-[#0b0d11]/90 px-4 py-3.5 text-center backdrop-blur-xs sm:px-7 sm:py-6">
                  <span className="font-mono text-[10px] font-semibold tracking-widest text-[var(--accent-commit-bright)] uppercase">
                    Ready · Instant Run
                  </span>
                  <h2 className="mt-1.5 font-[family-name:var(--font-display)] text-xl font-extrabold tracking-tight text-[var(--ink-primary)] sm:text-3xl">
                    Ship commits. Dodge conflicts.
                  </h2>
                  <p className="mt-1.5 text-xs text-[var(--ink-secondary)] sm:text-sm">
                    <span className="hidden md:inline">
                      Press{" "}
                      <kbd className="rounded border border-[var(--border-strong)] bg-[var(--bg-well)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ink-primary)]">
                        Space
                      </kbd>{" "}
                      to jump (2×) ·{" "}
                      <kbd className="rounded border border-[var(--border-strong)] bg-[var(--bg-well)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ink-primary)]">
                        ↓
                      </kbd>{" "}
                      to slide under firewalls.
                    </span>
                    <span className="md:hidden">
                      Jump over conflict spikes · Slide under firewalls.
                    </span>
                  </p>

                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={handleStartRun}
                      className="min-h-[44px] cursor-pointer rounded bg-[var(--accent-signal)] px-6 py-2.5 font-mono text-xs font-bold tracking-wider text-black uppercase transition hover:brightness-110 active:translate-y-[1px]"
                    >
                      Start Run
                    </button>
                    {!focusMode && (
                      <button
                        type="button"
                        onClick={() => {
                          setFocusMode(true);
                          handleStartRun();
                        }}
                        className="min-h-[44px] cursor-pointer rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2.5 font-mono text-xs font-semibold tracking-wider text-[var(--ink-primary)] transition hover:bg-[var(--bg-elevated)] md:hidden"
                      >
                        Full Screen
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {gameOverPanel}
          </div>

          {/* Desktop Control Strip */}
          {!focusMode && (
            <div className="hidden items-center justify-between gap-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 font-mono text-[11px] text-[var(--ink-secondary)] md:flex">
              <div className="flex items-center gap-4">
                <span>
                  <kbd className="rounded border border-[var(--border-strong)] bg-[var(--bg-well)] px-1.5 py-0.5 text-[10px] text-[var(--ink-primary)]">
                    SPACE
                  </kbd>{" "}
                  /{" "}
                  <kbd className="rounded border border-[var(--border-strong)] bg-[var(--bg-well)] px-1.5 py-0.5 text-[10px] text-[var(--ink-primary)]">
                    ↑
                  </kbd>{" "}
                  Jump (2×)
                </span>
                <span>
                  <kbd className="rounded border border-[var(--border-strong)] bg-[var(--bg-well)] px-1.5 py-0.5 text-[10px] text-[var(--ink-primary)]">
                    ↓
                  </kbd>{" "}
                  /{" "}
                  <kbd className="rounded border border-[var(--border-strong)] bg-[var(--bg-well)] px-1.5 py-0.5 text-[10px] text-[var(--ink-primary)]">
                    S
                  </kbd>{" "}
                  Slide / Fast-Fall
                </span>
                <span>
                  <kbd className="rounded border border-[var(--border-strong)] bg-[var(--bg-well)] px-1.5 py-0.5 text-[10px] text-[var(--ink-primary)]">
                    F
                  </kbd>{" "}
                  Focus Mode
                </span>
              </div>
              <span className="text-[var(--ink-muted)]">
                COLLECT GREEN NODES · BUILD COMBO TO ×15
              </span>
            </div>
          )}
        </section>

        {/* Below-the-fold Asymmetric Reference + Leaderboard Grid */}
        <div className="grid grid-cols-1 items-start gap-6 px-3 sm:px-0 lg:grid-cols-12">
          {/* Field Manual & Skillnest Modules (5 cols) */}
          <aside className="space-y-4 lg:col-span-5">
            <section className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
              <div className="border-b border-[var(--border-subtle)] px-4 py-3">
                <h2 className="font-mono text-xs font-semibold tracking-widest text-[var(--ink-primary)] uppercase">
                  Track Spec &amp; Hazards
                </h2>
              </div>
              <div className="divide-y divide-[var(--border-subtle)] text-xs">
                <div className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <span className="h-2.5 w-2.5 rotate-45 bg-[var(--accent-commit-bright)]" />
                    <span className="font-mono font-semibold text-[var(--ink-primary)]">
                      Commit Node
                    </span>
                  </div>
                  <span className="font-mono text-[var(--accent-commit-bright)]">
                    +50 × Combo
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <span className="h-2.5 w-2.5 bg-[var(--accent-danger)]" />
                    <span className="font-mono font-semibold text-[var(--ink-primary)]">
                      Merge Conflict
                    </span>
                  </div>
                  <span className="font-mono text-[var(--ink-secondary)]">
                    Jump Over
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <span className="h-2.5 w-2.5 bg-[var(--accent-amber)]" />
                    <span className="font-mono font-semibold text-[var(--ink-primary)]">
                      Firewall Gate
                    </span>
                  </div>
                  <span className="font-mono text-[var(--accent-ice)]">
                    Slide Under
                  </span>
                </div>
              </div>
            </section>

            <section className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
              <div className="border-b border-[var(--border-subtle)] px-4 py-3">
                <h2 className="font-mono text-xs font-semibold tracking-widest text-[var(--ink-primary)] uppercase">
                  Power Loadout
                </h2>
              </div>
              <ul className="divide-y divide-[var(--border-subtle)] text-xs">
                {MODULES.map((mod) => (
                  <li
                    key={mod.name}
                    className="flex items-center justify-between gap-3 px-4 py-2.5"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className={`h-2 w-2 rounded-full ${mod.color}`} />
                      <span className="font-mono font-semibold text-[var(--ink-primary)]">
                        {mod.name}
                      </span>
                    </div>
                    <span className="font-mono text-[var(--ink-secondary)]">
                      {mod.effect} ·{" "}
                      <span className="text-[var(--ink-muted)]">
                        {mod.duration}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </aside>

          {/* Verified Leaderboard (7 cols) */}
          <div className="lg:col-span-7">
            <LeaderboardPanel
              entries={entries}
              source={leaderboardSource}
              updatedAt={leaderboardUpdatedAt}
              loading={leaderboardLoading}
              highlightHandle={highlightedHandle}
              onRefresh={() => void fetchLeaderboard()}
            />
          </div>
        </div>

        {/* Restrained Footer */}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] px-3 pt-5 font-mono text-[11px] text-[var(--ink-muted)] sm:px-0">
          <span>SKILLNEST05 · DHEERAJ TOLANI</span>
          <nav aria-label="Skillnest Links" className="flex flex-wrap gap-4">
            <a
              href="https://github.com/skillnest05"
              target="_blank"
              rel="noreferrer"
              className="transition hover:text-[var(--ink-primary)]"
            >
              github.com/skillnest05 ↗
            </a>
            <a
              href="https://skillnest-beige.vercel.app"
              target="_blank"
              rel="noopener noreferrer"
              className="transition hover:text-[var(--ink-primary)]"
            >
              Portfolio ↗
            </a>
            <a
              href="mailto:skillnest05@gmail.com"
              className="transition hover:text-[var(--ink-primary)]"
            >
              skillnest05@gmail.com
            </a>
          </nav>
        </footer>
      </main>
    </div>
  );
}
