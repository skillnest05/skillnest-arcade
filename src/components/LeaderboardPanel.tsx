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

function getRankStyle(index: number): {
  badge: string;
  row: string;
  score: string;
} {
  if (index === 0) {
    return {
      badge: "border-[#f59e0b] text-[#f59e0b]",
      row: "border-[#f59e0b]/80 bg-[#190b33]",
      score: "text-[#f59e0b]",
    };
  }
  if (index === 1) {
    return {
      badge: "border-[#22d3ee] text-[#22d3ee]",
      row: "border-[#2d1759] bg-[#0e0620]",
      score: "text-[#22d3ee]",
    };
  }
  if (index === 2) {
    return {
      badge: "border-[#ec4899] text-[#ec4899]",
      row: "border-[#2d1759] bg-[#0e0620]",
      score: "text-[#ec4899]",
    };
  }
  return {
    badge: "border-[#2d1759] text-[#a855f7]",
    row: "border-[#2d1759] bg-[#0e0620]",
    score: "text-slate-100",
  };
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
      aria-label="Hall of Fame Top 10 Leaderboard"
      className="rounded-2xl border border-[#2d1759] bg-[#140928]/90 p-4 shadow-[0_0_24px_rgba(168,85,247,0.12)] sm:p-5"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[#2d1759] pb-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#f59e0b] shadow-[0_0_8px_#f59e0b]" />
            <h2 className="font-mono text-sm font-extrabold tracking-wider text-[#f59e0b] sm:text-base">
              HALL OF FAME // TOP 10
            </h2>
          </div>
          <p className="mt-1 font-mono text-[11px] text-slate-400">
            Synced to{" "}
            <a
              href="https://github.com/skillnest05"
              target="_blank"
              rel="noreferrer"
              className="text-[#22d3ee] underline decoration-[#22d3ee]/40 hover:decoration-[#22d3ee]"
            >
              github.com/skillnest05
            </a>{" "}
            README · Personal best per handle
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`rounded-md border px-2 py-1 font-mono text-[10px] font-bold tracking-wider ${
              source === "github"
                ? "border-[#10b981]/60 bg-[#090414] text-[#10b981]"
                : "border-[#f59e0b]/60 bg-[#090414] text-[#f59e0b]"
            }`}
          >
            {source === "github" ? "LIVE GITHUB" : "BENCHMARK FALLBACK"}
          </span>

          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="rounded-md border border-[#2d1759] bg-[#090414] px-2.5 py-1 font-mono text-[11px] font-bold text-[#22d3ee] transition hover:border-[#22d3ee]/70 disabled:opacity-50"
            >
              {loading ? "SYNCING..." : "↻ REFRESH"}
            </button>
          )}
        </div>
      </div>

      {loading && topTen.length === 0 ? (
        <div className="space-y-2">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-11 animate-pulse rounded-lg border border-[#2d1759] bg-[#0e0620]"
            />
          ))}
        </div>
      ) : topTen.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#2d1759] bg-[#090414] p-6 text-center font-mono text-xs text-slate-400">
          Open cabinet — finish a run to claim #01!
        </div>
      ) : (
        <ol className="space-y-2">
          {topTen.map((entry, idx) => {
            const style = getRankStyle(idx);
            const rankLabel = `#${String(idx + 1).padStart(2, "0")}`;
            const isHighlighted =
              normalizedHighlight !== null &&
              entry.handle.toLowerCase() === normalizedHighlight;

            return (
              <li
                key={`${entry.handle}-${idx}`}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 font-mono transition ${style.row} ${
                  isHighlighted
                    ? "ring-1 ring-[#10b981] shadow-[0_0_12px_rgba(16,185,129,0.22)]"
                    : ""
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`inline-flex w-10 shrink-0 justify-center rounded border bg-[#090414] py-0.5 text-xs font-bold ${style.badge}`}
                  >
                    {rankLabel}
                  </span>
                  <span className="truncate text-sm font-bold text-slate-100">
                    @{entry.handle}
                  </span>
                  {entry.isCreatorBenchmark && (
                    <span className="hidden rounded border border-[#ec4899]/70 bg-[#090414] px-1.5 py-0.5 text-[10px] font-bold text-[#ec4899] sm:inline-block">
                      CREATOR BENCHMARK
                    </span>
                  )}
                  {isHighlighted && (
                    <span className="rounded border border-[#10b981]/70 bg-[#090414] px-1.5 py-0.5 text-[10px] font-bold text-[#10b981]">
                      YOU
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <span className="rounded border border-[#22d3ee]/40 bg-[#090414] px-2 py-0.5 text-[11px] font-bold text-[#22d3ee]">
                    x{entry.maxCombo}
                  </span>
                  <span
                    className={`min-w-[84px] text-right text-sm font-extrabold tabular-nums ${style.score}`}
                  >
                    {entry.score.toLocaleString()} PTS
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <div className="mt-3 flex items-center justify-between font-mono text-[10px] text-slate-500">
        <span>TOP 10 VERIFIED SUBMISSIONS</span>
        <span>
          UPDATED:{" "}
          {updatedAt ? updatedAt.slice(0, 19).replace("T", " ") : "LIVE"}
        </span>
      </div>
    </section>
  );
}
