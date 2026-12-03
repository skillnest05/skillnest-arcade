"use client";

import { useCallback, useEffect, useRef } from "react";
import {
  createInitialGameState,
  GROUND_Y,
  stepGameState,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type GameEntity,
  type GameEvent,
  type GameState,
  type PowerUpKind,
} from "@/lib/game-engine";
import { playEventsSounds, unlockAudio } from "@/lib/sound";

export interface HudSnapshot {
  score: number;
  combo: number;
  maxCombo: number;
  multiplierActive: boolean;
  multiplierTimerSec: number;
  shieldActive: boolean;
  turboTimerSec: number;
  magnetTimerSec: number;
  elapsedSec: number;
  commitsCollected: number;
}

export interface GameOverSummary {
  score: number;
  maxCombo: number;
  commitsCollected: number;
  jumps: number;
  durationMs: number;
}

interface CommitRunnerCanvasProps {
  cabinetStatus: "ready" | "playing" | "gameover";
  runSeed: number;
  onStartRun: () => void;
  onHudUpdate: (hud: HudSnapshot) => void;
  onGameOver: (summary: GameOverSummary) => void;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

interface Star {
  x: number;
  y: number;
  r: number;
  phase: number;
}

const COLORS = {
  void: "#090414",
  surface: "#140928",
  panel: "#0e0620",
  border: "#2d1759",
  violet: "#a855f7",
  magenta: "#ec4899",
  amber: "#f59e0b",
  cyan: "#22d3ee",
  emerald: "#10b981",
  danger: "#f43f5e",
  text: "#f8fafc",
  muted: "#94a3b8",
};

const POWERUP_META: Record<
  PowerUpKind,
  { label: string; short: string; color: string }
> = {
  essayai: { label: "EssayAI", short: "2X PTS", color: COLORS.magenta },
  nexusdesk: { label: "NexusDesk", short: "SHIELD", color: COLORS.amber },
  apix: { label: "APIx", short: "TURBO", color: COLORS.violet },
  mahasetu: { label: "MahaSetu", short: "MAGNET", color: COLORS.cyan },
};

const STARS: Star[] = Array.from({ length: 42 }, (_, idx) => {
  const s1 = ((idx * 173 + 31) % 97) / 97;
  const s2 = ((idx * 251 + 67) % 89) / 89;
  return {
    x: s1 * WORLD_WIDTH,
    y: 16 + s2 * 210,
    r: idx % 4 === 0 ? 1.8 : 1.1,
    phase: idx * 0.7,
  };
});

const SKYLINE_BACK = [
  52, 86, 64, 118, 72, 96, 134, 60, 108, 76, 126, 88, 66, 114, 78, 98,
];
const SKYLINE_FRONT = [
  36, 58, 44, 76, 48, 66, 88, 42, 70, 52, 84, 60, 44, 72, 54, 68,
];

function isTextInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

function toHudSnapshot(state: GameState): HudSnapshot {
  return {
    score: state.score,
    combo: state.combo,
    maxCombo: state.maxCombo,
    multiplierActive: state.multiplierTimerSec > 0,
    multiplierTimerSec: state.multiplierTimerSec,
    shieldActive: state.shieldCharges > 0,
    turboTimerSec: state.turboTimerSec,
    magnetTimerSec: state.magnetTimerSec,
    elapsedSec: state.elapsedSec,
    commitsCollected: state.stats.commitsCollected,
  };
}

function spawnBurst(
  particles: Particle[],
  x: number,
  y: number,
  color: string,
  count: number,
  speedScale = 1,
): void {
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (i % 3) * 0.2;
    const speed = (70 + (i % 5) * 38) * speedScale;
    particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 35,
      size: 2.5 + (i % 3) * 1.3,
      color,
      life: 0.45 + (i % 4) * 0.08,
      maxLife: 0.55,
    });
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawSynthBackground(
  ctx: CanvasRenderingContext2D,
  timeSec: number,
  distance: number,
): void {
  // Deep void sky gradient
  const skyGrad = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
  skyGrad.addColorStop(0, COLORS.void);
  skyGrad.addColorStop(0.58, "#130728");
  skyGrad.addColorStop(1, "#210b3f");
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, WORLD_WIDTH, GROUND_Y);

  // Twinkling cyber stars
  for (const star of STARS) {
    const alpha = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(timeSec * 2.2 + star.phase));
    ctx.fillStyle = `rgba(226, 232, 240, ${alpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Retro Synthwave Sun
  const sunX = 720;
  const sunY = GROUND_Y - 115;
  const sunR = 78;

  const halo = ctx.createRadialGradient(sunX, sunY, sunR * 0.4, sunX, sunY, sunR * 2.1);
  halo.addColorStop(0, "rgba(236, 72, 153, 0.34)");
  halo.addColorStop(0.55, "rgba(168, 85, 247, 0.14)");
  halo.addColorStop(1, "rgba(9, 4, 20, 0)");
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(sunX, sunY, sunR * 2.1, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.arc(sunX, sunY, sunR, 0, Math.PI * 2);
  ctx.clip();

  const sunGrad = ctx.createLinearGradient(0, sunY - sunR, 0, sunY + sunR);
  sunGrad.addColorStop(0, COLORS.amber);
  sunGrad.addColorStop(0.55, COLORS.magenta);
  sunGrad.addColorStop(1, COLORS.violet);
  ctx.fillStyle = sunGrad;
  ctx.fillRect(sunX - sunR, sunY - sunR, sunR * 2, sunR * 2);

  // Synthwave horizontal sun slices
  ctx.fillStyle = "#16082d";
  const slices = [
    [sunY + 8, 4],
    [sunY + 20, 5],
    [sunY + 34, 6],
    [sunY + 49, 8],
    [sunY + 65, 10],
  ];
  for (const [sy, sh] of slices) {
    ctx.fillRect(sunX - sunR - 4, sy, sunR * 2 + 8, sh);
  }
  ctx.restore();

  // Parallax Contribution Skyline (back layer)
  const backW = 72;
  const backCycle = SKYLINE_BACK.length * backW;
  const backShift = (distance * 0.16) % backCycle;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < SKYLINE_BACK.length; i++) {
      const h = SKYLINE_BACK[i];
      const bx = i * backW - backShift + pass * backCycle;
      if (bx + backW < -10 || bx > WORLD_WIDTH + 10) continue;
      ctx.fillStyle = "#110724";
      ctx.fillRect(bx, GROUND_Y - h, backW - 6, h);
      ctx.fillStyle = "rgba(168, 85, 247, 0.25)";
      ctx.fillRect(bx, GROUND_Y - h, backW - 6, 2);
    }
  }

  // Parallax Contribution Skyline (front layer with GitHub-tile lit squares)
  const frontW = 64;
  const frontCycle = SKYLINE_FRONT.length * frontW;
  const frontShift = (distance * 0.34) % frontCycle;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < SKYLINE_FRONT.length; i++) {
      const h = SKYLINE_FRONT[i];
      const fx = i * frontW - frontShift + pass * frontCycle;
      if (fx + frontW < -10 || fx > WORLD_WIDTH + 10) continue;
      ctx.fillStyle = "#170931";
      ctx.fillRect(fx, GROUND_Y - h, frontW - 8, h);
      ctx.fillStyle = i % 3 === 0 ? "rgba(34, 211, 238, 0.35)" : "rgba(236, 72, 153, 0.28)";
      ctx.fillRect(fx, GROUND_Y - h, frontW - 8, 2);

      // Tiny commit contribution cells on building facades
      for (let row = 10; row < h - 8; row += 12) {
        for (let col = 8; col < frontW - 18; col += 12) {
          if ((i + row + col) % 5 === 0) {
            ctx.fillStyle =
              (i + row) % 2 === 0
                ? "rgba(16, 185, 129, 0.32)"
                : "rgba(34, 211, 238, 0.22)";
            ctx.fillRect(fx + col, GROUND_Y - h + row, 6, 6);
          }
        }
      }
    }
  }

  // 3D Perspective Synthgrid Floor
  const floorGrad = ctx.createLinearGradient(0, GROUND_Y, 0, WORLD_HEIGHT);
  floorGrad.addColorStop(0, "#14082c");
  floorGrad.addColorStop(1, COLORS.void);
  ctx.fillStyle = floorGrad;
  ctx.fillRect(0, GROUND_Y, WORLD_WIDTH, WORLD_HEIGHT - GROUND_Y);

  // Horizontal depth grid lines
  const depthSteps = 6;
  for (let i = 1; i <= depthSteps; i++) {
    const t = i / depthSteps;
    const gy = GROUND_Y + Math.pow(t, 1.55) * (WORLD_HEIGHT - GROUND_Y);
    ctx.strokeStyle =
      i <= 2 ? "rgba(236, 72, 153, 0.32)" : "rgba(168, 85, 247, 0.26)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(WORLD_WIDTH, gy);
    ctx.stroke();
  }

  // Scrolling perspective grid lines
  const vpX = WORLD_WIDTH * 0.5;
  const vpY = GROUND_Y - 120;
  const spacing = 84;
  const scrollOffset = distance % spacing;
  ctx.strokeStyle = "rgba(168, 85, 247, 0.3)";
  ctx.lineWidth = 1;

  for (let gx = -320 - scrollOffset; gx <= WORLD_WIDTH + 320; gx += spacing) {
    const dx = gx - vpX;
    const topX = vpX + dx * ((GROUND_Y - vpY) / (WORLD_HEIGHT - vpY));
    ctx.beginPath();
    ctx.moveTo(topX, GROUND_Y);
    ctx.lineTo(gx, WORLD_HEIGHT);
    ctx.stroke();
  }

  // Glowing horizon track rail
  ctx.save();
  ctx.shadowColor = COLORS.magenta;
  ctx.shadowBlur = 12;
  ctx.strokeStyle = COLORS.magenta;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, GROUND_Y);
  ctx.lineTo(WORLD_WIDTH, GROUND_Y);
  ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = COLORS.cyan;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, GROUND_Y);
  ctx.lineTo(WORLD_WIDTH, GROUND_Y);
  ctx.stroke();
}

function drawEntity(
  ctx: CanvasRenderingContext2D,
  entity: GameEntity,
  timeSec: number,
): void {
  if (entity.kind === "commit") {
    const bob = Math.sin((entity.bobPhase ?? 0) + timeSec * 4) * 3;
    const cx = entity.x + entity.width / 2;
    const cy = entity.y + entity.height / 2 + bob;
    const r = entity.width / 2;

    ctx.save();
    ctx.shadowColor = COLORS.emerald;
    ctx.shadowBlur = 14;

    ctx.translate(cx, cy);
    ctx.rotate(Math.sin(timeSec * 2.4 + (entity.bobPhase ?? 0)) * 0.14);

    // Emerald commit diamond cube
    ctx.fillStyle = COLORS.emerald;
    ctx.strokeStyle = COLORS.cyan;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(r, 0);
    ctx.lineTo(0, r);
    ctx.lineTo(-r, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner bright core
    ctx.fillStyle = "#a7f3d0";
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.45);
    ctx.lineTo(r * 0.45, 0);
    ctx.lineTo(0, r * 0.45);
    ctx.lineTo(-r * 0.45, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    return;
  }

  if (entity.kind === "merge_conflict") {
    const { x, y, width, height } = entity;
    ctx.save();
    ctx.shadowColor = COLORS.magenta;
    ctx.shadowBlur = 14;

    const grad = ctx.createLinearGradient(x, y, x, y + height);
    grad.addColorStop(0, COLORS.amber);
    grad.addColorStop(0.35, COLORS.magenta);
    grad.addColorStop(1, COLORS.danger);

    // Triple jagged crystal spikes
    ctx.fillStyle = grad;
    ctx.strokeStyle = "#fda4af";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y + height);
    ctx.lineTo(x + width * 0.22, y + 8);
    ctx.lineTo(x + width * 0.38, y + height * 0.56);
    ctx.lineTo(x + width * 0.54, y);
    ctx.lineTo(x + width * 0.72, y + height * 0.54);
    ctx.lineTo(x + width * 0.88, y + 10);
    ctx.lineTo(x + width, y + height);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Conflict label pill
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(9, 4, 20, 0.86)";
    drawRoundedRect(ctx, x - 14, y - 18, width + 28, 14, 4);
    ctx.fill();
    ctx.strokeStyle = COLORS.danger;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = "#fecdd3";
    ctx.font = "700 8.5px monospace";
    ctx.textAlign = "center";
    ctx.fillText("<<< CONFLICT", x + width / 2, y - 8);
    ctx.restore();
    return;
  }

  if (entity.kind === "firewall") {
    const { x, y, width, height } = entity;
    ctx.save();

    // Overhead security pylon + twin laser bars
    ctx.fillStyle = COLORS.surface;
    ctx.strokeStyle = COLORS.amber;
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, x, y, width, height, 6);
    ctx.fill();
    ctx.stroke();

    // Pulsing laser grid inside firewall block
    const pulse = 0.65 + 0.35 * Math.sin(timeSec * 12);
    ctx.shadowColor = COLORS.magenta;
    ctx.shadowBlur = 10;
    ctx.strokeStyle = `rgba(236, 72, 153, ${pulse.toFixed(2)})`;
    ctx.lineWidth = 3;
    for (let ly = y + 16; ly <= y + height - 10; ly += 14) {
      ctx.beginPath();
      ctx.moveTo(x + 4, ly);
      ctx.lineTo(x + width - 4, ly);
      ctx.stroke();
    }

    ctx.shadowBlur = 0;
    ctx.fillStyle = COLORS.amber;
    ctx.font = "800 8.5px monospace";
    ctx.textAlign = "center";
    ctx.fillText("FIREWALL", x + width / 2, y + 12);

    // Clearance hint under gate
    ctx.fillStyle = "rgba(34, 211, 238, 0.85)";
    ctx.font = "700 8px monospace";
    ctx.fillText("▼ SLIDE", x + width / 2, GROUND_Y - 12);
    ctx.restore();
    return;
  }

  if (entity.kind === "powerup" && entity.powerUp) {
    const meta = POWERUP_META[entity.powerUp];
    const bob = Math.sin((entity.bobPhase ?? 0) + timeSec * 4.2) * 4;
    const cx = entity.x + entity.width / 2;
    const cy = entity.y + entity.height / 2 + bob;
    const r = entity.width / 2 + 1;

    ctx.save();
    ctx.shadowColor = meta.color;
    ctx.shadowBlur = 16;

    // Outer hex capsule
    ctx.fillStyle = COLORS.panel;
    ctx.strokeStyle = meta.color;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i - Math.PI / 6;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner icon text
    ctx.shadowBlur = 0;
    ctx.fillStyle = meta.color;
    ctx.font = "800 10px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const glyph =
      entity.powerUp === "essayai"
        ? "2X"
        : entity.powerUp === "nexusdesk"
          ? "SH"
          : entity.powerUp === "apix"
            ? "TB"
            : "MG";
    ctx.fillText(glyph, cx, cy + 0.5);

    // Floating project badge
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "rgba(9, 4, 20, 0.88)";
    drawRoundedRect(ctx, cx - 32, cy - r - 18, 64, 14, 4);
    ctx.fill();
    ctx.strokeStyle = meta.color;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = COLORS.text;
    ctx.font = "700 8px monospace";
    ctx.fillText(meta.label.toUpperCase(), cx, cy - r - 8);
    ctx.restore();
  }
}

function drawRunner(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  timeSec: number,
): void {
  const { runner } = state;
  const isSliding = runner.isSliding;
  const h = isSliding ? runner.slidingHeight : runner.standingHeight;
  const w = runner.width;
  const rx = runner.x;
  const ry = runner.y - h;

  ctx.save();

  // Blink gently during brief post-shield invulnerability
  if (state.invulnTimerSec > 0 && Math.floor(timeSec * 18) % 2 === 0) {
    ctx.globalAlpha = 0.55;
  }

  // MahaSetu Magnet aura rings
  if (state.magnetTimerSec > 0) {
    const pulse = (timeSec * 2) % 1;
    ctx.strokeStyle = `rgba(34, 211, 238, ${(1 - pulse) * 0.55})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(rx + w / 2, ry + h / 2, 24 + pulse * 24, 0, Math.PI * 2);
    ctx.stroke();
  }

  // APIx Turbo cone
  if (state.turboTimerSec > 0) {
    ctx.save();
    ctx.shadowColor = COLORS.violet;
    ctx.shadowBlur = 18;
    ctx.strokeStyle = COLORS.violet;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(rx + w + 18, ry + h * 0.5);
    ctx.lineTo(rx - 14, ry - 4);
    ctx.lineTo(rx - 14, ry + h + 4);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  // NexusDesk Shield ring
  if (state.shieldCharges > 0) {
    ctx.save();
    ctx.shadowColor = COLORS.amber;
    ctx.shadowBlur = 14;
    ctx.strokeStyle = COLORS.amber;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(rx + w / 2, ry + h / 2, w * 0.92, h * 0.68, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Speed trail streaks
  ctx.fillStyle = "rgba(236, 72, 153, 0.72)";
  drawRoundedRect(ctx, rx - 20, ry + h * 0.35, 16, 4, 2);
  ctx.fill();
  ctx.fillStyle = "rgba(34, 211, 238, 0.62)";
  drawRoundedRect(ctx, rx - 30, ry + h * 0.52, 20, 3, 1.5);
  ctx.fill();

  if (isSliding) {
    // Sleek cyber-slide silhouette
    ctx.shadowColor = COLORS.cyan;
    ctx.shadowBlur = 10;

    // Body tilted low
    ctx.fillStyle = COLORS.magenta;
    drawRoundedRect(ctx, rx, ry + 4, w + 8, 15, 4);
    ctx.fill();

    // Helmet + cyan visor
    ctx.fillStyle = COLORS.amber;
    drawRoundedRect(ctx, rx + w - 10, ry, 16, 12, 4);
    ctx.fill();
    ctx.fillStyle = COLORS.cyan;
    drawRoundedRect(ctx, rx + w - 2, ry + 3, 8, 4, 2);
    ctx.fill();

    // Hover skid spark bar
    ctx.fillStyle = COLORS.cyan;
    drawRoundedRect(ctx, rx - 2, runner.y - 5, w + 4, 4, 2);
    ctx.fill();
  } else {
    // Upright running / jumping cyber-runner matching skillnest05 sprite
    const stride =
      runner.y < state.groundY ? 0.5 : Math.sin(runner.runCycle * 2.2);
    const bob = runner.y < state.groundY ? 0 : Math.abs(Math.cos(runner.runCycle * 2.2)) * -2;

    // Legs
    const leg1Y = ry + 38 + bob;
    const leg1X = rx + 8 + stride * 7;
    const leg2X = rx + 20 - stride * 7;

    ctx.fillStyle = COLORS.cyan;
    drawRoundedRect(ctx, leg1X, leg1Y, 7, 15, 2);
    ctx.fill();
    ctx.fillStyle = COLORS.amber;
    drawRoundedRect(ctx, leg2X, leg1Y, 7, 15, 2);
    ctx.fill();

    // Torso jacket
    ctx.fillStyle = COLORS.magenta;
    drawRoundedRect(ctx, rx + 4, ry + 18 + bob, 26, 22, 4);
    ctx.fill();

    // Violet energy core
    ctx.fillStyle = COLORS.violet;
    drawRoundedRect(ctx, rx + 11, ry + 22 + bob, 12, 10, 2);
    ctx.fill();

    // Helmet + glowing cyan visor
    ctx.shadowColor = COLORS.amber;
    ctx.shadowBlur = 8;
    ctx.fillStyle = COLORS.amber;
    drawRoundedRect(ctx, rx + 7, ry + bob, 22, 18, 5);
    ctx.fill();

    ctx.shadowColor = COLORS.cyan;
    ctx.shadowBlur = 10;
    ctx.fillStyle = COLORS.cyan;
    drawRoundedRect(ctx, rx + 18, ry + 5 + bob, 11, 6, 2);
    ctx.fill();
  }

  // EssayAI 2x badge floating over runner
  if (state.multiplierTimerSec > 0) {
    ctx.shadowBlur = 0;
    ctx.fillStyle = COLORS.magenta;
    ctx.font = "800 11px monospace";
    ctx.textAlign = "center";
    ctx.fillText("2X", rx + w / 2, ry - 8);
  }

  ctx.restore();
}

function drawActiveBuffBar(
  ctx: CanvasRenderingContext2D,
  state: GameState,
): void {
  const pills: Array<{ text: string; color: string }> = [];
  if (state.multiplierTimerSec > 0) {
    pills.push({
      text: `ESSAYAI 2X · ${state.multiplierTimerSec.toFixed(1)}s`,
      color: COLORS.magenta,
    });
  }
  if (state.shieldCharges > 0) {
    pills.push({ text: "NEXUSDESK SHIELD", color: COLORS.amber });
  }
  if (state.turboTimerSec > 0) {
    pills.push({
      text: `APIX TURBO · ${state.turboTimerSec.toFixed(1)}s`,
      color: COLORS.violet,
    });
  }
  if (state.magnetTimerSec > 0) {
    pills.push({
      text: `MAHASETU MAGNET · ${state.magnetTimerSec.toFixed(1)}s`,
      color: COLORS.cyan,
    });
  }

  let px = 16;
  const py = 14;
  for (const pill of pills) {
    ctx.font = "700 10.5px monospace";
    const textW = ctx.measureText(pill.text).width;
    const boxW = textW + 18;
    ctx.fillStyle = "rgba(9, 4, 20, 0.84)";
    drawRoundedRect(ctx, px, py, boxW, 22, 6);
    ctx.fill();
    ctx.strokeStyle = pill.color;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.fillStyle = pill.color;
    ctx.textAlign = "left";
    ctx.fillText(pill.text, px + 9, py + 15);
    px += boxW + 8;
  }

  // Combo decay gauge top-right inside canvas
  if (state.combo > 1 && state.comboTimerSec > 0) {
    const ratio = Math.max(0, Math.min(1, state.comboTimerSec / 4.5));
    const barW = 112;
    const bx = WORLD_WIDTH - barW - 18;
    const by = 16;

    ctx.fillStyle = "rgba(9, 4, 20, 0.8)";
    drawRoundedRect(ctx, bx, by, barW, 18, 5);
    ctx.fill();
    ctx.strokeStyle = COLORS.cyan;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = COLORS.cyan;
    drawRoundedRect(ctx, bx + 3, by + 3, (barW - 6) * ratio, 12, 3);
    ctx.fill();

    ctx.fillStyle = COLORS.text;
    ctx.font = "800 9.5px monospace";
    ctx.textAlign = "center";
    ctx.fillText(`COMBO x${state.combo}`, bx + barW / 2, by + 12.5);
  }
}

export function CommitRunnerCanvas({
  cabinetStatus,
  runSeed,
  onStartRun,
  onHudUpdate,
  onGameOver,
}: CommitRunnerCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<GameState>(
    createInitialGameState({
      seed: runSeed,
      phase: cabinetStatus === "playing" ? "playing" : "ready",
    }),
  );
  const particlesRef = useRef<Particle[]>([]);
  const floatingTextsRef = useRef<FloatingText[]>([]);
  const shakeRef = useRef<number>(0);

  const jumpQueuedRef = useRef<boolean>(false);
  const slideKeyRef = useRef<boolean>(false);
  const slideButtonRef = useRef<boolean>(false);
  const slideSwipeTimerRef = useRef<number>(0);
  const touchStartYRef = useRef<number | null>(null);
  const touchSwipedRef = useRef<boolean>(false);
  const lastTouchAtRef = useRef<number>(0);
  const gameOverNotifiedRef = useRef<boolean>(false);
  const lastHudEmitRef = useRef<number>(0);

  const onStartRunRef = useRef(onStartRun);
  const onHudUpdateRef = useRef(onHudUpdate);
  const onGameOverRef = useRef(onGameOver);
  onStartRunRef.current = onStartRun;
  onHudUpdateRef.current = onHudUpdate;
  onGameOverRef.current = onGameOver;

  // Reset engine whenever a new run starts
  useEffect(() => {
    if (cabinetStatus === "playing") {
      const fresh = createInitialGameState({ seed: runSeed, phase: "playing" });
      stateRef.current = fresh;
      particlesRef.current = [];
      floatingTextsRef.current = [];
      shakeRef.current = 0;
      jumpQueuedRef.current = false;
      slideKeyRef.current = false;
      slideButtonRef.current = false;
      slideSwipeTimerRef.current = 0;
      gameOverNotifiedRef.current = false;
      onHudUpdateRef.current(toHudSnapshot(fresh));
    } else if (cabinetStatus === "ready") {
      const attract = createInitialGameState({ seed: runSeed, phase: "ready" });
      stateRef.current = attract;
      particlesRef.current = [];
      floatingTextsRef.current = [];
      shakeRef.current = 0;
      gameOverNotifiedRef.current = false;
      onHudUpdateRef.current(toHudSnapshot(attract));
    }
  }, [cabinetStatus, runSeed]);

  const triggerJump = useCallback(() => {
    unlockAudio();
    if (cabinetStatus === "ready") {
      onStartRunRef.current();
      return;
    }
    if (cabinetStatus === "playing") {
      slideSwipeTimerRef.current = 0;
      jumpQueuedRef.current = true;
    }
  }, [cabinetStatus]);

  // Keyboard controls
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (isTextInputTarget(e.target)) {
        return;
      }

      const isJumpKey =
        e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW";
      const isSlideKey = e.code === "ArrowDown" || e.code === "KeyS";

      if (cabinetStatus === "ready" && isJumpKey) {
        e.preventDefault();
        if (!e.repeat) {
          unlockAudio();
          onStartRunRef.current();
        }
        return;
      }

      if (cabinetStatus !== "playing") {
        return;
      }

      if (isJumpKey) {
        e.preventDefault();
        if (!e.repeat) {
          unlockAudio();
          slideSwipeTimerRef.current = 0;
          jumpQueuedRef.current = true;
        }
      } else if (isSlideKey) {
        e.preventDefault();
        unlockAudio();
        slideKeyRef.current = true;
        if (!e.repeat) {
          slideSwipeTimerRef.current = Math.max(slideSwipeTimerRef.current, 0.1);
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === "ArrowDown" || e.code === "KeyS") {
        slideKeyRef.current = false;
      }
    };

    const handleBlur = () => {
      slideKeyRef.current = false;
      slideButtonRef.current = false;
      slideSwipeTimerRef.current = 0;
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
    };
  }, [cabinetStatus]);

  // High-DPI ResizeObserver + 60fps requestAnimationFrame loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    const syncCanvasResolution = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(WORLD_WIDTH * dpr);
      canvas.height = Math.round(WORLD_HEIGHT * dpr);
    };
    syncCanvasResolution();

    const resizeObserver = new ResizeObserver(() => {
      syncCanvasResolution();
    });
    resizeObserver.observe(canvas);

    let rafId = 0;
    let lastNow = performance.now();
    let visualTimeSec = 0;

    const handleEventsVisuals = (events: GameEvent[]) => {
      for (const ev of events) {
        if (ev.type === "jump") {
          spawnBurst(
            particlesRef.current,
            ev.x,
            ev.y,
            ev.doubleJump ? COLORS.magenta : COLORS.cyan,
            7,
            0.7,
          );
        } else if (ev.type === "collect") {
          spawnBurst(
            particlesRef.current,
            ev.x,
            ev.y,
            COLORS.emerald,
            10,
            0.9,
          );
          floatingTextsRef.current.push({
            x: ev.x,
            y: ev.y - 8,
            vy: -55,
            text: `+${ev.points}`,
            color: ev.combo >= 5 ? COLORS.amber : COLORS.emerald,
            life: 0.75,
            maxLife: 0.75,
          });
        } else if (ev.type === "powerup") {
          const meta = POWERUP_META[ev.powerUp];
          spawnBurst(particlesRef.current, ev.x, ev.y, meta.color, 16, 1.25);
          floatingTextsRef.current.push({
            x: ev.x,
            y: ev.y - 14,
            vy: -48,
            text: `${meta.label.toUpperCase()} ${meta.short}!`,
            color: meta.color,
            life: 1.05,
            maxLife: 1.05,
          });
        } else if (ev.type === "shieldBreak") {
          const col = ev.powerUp === "apix" ? COLORS.violet : COLORS.amber;
          spawnBurst(particlesRef.current, ev.x, ev.y, col, 18, 1.4);
          shakeRef.current = 8;
          floatingTextsRef.current.push({
            x: ev.x,
            y: ev.y - 12,
            vy: -52,
            text: ev.powerUp === "apix" ? "SMASH!" : "SHIELD SAVED!",
            color: col,
            life: 0.9,
            maxLife: 0.9,
          });
        } else if (ev.type === "crash") {
          spawnBurst(particlesRef.current, ev.x, ev.y, COLORS.danger, 26, 1.6);
          spawnBurst(particlesRef.current, ev.x, ev.y, COLORS.amber, 14, 1.2);
          shakeRef.current = 14;
        }
      }
    };

    const frame = (now: number) => {
      const rawDt = (now - lastNow) / 1000;
      lastNow = now;
      const dtSec = Math.min(Math.max(rawDt, 0), 0.05);
      visualTimeSec += dtSec;

      const cur = stateRef.current;

      if (cur.phase === "ready") {
        // Gentle attract-mode scrolling on the track
        stateRef.current = {
          ...cur,
          distance: cur.distance + 210 * dtSec,
          runner: {
            ...cur.runner,
            runCycle: cur.runner.runCycle + dtSec * 4.6,
          },
        };
      } else if (cur.phase === "playing") {
        if (slideSwipeTimerRef.current > 0) {
          slideSwipeTimerRef.current = Math.max(0, slideSwipeTimerRef.current - dtSec);
        }

        const wantJump = jumpQueuedRef.current;
        jumpQueuedRef.current = false;
        const wantSlide =
          slideKeyRef.current ||
          slideButtonRef.current ||
          slideSwipeTimerRef.current > 0;

        const result = stepGameState(
          cur,
          { jump: wantJump, slide: wantSlide },
          dtSec,
        );
        stateRef.current = result.state;

        if (result.events.length > 0) {
          playEventsSounds(result.events);
          handleEventsVisuals(result.events);
        }

        if (
          result.events.length > 0 ||
          now - lastHudEmitRef.current > 65 ||
          result.state.phase === "gameover"
        ) {
          lastHudEmitRef.current = now;
          onHudUpdateRef.current(toHudSnapshot(result.state));
        }

        if (
          result.state.phase === "gameover" &&
          !gameOverNotifiedRef.current
        ) {
          gameOverNotifiedRef.current = true;
          onGameOverRef.current({
            score: Math.max(0, Math.floor(result.state.score)),
            maxCombo: Math.max(1, result.state.maxCombo),
            commitsCollected: result.state.stats.commitsCollected,
            jumps: result.state.stats.jumps,
            durationMs: Math.round(result.state.elapsedSec * 1000),
          });
        }
      }

      // Advance particles & floating combat text
      const nextParticles: Particle[] = [];
      for (const p of particlesRef.current) {
        const life = p.life - dtSec;
        if (life <= 0) continue;
        nextParticles.push({
          ...p,
          x: p.x + p.vx * dtSec,
          y: p.y + p.vy * dtSec,
          vy: p.vy + 420 * dtSec,
          life,
        });
      }
      particlesRef.current = nextParticles;

      const nextTexts: FloatingText[] = [];
      for (const ft of floatingTextsRef.current) {
        const life = ft.life - dtSec;
        if (life <= 0) continue;
        nextTexts.push({
          ...ft,
          y: ft.y + ft.vy * dtSec,
          life,
        });
      }
      floatingTextsRef.current = nextTexts;

      shakeRef.current = Math.max(0, shakeRef.current - dtSec * 36);

      // Render frame at native devicePixelRatio scale
      const dpr = canvas.width / WORLD_WIDTH;
      ctx.save();
      ctx.scale(dpr, dpr);

      if (shakeRef.current > 0.2) {
        const sx = Math.sin(visualTimeSec * 90) * shakeRef.current;
        const sy = Math.cos(visualTimeSec * 75) * (shakeRef.current * 0.65);
        ctx.translate(sx, sy);
      }

      const renderState = stateRef.current;
      drawSynthBackground(ctx, visualTimeSec, renderState.distance);

      if (renderState.phase !== "ready") {
        for (const entity of renderState.entities) {
          drawEntity(ctx, entity, visualTimeSec);
        }
      }

      drawRunner(ctx, renderState, visualTimeSec);

      // Particles
      for (const p of particlesRef.current) {
        const alpha = Math.max(0, Math.min(1, p.life / p.maxLife));
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      }
      ctx.globalAlpha = 1;

      // Floating score popups
      for (const ft of floatingTextsRef.current) {
        const alpha = Math.max(0, Math.min(1, ft.life / ft.maxLife));
        ctx.globalAlpha = alpha;
        ctx.font = "800 13px monospace";
        ctx.textAlign = "center";
        ctx.fillStyle = ft.color;
        ctx.fillText(ft.text, ft.x, ft.y);
      }
      ctx.globalAlpha = 1;

      if (renderState.phase === "playing") {
        drawActiveBuffBar(ctx, renderState);
      }

      // Subtle CRT scanlines
      ctx.fillStyle = "rgba(0, 0, 0, 0.08)";
      for (let sy = 0; sy < WORLD_HEIGHT; sy += 4) {
        ctx.fillRect(0, sy, WORLD_WIDTH, 1.5);
      }

      ctx.restore();
      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
    };
  }, []);

  // Mobile touch swipe/tap support directly on canvas
  const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    unlockAudio();
    const touch = e.touches[0];
    if (!touch) return;
    touchStartYRef.current = touch.clientY;
    touchSwipedRef.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const startY = touchStartYRef.current;
    const touch = e.touches[0];
    if (startY === null || !touch || cabinetStatus !== "playing") return;
    if (touch.clientY - startY > 26 && !touchSwipedRef.current) {
      touchSwipedRef.current = true;
      slideSwipeTimerRef.current = 0.55;
    }
  };

  const handleTouchEnd = () => {
    lastTouchAtRef.current = Date.now();
    if (!touchSwipedRef.current) {
      triggerJump();
    }
    touchStartYRef.current = null;
    touchSwipedRef.current = false;
  };

  const handleCanvasClick = () => {
    // Skip trailing synthetic click after mobile touch gestures
    if (Date.now() - lastTouchAtRef.current < 600) {
      return;
    }
    if (cabinetStatus === "ready" || cabinetStatus === "playing") {
      triggerJump();
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="relative overflow-hidden rounded-xl border border-[#2d1759] bg-[#090414] shadow-[0_0_30px_rgba(168,85,247,0.18)]">
        <canvas
          ref={canvasRef}
          onClick={handleCanvasClick}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          aria-label="Commit Runner 60FPS Arcade Canvas"
          className="block aspect-[960/420] w-full cursor-pointer touch-none select-none"
        />
      </div>

      {/* Dedicated Mobile / Touch Arcade Controls */}
      <div className="grid grid-cols-2 gap-3 md:hidden">
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            unlockAudio();
            slideButtonRef.current = true;
            slideSwipeTimerRef.current = Math.max(slideSwipeTimerRef.current, 0.1);
          }}
          onPointerUp={() => {
            slideButtonRef.current = false;
          }}
          onPointerCancel={() => {
            slideButtonRef.current = false;
          }}
          onPointerLeave={() => {
            slideButtonRef.current = false;
          }}
          className="touch-none select-none rounded-xl border border-[#22d3ee]/60 bg-[#140928] py-3.5 font-mono text-sm font-bold tracking-wider text-[#22d3ee] active:bg-[#22d3ee]/20"
        >
          ▼ SLIDE / FAST-FALL
        </button>
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            triggerJump();
          }}
          className="touch-none select-none rounded-xl border border-[#ec4899]/70 bg-gradient-to-r from-[#ec4899]/25 to-[#a855f7]/25 py-3.5 font-mono text-sm font-bold tracking-wider text-[#f8fafc] active:from-[#ec4899]/45 active:to-[#a855f7]/45"
        >
          ▲ JUMP (2X)
        </button>
      </div>
    </div>
  );
}
