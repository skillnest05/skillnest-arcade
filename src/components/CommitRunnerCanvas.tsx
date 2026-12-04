"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
  focusMode?: boolean;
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

interface CameraFrame {
  camX: number;
  camY: number;
  viewW: number;
  viewH: number;
}

const COLORS = {
  skyTop: "#07080a",
  skyHorizon: "#10141c",
  floor: "#080a0d",
  surface: "#111419",
  elevated: "#171c24",
  border: "#232a35",
  borderStrong: "#384252",
  signal: "#ff5500",
  commit: "#2ea043",
  commitBright: "#39d353",
  amber: "#e5a00d",
  ice: "#58a6ff",
  danger: "#f85149",
  dangerLight: "#ff7b72",
  ink: "#f0f3f6",
  inkMuted: "#8b949e",
  inkDim: "#48515e",
};

const MONO_FONT = "'IBM Plex Mono', ui-monospace, SFMono-Regular, monospace";

const POWERUP_META: Record<
  PowerUpKind,
  { label: string; short: string; glyph: string; color: string }
> = {
  essayai: {
    label: "EssayAI",
    short: "2× PTS",
    glyph: "2×",
    color: COLORS.ice,
  },
  nexusdesk: {
    label: "NexusDesk",
    short: "SHIELD",
    glyph: "SH",
    color: COLORS.amber,
  },
  apix: {
    label: "APIx",
    short: "TURBO",
    glyph: "TB",
    color: COLORS.commitBright,
  },
  mahasetu: {
    label: "MahaSetu",
    short: "MAGNET",
    glyph: "MG",
    color: COLORS.signal,
  },
};

const SKYLINE_BACK = [
  46, 82, 58, 114, 68, 92, 128, 54, 102, 72, 120, 84, 60, 108, 74, 94,
];
const SKYLINE_FRONT = [
  32, 54, 40, 72, 44, 62, 82, 38, 66, 48, 78, 56, 42, 68, 50, 64,
];
const COMMIT_HASHES = ["a4f9c", "3e81d", "7b02f", "c94a1", "5d17e", "f06b8"];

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

/**
 * Compute uniform-scale world camera framing.
 * Narrow/portrait mobile screens crop lookahead around the runner (x: ~60..690)
 * so sprites and obstacles render ~70% taller instead of collapsing into a thin ribbon.
 */
