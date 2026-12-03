# Skillnest Arcade — Commit Runner

A 60fps Cyber-Arcade Synthgrid endless runner built with **Next.js 16**, **React 19**, **Tailwind CSS v4**, **TypeScript**, **HTML5 Canvas**, and **Web Audio API**. Verified high scores dispatch directly to [`skillnest05/skillnest05`](https://github.com/skillnest05/skillnest05) via GitHub `repository_dispatch` to update the live GitHub Profile README leaderboard.

---

## Gameplay & Controls

- **Jump / Double Jump:** `Space` / `↑` / `W` (or tap on mobile)
- **Slide / Fast-Fall:** `↓` / `S`
- **Power-Ups & Pickups:**
  - **Commit (`+50 × combo`)** — Build your streak multiplier
  - **EssayAI (`2× SCORE`)** — Double points window
  - **NexusDesk (`SHIELD`)** — Absorb one obstacle collision
  - **APIx (`TURBO SMASH`)** — High-speed surge and obstacle smash
  - **MahaSetu (`MAGNET`)** — Pull nearby commits automatically

---

## Architecture & API Routes

- **`GET /api/leaderboard`** (`src/app/api/leaderboard/route.ts`): Fetches `https://raw.githubusercontent.com/<owner>/<repo>/main/data/leaderboard.json` (15s Next.js `revalidate` cache) with automatic fallback to the `@skillnest05` creator benchmark.
- **`POST /api/run/start`** (`src/app/api/run/start/route.ts`): Issues an HMAC-SHA256 signed run token (`{ runId, startedAt, token }`) with `Cache-Control: no-store`.
- **`POST /api/score`** (`src/app/api/score/route.ts`):
  - Verifies the HMAC-SHA256 run token in constant time.
  - Enforces server elapsed duration (`2000ms`–`3600000ms`), integer score (`1`–`500000`), combo (`1`–`50`), theoretical score ceiling, GitHub-safe handle (`^[a-zA-Z0-9_-]{2,20}$`), and single-use `runId` replay protection.
  - Sends a GitHub `repository_dispatch` event (`event_type: "score-submitted"`) to `GITHUB_REPO_OWNER`/`GITHUB_REPO_NAME`, or returns `{ ok: true, simulated: true, dispatched: false }` when `GITHUB_DISPATCH_TOKEN` is unset.

---

## Environment Variables

See `.env.example`:

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `ARCADE_HMAC_SECRET` | **Yes in production** | Dev fallback outside `NODE_ENV=production` | 64-char hex secret used to sign/verify run tokens (`POST /api/run/start`, `POST /api/score`). |
| `GITHUB_DISPATCH_TOKEN` | For live GitHub sync | Unset (runs in simulation mode) | Fine-Grained PAT scoped to `skillnest05/skillnest05` with `Contents: Read and write`. |
| `GITHUB_REPO_OWNER` | No | `skillnest05` | Target GitHub repository owner for leaderboard & dispatch. |
| `GITHUB_REPO_NAME` | No | `skillnest05` | Target GitHub repository name for leaderboard & dispatch. |

---

## Local Development & Verification

1. **Install dependencies and configure environment:**

   ```bash
   npm install
   cp .env.example .env.local
   ```

   *(On Windows PowerShell: `Copy-Item .env.example .env.local`. Generate a secret with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.)*

2. **Run the development server:**

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000). Leave `GITHUB_DISPATCH_TOKEN` blank in `.env.local` to test score submission safely in **Simulated Mode** without modifying the live GitHub leaderboard.

3. **Run typecheck, unit/API tests, and production build:**

   ```bash
   npx tsc --noEmit
   npx vitest run
   npm run build
   ```

4. **Preview the production build locally:**

   ```bash
   ARCADE_HMAC_SECRET=local-preview-secret npm run start
   ```

   *(In PowerShell: `$env:ARCADE_HMAC_SECRET="local-preview-secret"; npm run start`.)*

---

## Deployment Guide (GitHub + Vercel)

### 1. Create GitHub Repositories & Push `main`

Create both repositories under `github.com/skillnest05`:

- `https://github.com/skillnest05/skillnest05` (**Public** — required for profile README and raw leaderboard JSON)
- `https://github.com/skillnest05/skillnest-arcade` (**Public** or Private)

Merge the feature branches into `main` and push using standard `git` commands:

```bash
# In skillnest05/
git checkout main
git merge --ff-only feat/skillnest-os
git remote add origin https://github.com/skillnest05/skillnest05.git
git push -u origin main

# In skillnest-arcade/
git checkout main
git merge --ff-only feat/commit-runner
git remote add origin https://github.com/skillnest05/skillnest-arcade.git
git push -u origin main
```

### 2. Create a Fine-Grained PAT for `skillnest05/skillnest05`

1. Open **GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Set **Resource owner** to `skillnest05` and **Repository access** to **Only select repositories → `skillnest05/skillnest05`**.
3. Under **Repository permissions**, set **Contents** to **Read and write** (required for `repository_dispatch`). Leave all other permissions at **No access**.
4. Generate and copy the token.

### 3. Deploy to Vercel

1. Import **`skillnest05/skillnest-arcade`** in [vercel.com/new](https://vercel.com/new) (Framework Preset: **Next.js**).
2. Set the following Environment Variables (Production & Preview):
   - `ARCADE_HMAC_SECRET` — output of `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
   - `GITHUB_DISPATCH_TOKEN` — Fine-Grained PAT from Step 2
   - `GITHUB_REPO_OWNER=skillnest05`
   - `GITHUB_REPO_NAME=skillnest05`
3. Deploy.

### 4. Custom Domain & Initial Profile Sync

1. If your deployed URL differs from `https://skillnest-arcade.vercel.app`, update `"arcadeUrl"` in `skillnest05/data/projects.json` (and the `README.md` links in `skillnest05`), or pass `ARCADE_URL` / `--arcade-url` when running `scripts/generate_svgs.py`.
2. In `github.com/skillnest05/skillnest05`, verify **Settings → Actions → General → Workflow permissions** allows **Read and write permissions**, then go to **Actions → Sync Profile SVGs → Run workflow** (`main`) once manually to populate live stats and SVGs.
