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

export default function ArcadePage() {
  const [cabinetStatus, setCabinetStatus] = useState<
    "ready" | "playing" | "gameover"
  >("ready");
  const [runSeed, setRunSeed] = useState<number>(20261203);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [summary, setSummary] = useState<GameOverSummary | null>(null);
  const [muted, setMuted] = useState<boolean>(false);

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
      if (savedHandle) {
        setHandleInput(savedHandle);
      }
    } catch {
      // Ignore storage access errors.
    }
    void fetchLeaderboard();
  }, [fetchLeaderboard]);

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

  // Keyboard shortcut for Play Again (Space or R) only when NOT typing inside input
  useEffect(() => {
    if (cabinetStatus !== "gameover") {
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          target.isContentEditable
        ) {
          return;
        }
        if (e.code === "Space" && (tag === "BUTTON" || tag === "A")) {
          return;
        }
      }

      if (e.key === "r" || e.key === "R" || e.code === "Space") {
        e.preventDefault();
        handleStartRun();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [cabinetStatus, handleStartRun]);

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
          result.error ?? `Score submission rejected (HTTP ${response.status}).`,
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

  return (
    <div className="min-h-screen bg-[#090414] text-slate-100">
      {/* Ambient Cyber-Arcade Backdrop Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div className="absolute -top-40 left-1/2 h-96 w-[760px] -translate-x-1/2 rounded-full bg-[#a855f7]/15 blur-3xl" />
        <div className="absolute bottom-0 right-0 h-80 w-96 rounded-full bg-[#ec4899]/10 blur-3xl" />
      </div>

      <main className="relative mx-auto flex max-w-6xl flex-col gap-5 px-4 py-5 sm:px-6 sm:py-7">
        {/* Top Arcade Marquee & HUD */}
        <header className="rounded-2xl border border-[#2d1759] bg-[#140928]/95 p-3.5 shadow-[0_0_24px_rgba(168,85,247,0.16)] sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-3 w-3 rounded-full bg-[#10b981] shadow-[0_0_10px_#10b981]" />
              <div>
                <p className="font-mono text-[11px] font-bold tracking-widest text-[#22d3ee]">
                  SKILLNEST ARCADE // CABINET 01
                </p>
                <h1 className="text-lg font-extrabold tracking-tight text-slate-50 sm:text-xl">
                  COMMIT RUNNER
                </h1>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:gap-3">
              {/* HUD: Score */}
              <div className="rounded-xl border border-[#2d1759] bg-[#090414] px-3 py-1.5">
                <div className="font-mono text-[10px] font-bold tracking-wider text-slate-400">
                  SCORE
                </div>
                <div className="font-mono text-base font-extrabold tabular-nums text-[#f8fafc] sm:text-lg">
                  {hud.score.toLocaleString()}
                </div>
              </div>

              {/* HUD: Combo */}
              <div className="rounded-xl border border-[#2d1759] bg-[#090414] px-3 py-1.5">
                <div className="font-mono text-[10px] font-bold tracking-wider text-slate-400">
                  COMBO
                </div>
                <div className="flex items-center gap-1.5 font-mono text-base font-extrabold tabular-nums text-[#22d3ee] sm:text-lg">
                  <span>x{hud.combo}</span>
                  {hud.multiplierActive && (
                    <span className="rounded bg-[#ec4899]/25 px-1.5 py-0.5 text-[10px] text-[#ec4899]">
                      2X
                    </span>
                  )}
                </div>
              </div>

              {/* HUD: #1 Target */}
              <div className="rounded-xl border border-[#f59e0b]/40 bg-[#090414] px-3 py-1.5">
                <div className="font-mono text-[10px] font-bold tracking-wider text-[#f59e0b]">
                  #1 TARGET
                </div>
                <div className="truncate font-mono text-xs font-bold tabular-nums text-slate-100 sm:text-sm">
                  {topTarget
                    ? `@${topTarget.handle} · ${topTarget.score.toLocaleString()}`
                    : "OPEN CABINET"}
                </div>
              </div>

              {/* HUD: Sound Mute Toggle */}
              <button
                type="button"
                onClick={handleToggleMute}
                aria-pressed={muted}
                className={`rounded-xl border px-3 py-2 font-mono text-xs font-bold tracking-wider transition ${
                  muted
                    ? "border-slate-700 bg-[#090414] text-slate-400 hover:border-slate-500"
                    : "border-[#10b981]/60 bg-[#090414] text-[#10b981] hover:border-[#10b981]"
                }`}
              >
                {muted ? "🔇 MUTED" : "🔊 SOUND ON"}
              </button>
            </div>
          </div>
        </header>

        {/* Main Arcade Cabinet + Overlays */}
        <section
          aria-label="Commit Runner Arcade Cabinet"
          className="relative rounded-2xl border border-[#a855f7]/50 bg-[#140928]/85 p-3 shadow-[0_0_40px_rgba(236,72,153,0.12)] sm:p-4"
        >
          <div className="relative">
            <CommitRunnerCanvas
              cabinetStatus={cabinetStatus}
              runSeed={runSeed}
              onStartRun={handleStartRun}
              onHudUpdate={setHud}
              onGameOver={handleGameOver}
            />

            {/* Instant-Play Start Overlay */}
            {cabinetStatus === "ready" && (
              <div className="mt-3 flex items-center justify-center rounded-xl border border-[#a855f7]/50 bg-[#090414]/90 p-4 backdrop-blur-xs md:absolute md:inset-0 md:mt-0 md:bg-[#090414]/78">
                <div className="mx-auto flex max-w-xl flex-col items-center text-center">
                  <span className="rounded-full border border-[#22d3ee]/50 bg-[#140928] px-3 py-1 font-mono text-[11px] font-bold tracking-widest text-[#22d3ee]">
                    ZERO LOGIN · 60FPS SYNTHGRID RUNNER
                  </span>
                  <h2 className="mt-3 bg-gradient-to-r from-[#f59e0b] via-[#ec4899] to-[#22d3ee] bg-clip-text text-2xl font-extrabold tracking-tight text-transparent sm:text-4xl">
                    SHIP COMMITS. DODGE CONFLICTS.
                  </h2>
                  <p className="mt-2 max-w-md text-xs text-slate-300 sm:text-sm">
                    Press <kbd className="rounded border border-[#2d1759] bg-[#140928] px-1.5 py-0.5 font-mono text-[#22d3ee]">Space</kbd> /{" "}
                    <kbd className="rounded border border-[#2d1759] bg-[#140928] px-1.5 py-0.5 font-mono text-[#22d3ee]">↑</kbd> to
                    jump (2× mid-air) and{" "}
                    <kbd className="rounded border border-[#2d1759] bg-[#140928] px-1.5 py-0.5 font-mono text-[#f59e0b]">↓</kbd>{" "}
                    to slide under firewalls.
                  </p>

                  <div className="mt-3 flex flex-wrap justify-center gap-1.5 font-mono text-[10px] font-bold">
                    <span className="rounded border border-[#ec4899]/60 bg-[#140928] px-2 py-1 text-[#ec4899]">
                      EssayAI · 2× SCORE
                    </span>
                    <span className="rounded border border-[#f59e0b]/60 bg-[#140928] px-2 py-1 text-[#f59e0b]">
                      NexusDesk · SHIELD
                    </span>
                    <span className="rounded border border-[#a855f7]/60 bg-[#140928] px-2 py-1 text-[#a855f7]">
                      APIx · TURBO SMASH
                    </span>
                    <span className="rounded border border-[#22d3ee]/60 bg-[#140928] px-2 py-1 text-[#22d3ee]">
                      MahaSetu · MAGNET
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={handleStartRun}
                    className="mt-4 cursor-pointer rounded-xl border border-white/25 bg-gradient-to-r from-[#ec4899] to-[#a855f7] px-7 py-3 font-mono text-sm font-extrabold tracking-wider text-white shadow-[0_0_24px_rgba(236,72,153,0.45)] transition hover:scale-[1.02] hover:brightness-110 active:scale-[0.99]"
                  >
                    ▶ START RUN (SPACE / TAP)
                  </button>
                </div>
              </div>
            )}

            {/* Crisp Game Over & GitHub Sync Overlay */}
            {cabinetStatus === "gameover" && summary && (
              <div className="mt-3 rounded-xl border border-[#ec4899]/60 bg-[#090414]/95 p-4 backdrop-blur-sm md:absolute md:inset-0 md:z-20 md:mt-0 md:flex md:items-center md:justify-center md:bg-[#090414]/84">
                <div className="w-full max-w-2xl rounded-xl border border-[#2d1759] bg-[#140928]/95 p-4 shadow-[0_0_32px_rgba(236,72,153,0.22)]">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2d1759] pb-2.5">
                    <div className="flex items-center gap-2">
                      <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#f43f5e] shadow-[0_0_8px_#f43f5e]" />
                      <h2 className="font-mono text-base font-extrabold tracking-wider text-[#f43f5e]">
                        RUN TERMINATED // GAME OVER
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={handleStartRun}
                      className="cursor-pointer rounded-lg border border-[#22d3ee]/70 bg-[#090414] px-3.5 py-1.5 font-mono text-xs font-extrabold tracking-wider text-[#22d3ee] transition hover:bg-[#22d3ee]/15"
                    >
                      ↻ PLAY AGAIN [R]
                    </button>
                  </div>

                  {/* Run Telemetry Stats */}
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <div className="rounded-lg border border-[#2d1759] bg-[#090414] px-3 py-2">
                      <div className="font-mono text-[10px] text-slate-400">
                        FINAL SCORE
                      </div>
                      <div className="font-mono text-lg font-extrabold tabular-nums text-[#f59e0b]">
                        {summary.score.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-lg border border-[#2d1759] bg-[#090414] px-3 py-2">
                      <div className="font-mono text-[10px] text-slate-400">
                        DURATION
                      </div>
                      <div className="font-mono text-lg font-extrabold tabular-nums text-slate-100">
                        {(summary.durationMs / 1000).toFixed(2)}s
                      </div>
                    </div>
                    <div className="rounded-lg border border-[#2d1759] bg-[#090414] px-3 py-2">
                      <div className="font-mono text-[10px] text-slate-400">
                        MAX COMBO
                      </div>
                      <div className="font-mono text-lg font-extrabold tabular-nums text-[#22d3ee]">
                        x{summary.maxCombo}
                      </div>
                    </div>
                    <div className="rounded-lg border border-[#2d1759] bg-[#090414] px-3 py-2">
                      <div className="font-mono text-[10px] text-slate-400">
                        COMMITS
                      </div>
                      <div className="font-mono text-lg font-extrabold tabular-nums text-[#10b981]">
                        {summary.commitsCollected}
                      </div>
                    </div>
                  </div>

                  {/* GitHub Handle + Sync Form */}
                  <form onSubmit={handleSyncScore} className="mt-3 space-y-2.5">
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <label className="sr-only" htmlFor="player-handle-input">
                        GitHub handle or arcade tag
                      </label>
                      <input
                        id="player-handle-input"
                        type="text"
                        value={handleInput}
                        onChange={(e) => setHandleInput(e.target.value)}
                        placeholder="@github-handle (2–20 chars)"
                        maxLength={21}
                        disabled={submitStatus === "success"}
                        className="min-w-0 flex-1 rounded-lg border border-[#2d1759] bg-[#090414] px-3.5 py-2.5 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-[#22d3ee] focus:outline-none disabled:opacity-60"
                      />
                      <button
                        type="submit"
                        disabled={!canSubmitScore}
                        className="cursor-pointer rounded-lg border border-[#ec4899]/70 bg-gradient-to-r from-[#ec4899] to-[#a855f7] px-4 py-2.5 font-mono text-xs font-extrabold tracking-wider text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 sm:whitespace-nowrap"
                      >
                        {submitStatus === "submitting"
                          ? "SYNCING..."
                          : submitStatus === "success"
                            ? "✓ SYNCED"
                            : "SYNC TO GITHUB README"}
                      </button>
                    </div>

                    {/* Validation & Dispatch Feedback */}
                    {durationTooShort && (
                      <p className="rounded-lg border border-[#f59e0b]/40 bg-[#090414] px-3 py-1.5 font-mono text-[11px] text-[#f59e0b]">
                        Run lasted {(summary.durationMs / 1000).toFixed(2)}s —
                        survive at least 2.00s to qualify for leaderboard sync.
                      </p>
                    )}

                    {!durationTooShort && scoreTooLow && (
                      <p className="rounded-lg border border-[#f59e0b]/40 bg-[#090414] px-3 py-1.5 font-mono text-[11px] text-[#f59e0b]">
                        Score must be at least 1 point before syncing.
                      </p>
                    )}

                    {!durationTooShort && !scoreTooLow && handleInvalid && (
                      <p className="rounded-lg border border-[#f43f5e]/50 bg-[#090414] px-3 py-1.5 font-mono text-[11px] text-[#fda4af]">
                        Handle must be 2–20 chars using letters, numbers, &quot;_&quot;
                        or &quot;-&quot; (optional leading @).
                      </p>
                    )}

                    {!durationTooShort &&
                      !scoreTooLow &&
                      !hasHandleText &&
                      submitStatus === "idle" && (
                        <p className="font-mono text-[11px] text-slate-400">
                          Enter a valid 2–20 character GitHub handle or tag to
                          publish your run.
                        </p>
                      )}

                    {submitError && (
                      <p
                        role="alert"
                        className="rounded-lg border border-[#f43f5e]/60 bg-[#090414] px-3 py-2 font-mono text-xs text-[#fda4af]"
                      >
                        {submitError}
                      </p>
                    )}

                    {submitResult?.ok && (
                      <div
                        role="status"
                        className={`rounded-lg border px-3 py-2 font-mono text-xs ${
                          submitResult.simulated
                            ? "border-[#f59e0b]/60 bg-[#090414] text-[#f59e0b]"
                            : "border-[#10b981]/60 bg-[#090414] text-[#10b981]"
                        }`}
                      >
                        {submitResult.simulated ? (
                          <span>
                            <strong>SIMULATED MODE:</strong> Verified{" "}
                            {submitResult.score?.toLocaleString()} PTS for @
                            {submitResult.handle} locally (
                            {submitResult.message ??
                              "GITHUB_DISPATCH_TOKEN not configured"}
                            ).
                          </span>
                        ) : (
                          <span>
                            <strong>LIVE GITHUB DISPATCHED:</strong>{" "}
                            {submitResult.score?.toLocaleString()} PTS for @
                            {submitResult.handle} queued for README sync!
                          </span>
                        )}
                      </div>
                    )}
                  </form>
                </div>
              </div>
            )}
          </div>

          {/* Desktop Control Strip */}
          <div className="mt-3 hidden flex-wrap items-center justify-between gap-2 border-t border-[#2d1759]/80 pt-2.5 font-mono text-[11px] text-slate-400 sm:flex">
            <span>
              CONTROLS: <strong className="text-[#22d3ee]">SPACE / ↑ / W</strong>{" "}
              JUMP &amp; DOUBLE JUMP ·{" "}
              <strong className="text-[#f59e0b]">↓ / S</strong> SLIDE / FAST-FALL
            </span>
            <span>
              <strong className="text-[#10b981]">COMMIT</strong> +50×COMBO ·{" "}
              <strong className="text-[#ec4899]">ESSAYAI</strong> 2× ·{" "}
              <strong className="text-[#f59e0b]">NEXUSDESK</strong> SHIELD ·{" "}
              <strong className="text-[#a855f7]">APIX</strong> TURBO ·{" "}
              <strong className="text-[#22d3ee]">MAHASETU</strong> MAGNET
            </span>
          </div>
        </section>

        {/* Live Top 10 Leaderboard */}
        <LeaderboardPanel
          entries={entries}
          source={leaderboardSource}
          updatedAt={leaderboardUpdatedAt}
          loading={leaderboardLoading}
          highlightHandle={highlightedHandle}
          onRefresh={() => void fetchLeaderboard()}
        />

        {/* Subtle Arcade Footer */}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#2d1759]/70 pt-4 font-mono text-xs text-slate-400">
          <span>SKILLNEST ARCADE · BUILT BY DHEERAJ TOLANI (@skillnest05)</span>
          <nav aria-label="Skillnest Links" className="flex flex-wrap gap-4">
            <a
              href="https://github.com/skillnest05"
              target="_blank"
              rel="noreferrer"
              className="text-[#22d3ee] transition hover:text-white"
            >
              github.com/skillnest05 ↗
            </a>
            <a
              href="https://skillnest-beige.vercel.app"
              target="_blank"
              rel="noreferrer"
              className="text-[#ec4899] transition hover:text-white"
            >
              skillnest-beige.vercel.app ↗
            </a>
            <a
              href="mailto:skillnest05@gmail.com"
              className="text-[#f59e0b] transition hover:text-white"
            >
              skillnest05@gmail.com
            </a>
          </nav>
        </footer>
      </main>
    </div>
  );
}