function computeCameraFrame(cssW: number, cssH: number): CameraFrame {
  const aspect =
    cssW > 0 && cssH > 0 ? cssW / cssH : WORLD_WIDTH / WORLD_HEIGHT;
  const worldAspect = WORLD_WIDTH / WORLD_HEIGHT;

  if (aspect >= worldAspect) {
    const viewH = WORLD_HEIGHT;
    const viewW = WORLD_HEIGHT * aspect;
    return { camX: 0, camY: 0, viewW, viewH };
  }

  const viewW = Math.min(
    WORLD_WIDTH,
    Math.max(600, Math.round(WORLD_HEIGHT * aspect)),
  );
  const viewH = viewW / aspect;
  const camX = Math.round(Math.min(76, (WORLD_WIDTH - viewW) * 0.24));
  const floorPad = Math.min(
    112,
    Math.max(66, (viewH - WORLD_HEIGHT) * 0.14 + 66),
  );
  const camY = Math.round(GROUND_Y + floorPad - viewH);
  return { camX, camY, viewW, viewH };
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
    const speed = (75 + (i % 5) * 40) * speedScale;
    particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 35,
      size: 2.5 + (i % 3) * 1.2,
      color,
      life: 0.42 + (i % 4) * 0.07,
      maxLife: 0.52,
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

function drawTelemetryBackground(
  ctx: CanvasRenderingContext2D,
  cam: CameraFrame,
  distance: number,
): void {
  const xStart = cam.camX - 24;
  const width = cam.viewW + 48;
  const yStart = cam.camY - 24;
  const xEnd = xStart + width;

  // Matte obsidian gradient sky
  const skyGrad = ctx.createLinearGradient(0, yStart, 0, GROUND_Y);
  skyGrad.addColorStop(0, COLORS.skyTop);
  skyGrad.addColorStop(1, COLORS.skyHorizon);
  ctx.fillStyle = skyGrad;
  ctx.fillRect(xStart, yStart, width, GROUND_Y - yStart);

  // Subtle scrolling telemetry dot-crosshair matrix in sky
  const gridGap = 96;
  const skyShift = (distance * 0.08) % gridGap;
  ctx.strokeStyle = "rgba(139, 148, 158, 0.11)";
  ctx.lineWidth = 1;
  const firstGx = Math.floor((xStart - skyShift) / gridGap) * gridGap;
  for (let gx = firstGx; gx <= xEnd + gridGap; gx += gridGap) {
    const px = gx - skyShift + gridGap;
    if (px < xStart || px > xEnd) continue;
    for (let gy = Math.max(24, Math.ceil(yStart / 72) * 72); gy < GROUND_Y - 120; gy += 72) {
      ctx.beginPath();
      ctx.moveTo(px - 3, gy);
      ctx.lineTo(px + 3, gy);
      ctx.moveTo(px, gy - 3);
      ctx.lineTo(px, gy + 3);
      ctx.stroke();
    }
  }

  // Far parallax server/repository blocks
  const backW = 76;
  const backCycle = SKYLINE_BACK.length * backW;
  const backShift = (distance * 0.14) % backCycle;
  const minPass = Math.floor((xStart + backShift) / backCycle);
  const maxPass = Math.ceil((xEnd + backShift) / backCycle);
  for (let pass = minPass; pass <= maxPass; pass++) {
    for (let i = 0; i < SKYLINE_BACK.length; i++) {
      const h = SKYLINE_BACK[i];
      const bx = i * backW - backShift + pass * backCycle;
      if (bx + backW < xStart || bx > xEnd) continue;
      ctx.fillStyle = "#0e1218";
      ctx.fillRect(bx, GROUND_Y - h, backW - 6, h);
      ctx.fillStyle = "#1c232e";
      ctx.fillRect(bx, GROUND_Y - h, backW - 6, 1.5);
    }
  }

  // Front parallax GitHub Contribution Skyline
  const frontW = 68;
  const frontCycle = SKYLINE_FRONT.length * frontW;
  const frontShift = (distance * 0.3) % frontCycle;
  const minFPass = Math.floor((xStart + frontShift) / frontCycle);
  const maxFPass = Math.ceil((xEnd + frontShift) / frontCycle);
  for (let pass = minFPass; pass <= maxFPass; pass++) {
    for (let i = 0; i < SKYLINE_FRONT.length; i++) {
      const h = SKYLINE_FRONT[i];
      const fx = i * frontW - frontShift + pass * frontCycle;
      if (fx + frontW < xStart || fx > xEnd) continue;
      ctx.fillStyle = "#121720";
      ctx.fillRect(fx, GROUND_Y - h, frontW - 8, h);
      ctx.fillStyle = "#26303d";
      ctx.fillRect(fx, GROUND_Y - h, frontW - 8, 1.5);

      for (let row = 10; row < h - 8; row += 12) {
        for (let col = 8; col < frontW - 18; col += 12) {
          const hash = (i * 7 + row + col) % 11;
          if (hash === 0 || hash === 3 || hash === 7) {
            ctx.fillStyle =
              hash === 7
                ? "rgba(57, 211, 83, 0.24)"
                : hash === 3
                  ? "rgba(46, 160, 67, 0.22)"
                  : "rgba(14, 68, 41, 0.45)";
            ctx.fillRect(fx + col, GROUND_Y - h + row, 6, 6);
          }
        }
      }
    }
  }

  // Matte floor track + Git commit timeline ruler
  const floorH = Math.max(WORLD_HEIGHT - GROUND_Y, cam.camY + cam.viewH - GROUND_Y + 24);
  ctx.fillStyle = COLORS.floor;
  ctx.fillRect(xStart, GROUND_Y, width, floorH);

  // Crisp rail line
  ctx.fillStyle = "#202733";
  ctx.fillRect(xStart, GROUND_Y + 2, width, 2);
  ctx.fillStyle = "#d0d7de";
  ctx.fillRect(xStart, GROUND_Y, width, 2);

  // Vernier tick marks + scrolling commit hashes under baseline
  const tickStep = 140;
  const minorStep = 28;
  const minorOffset = distance % minorStep;
  const firstMinor = Math.floor(xStart / minorStep) * minorStep;
  ctx.fillStyle = "#222934";
  for (let gx = firstMinor; gx <= xEnd + minorStep; gx += minorStep) {
    const px = gx - minorOffset;
    ctx.fillRect(px, GROUND_Y + 4, 1, 5);
  }

  const firstMajorIdx = Math.floor((xStart + distance) / tickStep) - 1;
  const lastMajorIdx = Math.ceil((xEnd + distance) / tickStep) + 1;
  ctx.font = `500 9.5px ${MONO_FONT}`;
  ctx.textAlign = "left";
  for (let idx = firstMajorIdx; idx <= lastMajorIdx; idx++) {
    const px = idx * tickStep - distance;
    if (px < xStart - 40 || px > xEnd + 20) continue;
    ctx.fillStyle = "#48515e";
    ctx.fillRect(px, GROUND_Y + 4, 1.5, 11);

    const hash = COMMIT_HASHES[((idx % COMMIT_HASHES.length) + COMMIT_HASHES.length) % COMMIT_HASHES.length];
    ctx.fillStyle = "#48515e";
    ctx.fillText(hash, px + 6, GROUND_Y + 22);
  }
}

function drawEntity(
  ctx: CanvasRenderingContext2D,
  entity: GameEntity,
  timeSec: number,
  topY: number,
): void {
  if (entity.kind === "commit") {
    const bob = Math.sin((entity.bobPhase ?? 0) + timeSec * 4) * 3;
    const cx = entity.x + entity.width / 2;
    const cy = entity.y + entity.height / 2 + bob;
    const r = entity.width / 2;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.sin(timeSec * 2.2 + (entity.bobPhase ?? 0)) * 0.1);

    // GitHub commit diamond node
    ctx.fillStyle = COLORS.commit;
    ctx.strokeStyle = COLORS.commitBright;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(r, 0);
    ctx.lineTo(0, r);
    ctx.lineTo(-r, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner bright commit tile core
    ctx.fillStyle = "#d2fedb";
    ctx.fillRect(-3.5, -3.5, 7, 7);
    ctx.restore();
    return;
  }

  if (entity.kind === "merge_conflict") {
    const { x, y, width, height } = entity;
    ctx.save();

    // Sharp crimson hazard spikes anchored firmly on the floor rail
    ctx.fillStyle = COLORS.danger;
    ctx.strokeStyle = COLORS.dangerLight;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y + height);
    ctx.lineTo(x + width * 0.22, y + 7);
    ctx.lineTo(x + width * 0.38, y + height * 0.56);
    ctx.lineTo(x + width * 0.54, y);
    ctx.lineTo(x + width * 0.72, y + height * 0.54);
    ctx.lineTo(x + width * 0.88, y + 9);
    ctx.lineTo(x + width, y + height);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Compact tag directly above spikes
    ctx.fillStyle = COLORS.skyTop;
    drawRoundedRect(ctx, x - 16, y - 19, width + 32, 14, 3);
    ctx.fill();
    ctx.strokeStyle = COLORS.danger;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = COLORS.dangerLight;
    ctx.font = `700 8.5px ${MONO_FONT}`;
    ctx.textAlign = "center";
    ctx.fillText("CONFLICT ▲", x + width / 2, y - 9);
    ctx.restore();
    return;
  }

  if (entity.kind === "firewall") {
    const { x, y, width, height } = entity;
    ctx.save();

    // Overhead suspension struts so tunnel gap beneath reads at a glance
    ctx.strokeStyle = "#26303d";
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(x + 10, Math.min(topY, 0));
    ctx.lineTo(x + 10, y);
    ctx.moveTo(x + width - 10, Math.min(topY, 0));
    ctx.lineTo(x + width - 10, y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Industrial shutter casing
    ctx.fillStyle = COLORS.surface;
    ctx.strokeStyle = COLORS.amber;
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, x, y, width, height, 4);
    ctx.fill();
    ctx.stroke();

    // Caution amber header strip
    ctx.fillStyle = COLORS.amber;
    ctx.fillRect(x + 2, y + 2, width - 4, 14);

    ctx.fillStyle = COLORS.skyTop;
    ctx.font = `700 8.5px ${MONO_FONT}`;
    ctx.textAlign = "center";
    ctx.fillText("FIREWALL", x + width / 2, y + 12);

    // Pulsing barrier beams inside shutter
    const pulse = 0.65 + 0.35 * Math.sin(timeSec * 11);
    ctx.strokeStyle = `rgba(248, 81, 73, ${pulse.toFixed(2)})`;
    ctx.lineWidth = 2.6;
    for (let ly = y + 22; ly <= y + height - 18; ly += 10) {
      ctx.beginPath();
      ctx.moveTo(x + 5, ly);
      ctx.lineTo(x + width - 5, ly);
      ctx.stroke();
    }

    // Crisp bottom lip cue on the shutter itself so commits underneath never occlude it
    ctx.fillStyle = COLORS.skyTop;
    ctx.fillRect(x + 2, y + height - 15, width - 4, 13);
    ctx.fillStyle = COLORS.ice;
    ctx.font = `700 8.5px ${MONO_FONT}`;
    ctx.fillText("▼ SLIDE", x + width / 2, y + height - 5.5);
    ctx.restore();
    return;
  }

  if (entity.kind === "powerup" && entity.powerUp) {
    const meta = POWERUP_META[entity.powerUp];
    const bob = Math.sin((entity.bobPhase ?? 0) + timeSec * 4) * 3.5;
    const cx = entity.x + entity.width / 2;
    const cy = entity.y + entity.height / 2 + bob;
    const r = entity.width / 2 + 1;

    ctx.save();

    // Chamfered hardware chip body
    ctx.fillStyle = COLORS.surface;
    ctx.strokeStyle = meta.color;
    ctx.lineWidth = 2.2;
    drawRoundedRect(ctx, cx - r, cy - r, r * 2, r * 2, 5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = meta.color;
    ctx.font = `700 10px ${MONO_FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(meta.glyph, cx, cy + 0.5);

    // Minimal label pill
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = COLORS.skyTop;
    drawRoundedRect(ctx, cx - 30, cy - r - 17, 60, 13, 3);
    ctx.fill();
    ctx.strokeStyle = meta.color;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = COLORS.ink;
    ctx.font = `700 7.5px ${MONO_FONT}`;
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

  if (state.invulnTimerSec > 0 && Math.floor(timeSec * 18) % 2 === 0) {
    ctx.globalAlpha = 0.55;
  }

  // MahaSetu Magnet thin vector orbit
  if (state.magnetTimerSec > 0) {
    const pulse = (timeSec * 1.9) % 1;
    ctx.strokeStyle = `rgba(255, 85, 0, ${(1 - pulse) * 0.65})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(rx + w / 2, ry + h / 2, 24 + pulse * 24, 0, Math.PI * 2);
    ctx.stroke();
  }

  // APIx Turbo delta wake
  if (state.turboTimerSec > 0) {
    ctx.strokeStyle = COLORS.commitBright;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(rx + w + 16, ry + h * 0.5);
    ctx.lineTo(rx - 14, ry - 4);
    ctx.lineTo(rx - 14, ry + h + 4);
    ctx.closePath();
    ctx.stroke();
  }

  // NexusDesk Shield cage
  if (state.shieldCharges > 0) {
    ctx.strokeStyle = COLORS.amber;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(rx + w / 2, ry + h / 2, w * 0.9, h * 0.66, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Crisp velocity ticks behind runner
  ctx.fillStyle = "rgba(255, 85, 0, 0.72)";
  ctx.fillRect(rx - 18, ry + h * 0.36, 12, 2.5);
  ctx.fillStyle = "rgba(240, 243, 246, 0.35)";
  ctx.fillRect(rx - 26, ry + h * 0.54, 16, 2);

  if (isSliding) {
    // Low-profile hardware slide stance
    ctx.fillStyle = COLORS.ink;
    ctx.strokeStyle = "#26303d";
    ctx.lineWidth = 1.2;
    drawRoundedRect(ctx, rx, ry + 5, w + 8, 14, 4);
    ctx.fill();
    ctx.stroke();

    // Signal orange stripe & helmet
    ctx.fillStyle = COLORS.signal;
    drawRoundedRect(ctx, rx + 2, ry + 10, w - 4, 4, 1);
    ctx.fill();

    ctx.fillStyle = COLORS.ink;
    drawRoundedRect(ctx, rx + w - 9, ry, 15, 12, 4);
    ctx.fill();
    ctx.fillStyle = COLORS.signal;
    drawRoundedRect(ctx, rx + w - 1, ry + 3, 7, 4, 1.5);
    ctx.fill();

    // Friction rail bar
    ctx.fillStyle = COLORS.amber;
    ctx.fillRect(rx - 2, runner.y - 4, w + 2, 3);
  } else {
    const airborne = runner.y < state.groundY;
    const stride = airborne ? 0.55 : Math.sin(runner.runCycle * 2.2);
    const bob = airborne ? 0 : Math.abs(Math.cos(runner.runCycle * 2.2)) * -2;

    // Articulated legs
    const leg1Y = ry + 38 + bob;
    const leg1X = rx + 8 + stride * 7;
    const leg2X = rx + 20 - stride * 7;

    ctx.fillStyle = "#8b949e";
    drawRoundedRect(ctx, leg2X, leg1Y, 7, 15, 2);
    ctx.fill();
    ctx.fillStyle = COLORS.ink;
    drawRoundedRect(ctx, leg1X, leg1Y, 7, 15, 2);
    ctx.fill();

    // Chassis torso (high-contrast matte off-white + signal orange accent)
    ctx.fillStyle = COLORS.ink;
    drawRoundedRect(ctx, rx + 4, ry + 18 + bob, 26, 21, 4);
    ctx.fill();

    ctx.fillStyle = COLORS.signal;
    drawRoundedRect(ctx, rx + 9, ry + 23 + bob, 14, 9, 2);
    ctx.fill();

    // Helmet + signal visor
    ctx.fillStyle = "#e6edf3";
    drawRoundedRect(ctx, rx + 7, ry + bob, 22, 17, 5);
    ctx.fill();

    ctx.fillStyle = COLORS.signal;
    drawRoundedRect(ctx, rx + 18, ry + 5 + bob, 11, 5.5, 2);
    ctx.fill();
  }

  if (state.multiplierTimerSec > 0) {
    ctx.fillStyle = COLORS.ice;
    ctx.font = `700 10.5px ${MONO_FONT}`;
    ctx.textAlign = "center";
    ctx.fillText("2×", rx + w / 2, ry - 7);
  }

  ctx.restore();
}

function drawActiveBuffBar(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  cssW: number,
): void {
  const pills: Array<{ text: string; color: string }> = [];
  if (state.multiplierTimerSec > 0) {
    pills.push({
      text: `2× ${state.multiplierTimerSec.toFixed(1)}s`,
      color: COLORS.ice,
    });
  }
  if (state.shieldCharges > 0) {
    pills.push({ text: "SHIELD", color: COLORS.amber });
  }
  if (state.turboTimerSec > 0) {
    pills.push({
      text: `TURBO ${state.turboTimerSec.toFixed(1)}s`,
      color: COLORS.commitBright,
    });
  }
  if (state.magnetTimerSec > 0) {
    pills.push({
      text: `MAGNET ${state.magnetTimerSec.toFixed(1)}s`,
      color: COLORS.signal,
    });
  }

  let px = 12;
  const py = 12;
  const compact = cssW < 520;
  for (const pill of pills) {
    ctx.font = `700 ${compact ? 10 : 10.5}px ${MONO_FONT}`;
    const textW = ctx.measureText(pill.text).width;
    const boxW = textW + 14;
    if (px + boxW > cssW - 125) break;

    ctx.fillStyle = "rgba(7, 8, 10, 0.88)";
    drawRoundedRect(ctx, px, py, boxW, 21, 4);
    ctx.fill();
    ctx.strokeStyle = pill.color;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = pill.color;
    ctx.textAlign = "left";
    ctx.fillText(pill.text, px + 7, py + 14);
    px += boxW + 6;
  }

  // Combo decay gauge top-right in crisp screen coordinates
  if (state.combo > 1 && state.comboTimerSec > 0) {
    const ratio = Math.max(0, Math.min(1, state.comboTimerSec / 4.5));
    const barW = compact ? 98 : 118;
    const bx = cssW - barW - 12;
    const by = 12;

    ctx.fillStyle = "rgba(7, 8, 10, 0.88)";
    drawRoundedRect(ctx, bx, by, barW, 20, 4);
    ctx.fill();
    ctx.strokeStyle = COLORS.borderStrong;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = COLORS.signal;
    drawRoundedRect(ctx, bx + 2.5, by + 2.5, (barW - 5) * ratio, 15, 2.5);
    ctx.fill();

    ctx.fillStyle = COLORS.ink;
    ctx.strokeStyle = "rgba(7, 8, 10, 0.9)";
    ctx.lineWidth = 2.5;
    ctx.font = `700 9.5px ${MONO_FONT}`;
    ctx.textAlign = "center";
    ctx.strokeText(`COMBO ×${state.combo}`, bx + barW / 2, by + 13.5);
    ctx.fillText(`COMBO ×${state.combo}`, bx + barW / 2, by + 13.5);
  }
}

export function CommitRunnerCanvas({
  cabinetStatus,
  runSeed,
  focusMode = false,
  onStartRun,
  onHudUpdate,
  onGameOver,
}: CommitRunnerCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cssSizeRef = useRef<{ width: number; height: number; dpr: number }>({
    width: WORLD_WIDTH,
    height: WORLD_HEIGHT,
    dpr: 1,
  });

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
  const slidePointersRef = useRef<Set<number>>(new Set());
  const jumpPointersRef = useRef<Set<number>>(new Set());
  const touchStartYRef = useRef<number | null>(null);
  const touchSwipedRef = useRef<boolean>(false);
  const lastTouchAtRef = useRef<number>(0);
  const gameOverNotifiedRef = useRef<boolean>(false);
  const lastHudEmitRef = useRef<number>(0);

  const [slidePadActive, setSlidePadActive] = useState(false);
  const [jumpPadActive, setJumpPadActive] = useState(false);

  const onStartRunRef = useRef(onStartRun);
  const onHudUpdateRef = useRef(onHudUpdate);
  const onGameOverRef = useRef(onGameOver);
  onStartRunRef.current = onStartRun;
  onHudUpdateRef.current = onHudUpdate;
  onGameOverRef.current = onGameOver;

  useEffect(() => {
    slidePointersRef.current.clear();
    jumpPointersRef.current.clear();
    slideButtonRef.current = false;
    setSlidePadActive(false);
    setJumpPadActive(false);

    if (cabinetStatus === "playing") {
      const fresh = createInitialGameState({ seed: runSeed, phase: "playing" });
      stateRef.current = fresh;
      particlesRef.current = [];
      floatingTextsRef.current = [];
      shakeRef.current = 0;
      jumpQueuedRef.current = false;
      slideKeyRef.current = false;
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
      slidePointersRef.current.clear();
      jumpPointersRef.current.clear();
      setSlidePadActive(false);
      setJumpPadActive(false);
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
      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(1, rect.width || canvas.clientWidth || WORLD_WIDTH);
      const cssH = Math.max(1, rect.height || canvas.clientHeight || WORLD_HEIGHT);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);

      cssSizeRef.current = { width: cssW, height: cssH, dpr };
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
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
            ev.doubleJump ? COLORS.signal : COLORS.ink,
            6,
            0.7,
          );
        } else if (ev.type === "collect") {
          spawnBurst(
            particlesRef.current,
            ev.x,
            ev.y,
            COLORS.commitBright,
            9,
            0.85,
          );
          floatingTextsRef.current.push({
            x: ev.x,
            y: ev.y - 8,
            vy: -55,
            text: `+${ev.points}`,
            color: ev.combo >= 5 ? COLORS.amber : COLORS.commitBright,
            life: 0.72,
            maxLife: 0.72,
          });
        } else if (ev.type === "powerup") {
          const meta = POWERUP_META[ev.powerUp];
          spawnBurst(particlesRef.current, ev.x, ev.y, meta.color, 14, 1.2);
          floatingTextsRef.current.push({
            x: ev.x,
            y: ev.y - 14,
            vy: -48,
            text: `${meta.label.toUpperCase()} ${meta.short}`,
            color: meta.color,
            life: 1.0,
            maxLife: 1.0,
          });
        } else if (ev.type === "shieldBreak") {
          const col =
            ev.powerUp === "apix" ? COLORS.commitBright : COLORS.amber;
          spawnBurst(particlesRef.current, ev.x, ev.y, col, 16, 1.35);
          shakeRef.current = 7;
          floatingTextsRef.current.push({
            x: ev.x,
            y: ev.y - 12,
            vy: -52,
            text: ev.powerUp === "apix" ? "SMASHED" : "SHIELD SAVED",
            color: col,
            life: 0.85,
            maxLife: 0.85,
          });
        } else if (ev.type === "crash") {
          spawnBurst(particlesRef.current, ev.x, ev.y, COLORS.danger, 24, 1.55);
          spawnBurst(particlesRef.current, ev.x, ev.y, COLORS.signal, 12, 1.1);
          shakeRef.current = 12;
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
        stateRef.current = {
          ...cur,
          distance: cur.distance + 200 * dtSec,
          runner: {
            ...cur.runner,
            runCycle: cur.runner.runCycle + dtSec * 4.5,
          },
        };
      } else if (cur.phase === "playing") {
        if (slideSwipeTimerRef.current > 0) {
          slideSwipeTimerRef.current = Math.max(
            0,
            slideSwipeTimerRef.current - dtSec,
          );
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

      // Advance particles & floating text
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

      // Camera transform matched to physical canvas dimensions
      const { width: cssW, height: cssH, dpr } = cssSizeRef.current;
      const cam = computeCameraFrame(cssW, cssH);
      const worldScale = canvas.width / cam.viewW;

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      ctx.save();
      ctx.scale(worldScale, worldScale);
      ctx.translate(-cam.camX, -cam.camY);

      if (shakeRef.current > 0.2) {
        const sx = Math.sin(visualTimeSec * 90) * shakeRef.current;
        const sy = Math.cos(visualTimeSec * 75) * (shakeRef.current * 0.65);
        ctx.translate(sx, sy);
      }

      const renderState = stateRef.current;
      drawTelemetryBackground(ctx, cam, renderState.distance);

      if (renderState.phase !== "ready") {
        for (const entity of renderState.entities) {
          drawEntity(ctx, entity, visualTimeSec, cam.camY);
        }
      }

      drawRunner(ctx, renderState, visualTimeSec);

      for (const p of particlesRef.current) {
        const alpha = Math.max(0, Math.min(1, p.life / p.maxLife));
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      }
      ctx.globalAlpha = 1;

      for (const ft of floatingTextsRef.current) {
        const alpha = Math.max(0, Math.min(1, ft.life / ft.maxLife));
        ctx.globalAlpha = alpha;
        ctx.font = `700 13px ${MONO_FONT}`;
        ctx.textAlign = "center";
        ctx.fillStyle = ft.color;
        ctx.fillText(ft.text, ft.x, ft.y);
      }
      ctx.globalAlpha = 1;

      ctx.restore();

      // Screen-space HUD bars (crisp across all phone & desktop sizes)
      if (renderState.phase === "playing") {
        ctx.save();
        ctx.scale(dpr, dpr);
        drawActiveBuffBar(ctx, renderState, cssW);
        ctx.restore();
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
    };
  }, []);

  // Direct canvas touch support (swipe down = slide, tap = jump)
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
    if (touch.clientY - startY > 22 && !touchSwipedRef.current) {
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
    if (Date.now() - lastTouchAtRef.current < 600) {
      return;
    }
    if (cabinetStatus === "ready" || cabinetStatus === "playing") {
      triggerJump();
    }
  };

  // Multi-touch safe pointer handlers with capture for thumb pads
  const handleSlideDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    unlockAudio();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer environments without pointerId capture.
    }
    slidePointersRef.current.add(e.pointerId);
    slideButtonRef.current = true;
    slideSwipeTimerRef.current = Math.max(slideSwipeTimerRef.current, 0.1);
    setSlidePadActive(true);
  };

  const handleSlideRelease = (e: React.PointerEvent<HTMLButtonElement>) => {
    slidePointersRef.current.delete(e.pointerId);
    if (slidePointersRef.current.size === 0) {
      slideButtonRef.current = false;
      setSlidePadActive(false);
    }
  };

  const handleJumpDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer environments.
    }
    jumpPointersRef.current.add(e.pointerId);
    setJumpPadActive(true);
    triggerJump();
  };

  const handleJumpRelease = (e: React.PointerEvent<HTMLButtonElement>) => {
    jumpPointersRef.current.delete(e.pointerId);
    if (jumpPointersRef.current.size === 0) {
      setJumpPadActive(false);
    }
  };

  const stageHeightClass = focusMode
    ? "flex-1 min-h-[160px]"
    : "h-[min(45dvh,320px)] min-h-[260px] md:h-auto md:aspect-[960/420]";

  return (
    <div className={focusMode ? "flex min-h-0 flex-1 flex-col" : "flex flex-col"}>
      <div className={`relative w-full overflow-hidden bg-[var(--bg-well)] ${stageHeightClass}`}>
        <canvas
          ref={canvasRef}
          onClick={handleCanvasClick}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onContextMenu={(e) => e.preventDefault()}
          aria-label="Commit Runner 60FPS Canvas"
          className="touch-pad block h-full w-full cursor-pointer"
        />
      </div>

      {/* Tactile Split Thumb Deck (mobile always; touch deck in Focus mode) */}
      <div
        className={`mt-auto grid grid-cols-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] ${
          focusMode ? "shrink-0 pb-[env(safe-area-inset-bottom)] lg:hidden" : "md:hidden"
        }`}
      >
        <button
          type="button"
          onPointerDown={handleSlideDown}
          onPointerUp={handleSlideRelease}
          onPointerCancel={handleSlideRelease}
          onLostPointerCapture={handleSlideRelease}
          onContextMenu={(e) => e.preventDefault()}
          data-active={slidePadActive}
          className={`touch-pad flex flex-col items-center justify-center gap-1 border-r border-[var(--border-subtle)] px-3 py-3 text-left transition-transform duration-75 [@media(max-height:500px)]:min-h-[64px] [@media(max-height:500px)]:py-1.5 ${
            focusMode ? "min-h-[112px] sm:min-h-[96px]" : "min-h-[88px]"
          } ${
            slidePadActive
              ? "translate-y-[2px] bg-[#1b2230] text-[var(--accent-ice)]"
              : "bg-[var(--bg-surface)] text-[var(--ink-primary)]"
          }`}
        >
          <span className="flex items-center gap-2 font-mono text-sm font-bold tracking-wider">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded border border-[var(--border-strong)] bg-[var(--bg-well)] text-xs text-[var(--accent-ice)]">
              ↓
            </span>
            SLIDE
          </span>
          <span className="font-mono text-[10px] tracking-wider text-[var(--ink-secondary)]">
            HOLD OR TAP
          </span>
        </button>

        <button
          type="button"
          onPointerDown={handleJumpDown}
          onPointerUp={handleJumpRelease}
          onPointerCancel={handleJumpRelease}
          onLostPointerCapture={handleJumpRelease}
          onContextMenu={(e) => e.preventDefault()}
          data-active={jumpPadActive}
          className={`touch-pad flex flex-col items-center justify-center gap-1 px-3 py-3 transition-transform duration-75 [@media(max-height:500px)]:min-h-[64px] [@media(max-height:500px)]:py-1.5 ${
            focusMode ? "min-h-[112px] sm:min-h-[96px]" : "min-h-[88px]"
          } ${
            jumpPadActive
              ? "translate-y-[2px] bg-[#ff5500]/25 text-white"
              : "bg-[#ff5500]/10 text-[var(--ink-primary)]"
          }`}
        >
          <span className="flex items-center gap-2 font-mono text-sm font-bold tracking-wider">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#ff5500]/60 bg-[#ff5500] text-xs font-bold text-black">
              ↑
            </span>
            {cabinetStatus === "ready" ? "START" : "JUMP"}
          </span>
          <span className="font-mono text-[10px] tracking-wider text-[var(--ink-secondary)]">
            {cabinetStatus === "ready" ? "TAP TO RUN" : "2× MID-AIR"}
          </span>
        </button>
      </div>
    </div>
  );
}
