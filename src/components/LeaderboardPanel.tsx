"use client";

import type { LeaderboardEntry } from "@/lib/types";

interface LeaderboardPanelProps {
  entries: LeaderboardEntry[];
  source: "github" | "fallback";
  updatedAt: string;
  loading?: boolean;
  highlightHandle?: string | null;
  onRefresh?: () => void;
}

export function LeaderboardPanel({
  entries,
  source,
  updatedAt,
  loading = false,
  highlightHandle = null,
  onRefresh,
}: LeaderboardPanelProps) {
  const topTen = entries.slice(0, 10);
  const normalizedHighlight = highlightHandle
    ? highlightHandle.trim().replace(/^@/, "").toLowerCase()
    : null;

  return (
    <section
      aria-label="Verified Top 10 Leaderboard"
      className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3.5 sm:px-5">
        <div>
          <h2 className="font-mono text-xs font-semibold tracking-widest text-[var(--ink-primary)] uppercase">
            Verified Standings · Top 10
          </h2>
          <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
            Synced to{" "}
            <a
              href="https://github.com/skillnest05"
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-[var(--ink-primary)] underline decoration-[var(--border-strong)] underline-offset-4 transition hover:text-[var(--accent-signal)] hover:decoration-[var(--accent-signal)]"
            >
              github.com/skillnest05
            </a>{" "}
            README
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-well)] px-2.5 py-1 font-mono text-[10px] font-medium tracking-wider text-[var(--ink-secondary)] uppercase">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                source === "github"
                  ? "bg-[var(--accent-commit-bright)]"
                  : "bg-[var(--accent-amber)]"
              }`}
            />
            {source === "github" ? "LIVE GITHUB" : "LOCAL BENCHMARK"}
          </span>

          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="min-h-[32px] cursor-pointer rounded border border-[var(--border-strong)] bg-[var(--bg-well)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--ink-primary)] transition hover:border-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? "Syncing..." : "Refresh"}
            </button>
          )}
        </div>
      </div>

      {loading && topTen.length === 0 ? (
        <div className="divide-y divide-[var(--border-subtle)]">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-12 animate-pulse bg-[var(--bg-surface)] px-4 py-3"
            />
          ))}
        </div>
      ) : topTen.length === 0 ? (
        <div className="px-4 py-10 text-center font-mono text-xs text-[var(--ink-secondary)]">
          No verified submissions yet — start a run to claim #01.
        </div>
      ) : (
        <div>
          <div className="grid grid-cols-[32px_1fr_52px_74px] items-center border-b border-[var(--border-subtle)] bg-[var(--bg-well)]/70 px-3 py-2 font-mono text-[10px] font-medium tracking-wider text-[var(--ink-muted)] uppercase sm:grid-cols-[44px_1fr_76px_96px] sm:px-5">
            <span>Rank</span>
            <span>Handle</span>
            <span className="text-right">Combo</span>
            <span className="text-right">Score</span>
          </div>

          <ol className="divide-y divide-[var(--border-subtle)]">
            {topTen.map((entry, idx) => {
              const rankLabel = String(idx + 1).padStart(2, "0");
              const isHighlighted =
                normalizedHighlight !== null &&
                entry.handle.toLowerCase() === normalizedHighlight;
              const isLeader = idx === 0;

              return (
                <li
                  key={`${entry.handle}-${idx}`}
                  className={`grid grid-cols-[32px_1fr_52px_74px] items-center px-3 py-3 font-mono text-xs transition sm:grid-cols-[44px_1fr_76px_96px] sm:px-5 sm:text-sm ${
                    isHighlighted
                      ? "bg-[#2ea043]/10"
                      : isLeader
                        ? "bg-[#ff5500]/[0.04]"
                        : "hover:bg-[var(--bg-elevated)]/60"
                  }`}
                >
                  <span
                    className={`text-xs font-semibold tabular-nums ${
                      isLeader
                        ? "text-[var(--accent-signal)]"
                        : idx < 3
                          ? "text-[var(--ink-primary)]"
                          : "text-[var(--ink-muted)]"
                    }`}
                  >
                    {rankLabel}
                  </span>

                  <div className="flex min-w-0 items-center gap-2 pr-2">
                    <span className="truncate font-medium text-[var(--ink-primary)]">
                      @{entry.handle}
                    </span>
                    {entry.isCreatorBenchmark && (
                      <span className="hidden rounded border border-[var(--border-strong)] px-1.5 py-0.5 text-[9px] font-medium tracking-wider text-[var(--ink-secondary)] uppercase sm:inline-block">
                        Benchmark
                      </span>
                    )}
                    {isHighlighted && (
                      <span className="rounded border border-[var(--accent-commit)]/60 bg-[var(--accent-commit)]/15 px-1.5 py-0.5 text-[9px] font-semibold tracking-wider text-[var(--accent-commit-bright)] uppercase">
                        You
                      </span>
                    )}
                  </div>

                  <span className="text-right text-xs tabular-nums text-[var(--ink-secondary)]">
                    ×{entry.maxCombo}
                  </span>

                  <span
                    className={`text-right font-semibold tabular-nums ${
                      isLeader
                        ? "text-[var(--accent-signal)]"
                        : "text-[var(--ink-primary)]"
                    }`}
                  >
                    {entry.score.toLocaleString()}
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-well)]/50 px-3 py-2.5 font-mono text-[10px] tracking-wider text-[var(--ink-muted)] uppercase sm:px-5">
        <span>Personal best per handle</span>
        <span>
          Updated{" "}
          {updatedAt ? updatedAt.slice(0, 19).replace("T", " ") : "live"}
        </span>
      </div>
    </section>
  );
}
