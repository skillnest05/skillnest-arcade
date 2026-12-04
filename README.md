# Commit Runner

A 60fps HTML5 Canvas endless runner built with **Next.js 16**, **React 19**, **Tailwind CSS v4**, **TypeScript**, and the **Web Audio API**. Verified high scores dispatch to [`skillnest05/skillnest05`](https://github.com/skillnest05/skillnest05) via GitHub `repository_dispatch` to update the live profile README standings.

## Controls

- **Jump / Double Jump:** `Space` / `↑` / `W` (mobile: tap canvas or press **Jump**)
- **Slide / Fast-Fall:** `↓` / `S` (mobile: swipe down or hold/tap **Slide**)
- **Focus Mode:** `F` to expand (`Esc` to exit)
- **Pickups & Modules:**
  - **Commit (`+50 × combo`)** — Increment run multiplier up to `×15`
  - **EssayAI (`2× Score`)** — Double points for `8s`
  - **NexusDesk (`Shield`)** — Absorb one obstacle hit
  - **APIx (`Turbo`)** — `5s` speed boost and obstacle smash
  - **MahaSetu (`Magnet`)** — Pull nearby commits for `7s`

## API Endpoints

- `GET /api/leaderboard` — Reads `data/leaderboard.json` from `skillnest05/skillnest05` (15s revalidate cache) with schema validation and fallback benchmark.
- `POST /api/run/start` — Issues a short-lived HMAC-SHA256 signed run token (`runId`, `startedAt`, `token`).
- `POST /api/score` — Enforces origin, rate limit, payload bounds, constant-time HMAC signature verification, elapsed-time ceiling, handle validation, and single-use `runId` replay protection before triggering `repository_dispatch`.

## Environment Variables

Copy `.env.example` to `.env.local` for local development:

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `ARCADE_HMAC_SECRET` | **Yes in production** (`>=16` chars) | Dev fallback outside production | Secret for signing run tokens. |
| `GITHUB_DISPATCH_TOKEN` | For live GitHub sync | Unset (local preview mode) | Fine-Grained PAT (`Contents: Read & write` on `skillnest05/skillnest05`). |
| `GITHUB_REPO_OWNER` | No | `skillnest05` | Target repository owner. |
| `GITHUB_REPO_NAME` | No | `skillnest05` | Target repository name. |

## Scripts

```bash
npm install
npx tsc --noEmit
npx vitest run
npm run build
```
