import type { GameEvent, PowerUpKind } from "@/lib/game-engine";

const MUTE_STORAGE_KEY = "skillnest_arcade_muted";

type AudioContextConstructor = typeof AudioContext;

let sharedCtx: AudioContext | null = null;
let mutedState = false;
let muteHydrated = false;

function getAudioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === "undefined") {
    return null;
  }
  const win = window as Window & {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return (
    win.AudioContext ??
    win.webkitAudioContext ??
    (typeof AudioContext !== "undefined" ? AudioContext : null)
  );
}

function hydrateMutedState(): void {
  if (muteHydrated || typeof window === "undefined") {
    return;
  }
  muteHydrated = true;
  try {
    mutedState = window.localStorage.getItem(MUTE_STORAGE_KEY) === "1";
  } catch {
    mutedState = false;
  }
}

function getOrCreateAudioContext(): AudioContext | null {
  const Ctor = getAudioContextConstructor();
  if (!Ctor) {
    return null;
  }
  if (!sharedCtx) {
    try {
      sharedCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (sharedCtx.state === "suspended") {
    void sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

/**
 * Return whether arcade audio is currently muted.
 */
export function isSoundMuted(): boolean {
  hydrateMutedState();
  return mutedState;
}

/**
 * Persist and update mute state.
 */
export function setSoundMuted(muted: boolean): boolean {
  mutedState = muted;
  muteHydrated = true;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(MUTE_STORAGE_KEY, muted ? "1" : "0");
    } catch {
      // Ignore storage failures in private browsing modes.
    }
  }
  return mutedState;
}

/**
 * Toggle mute state and return the new boolean status.
 */
export function toggleSoundMuted(): boolean {
  return setSoundMuted(!isSoundMuted());
}

/**
 * Resume or initialize Web Audio context inside a user gesture handler.
 */
export function unlockAudio(): void {
  if (isSoundMuted()) {
    return;
  }
  getOrCreateAudioContext();
}

function scheduleTone(
  ctx: AudioContext,
  options: {
    type: OscillatorType;
    startFreq: number;
    endFreq: number;
    startTime: number;
    duration: number;
    gain: number;
  },
): void {
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = options.type;

  const startTime = Math.max(ctx.currentTime, options.startTime);
  const endTime = startTime + options.duration;

  osc.frequency.setValueAtTime(Math.max(20, options.startFreq), startTime);
  osc.frequency.exponentialRampToValueAtTime(
    Math.max(20, options.endFreq),
    endTime,
  );

  amp.gain.setValueAtTime(0.0001, startTime);
  amp.gain.linearRampToValueAtTime(options.gain, startTime + 0.008);
  amp.gain.exponentialRampToValueAtTime(0.0001, endTime);

  osc.connect(amp);
  amp.connect(ctx.destination);

  osc.start(startTime);
  osc.stop(endTime + 0.01);
}

/**
 * Retro arcade jump blip (pitched higher on double jump).
 */
export function playJumpSound(doubleJump = false): void {
  if (isSoundMuted()) return;
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  scheduleTone(ctx, {
    type: "square",
    startFreq: doubleJump ? 340 : 210,
    endFreq: doubleJump ? 760 : 520,
    startTime: now,
    duration: 0.11,
    gain: 0.08,
  });
}

/**
 * Crisp two-note commit pickup chime scaled gently by active combo.
 */
export function playCollectSound(combo = 1): void {
  if (isSoundMuted()) return;
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const semitoneBoost = Math.pow(1.035, Math.min(14, Math.max(0, combo - 1)));
  const root = 660 * semitoneBoost;

  scheduleTone(ctx, {
    type: "triangle",
    startFreq: root,
    endFreq: root * 1.12,
    startTime: now,
    duration: 0.06,
    gain: 0.12,
  });
  scheduleTone(ctx, {
    type: "square",
    startFreq: root * 1.5,
    endFreq: root * 1.55,
    startTime: now + 0.045,
    duration: 0.09,
    gain: 0.07,
  });
}

/**
 * Ascending synth arpeggio for Skillnest project power-ups.
 */
export function playPowerUpSound(powerUp?: PowerUpKind): void {
  if (isSoundMuted()) return;
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;

  const baseFreq =
    powerUp === "apix"
      ? 523.25
      : powerUp === "mahasetu"
        ? 493.88
        : powerUp === "nexusdesk"
          ? 440
          : 587.33;

  const notes = [1, 1.25, 1.5, 2];
  const now = ctx.currentTime;

  notes.forEach((ratio, idx) => {
    scheduleTone(ctx, {
      type: idx % 2 === 0 ? "square" : "triangle",
      startFreq: baseFreq * ratio,
      endFreq: baseFreq * ratio * 1.03,
      startTime: now + idx * 0.045,
      duration: 0.095,
      gain: 0.085,
    });
  });
}

/**
 * Metallic shield absorption / obstacle smash sound.
 */
export function playShieldBreakSound(): void {
  if (isSoundMuted()) return;
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  scheduleTone(ctx, {
    type: "sawtooth",
    startFreq: 520,
    endFreq: 130,
    startTime: now,
    duration: 0.16,
    gain: 0.1,
  });
  scheduleTone(ctx, {
    type: "square",
    startFreq: 740,
    endFreq: 220,
    startTime: now + 0.03,
    duration: 0.14,
    gain: 0.065,
  });
}

/**
 * Classic arcade game-over descending crunch.
 */
export function playCrashSound(): void {
  if (isSoundMuted()) return;
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  scheduleTone(ctx, {
    type: "sawtooth",
    startFreq: 260,
    endFreq: 52,
    startTime: now,
    duration: 0.32,
    gain: 0.13,
  });
  scheduleTone(ctx, {
    type: "square",
    startFreq: 165,
    endFreq: 42,
    startTime: now + 0.06,
    duration: 0.28,
    gain: 0.09,
  });
}

/**
 * Dispatch retro synth sound effects for all events emitted during a simulation step.
 */
export function playEventsSounds(events: readonly GameEvent[]): void {
  if (events.length === 0 || isSoundMuted()) {
    return;
  }

  for (const event of events) {
    switch (event.type) {
      case "jump":
        playJumpSound(event.doubleJump);
        break;
      case "collect":
        playCollectSound(event.combo);
        break;
      case "powerup":
        playPowerUpSound(event.powerUp);
        break;
      case "shieldBreak":
        playShieldBreakSound();
        break;
      case "crash":
        playCrashSound();
        break;
    }
  }
}
