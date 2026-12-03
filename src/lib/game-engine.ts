export type GamePhase = "ready" | "playing" | "gameover";

export type PowerUpKind = "essayai" | "nexusdesk" | "apix" | "mahasetu";

export type EntityKind = "commit" | "merge_conflict" | "firewall" | "powerup";

export interface GameEntity {
  id: string;
  kind: EntityKind;
  x: number;
  y: number;
  width: number;
  height: number;
  powerUp?: PowerUpKind;
  collected?: boolean;
  smashed?: boolean;
  bobPhase?: number;
}

export interface RunnerState {
  x: number;
  y: number;
  vy: number;
  width: number;
  standingHeight: number;
  slidingHeight: number;
  isSliding: boolean;
  slideTimerSec: number;
  jumpsUsed: number;
  maxJumps: number;
  runCycle: number;
}

export interface RunStats {
  commitsCollected: number;
  jumps: number;
  obstaclesCleared: number;
}

export interface GameState {
  phase: GamePhase;
  worldWidth: number;
  worldHeight: number;
  groundY: number;
  speed: number;
  baseSpeed: number;
  distance: number;
  elapsedSec: number;
  rawScore: number;
  score: number;
  combo: number;
  maxCombo: number;
  comboTimerSec: number;
  multiplierTimerSec: number;
  shieldCharges: number;
  turboTimerSec: number;
  magnetTimerSec: number;
  invulnTimerSec: number;
  powerUpCooldownSec: number;
  nextSpawnDist: number;
  entitySeq: number;
  rngState: number;
  runner: RunnerState;
  entities: GameEntity[];
  stats: RunStats;
}

export interface GameInput {
  jump?: boolean;
  slide?: boolean;
}

export type GameEvent =
  | { type: "jump"; doubleJump: boolean; x: number; y: number }
  | { type: "collect"; x: number; y: number; points: number; combo: number }
  | { type: "powerup"; powerUp: PowerUpKind; x: number; y: number }
  | { type: "shieldBreak"; powerUp: "nexusdesk" | "apix"; x: number; y: number }
  | { type: "crash"; x: number; y: number; score: number };

export interface StepResult {
  state: GameState;
  events: GameEvent[];
}

export interface RunnerHitbox {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

export const WORLD_WIDTH = 960;
export const WORLD_HEIGHT = 420;
export const GROUND_Y = 340;
export const RUNNER_X = 136;
export const RUNNER_WIDTH = 36;
export const RUNNER_STANDING_HEIGHT = 54;
export const RUNNER_SLIDING_HEIGHT = 26;

export const GRAVITY = 1900;
export const JUMP_VELOCITY = -650;
export const DOUBLE_JUMP_VELOCITY = -590;
export const FAST_FALL_VELOCITY = 760;
export const SLIDE_TAP_DURATION_SEC = 0.65;

export const BASE_SPEED = 360;
export const MAX_BASE_SPEED = 640;
export const TURBO_SPEED_MULTIPLIER = 1.35;

export const MAX_ENGINE_COMBO = 15;
export const COMBO_DECAY_SEC = 4.5;
export const DISTANCE_SCORE_PER_SEC = 80;
export const COMMIT_BASE_POINTS = 50;

export const ESSAYAI_DURATION_SEC = 8.0;
export const APIX_DURATION_SEC = 5.0;
export const MAHASETU_DURATION_SEC = 7.0;
export const INVULN_AFTER_SHIELD_SEC = 0.75;

const MAX_SUBSTEP_SEC = 0.025;
const MAGNET_RADIUS = 260;
const MAGNET_PULL_SPEED = 680;

const POWERUP_ROTATION: readonly PowerUpKind[] = [
  "essayai",
  "nexusdesk",
  "mahasetu",
  "apix",
];

function nextRng(seed: number): { value: number; nextSeed: number } {
  let t = (seed + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, nextSeed: (seed + 1) | 0 };
}

/**
 * Create a clean, deterministic initial game state.
 */
export function createInitialGameState(options?: {
  seed?: number;
  phase?: GamePhase;
}): GameState {
  const seed = options?.seed ?? 20261203;
  const phase = options?.phase ?? "playing";

  const openingCommits: GameEntity[] = [
    {
      id: "init-c1",
      kind: "commit",
      x: 470,
      y: GROUND_Y - 34,
      width: 24,
      height: 24,
      bobPhase: 0,
    },
    {
      id: "init-c2",
      kind: "commit",
      x: 525,
      y: GROUND_Y - 34,
      width: 24,
      height: 24,
      bobPhase: 0.7,
    },
    {
      id: "init-c3",
      kind: "commit",
      x: 580,
      y: GROUND_Y - 34,
      width: 24,
      height: 24,
      bobPhase: 1.4,
    },
  ];

  return {
    phase,
    worldWidth: WORLD_WIDTH,
    worldHeight: WORLD_HEIGHT,
    groundY: GROUND_Y,
    speed: BASE_SPEED,
    baseSpeed: BASE_SPEED,
    distance: 0,
    elapsedSec: 0,
    rawScore: 0,
    score: 0,
    combo: 1,
    maxCombo: 1,
    comboTimerSec: 0,
    multiplierTimerSec: 0,
    shieldCharges: 0,
    turboTimerSec: 0,
    magnetTimerSec: 0,
    invulnTimerSec: 0,
    powerUpCooldownSec: 2.0,
    nextSpawnDist: 170,
    entitySeq: 4,
    rngState: seed | 0,
    runner: {
      x: RUNNER_X,
      y: GROUND_Y,
      vy: 0,
      width: RUNNER_WIDTH,
      standingHeight: RUNNER_STANDING_HEIGHT,
      slidingHeight: RUNNER_SLIDING_HEIGHT,
      isSliding: false,
      slideTimerSec: 0,
      jumpsUsed: 0,
      maxJumps: 2,
      runCycle: 0,
    },
    entities: openingCommits,
    stats: {
      commitsCollected: 0,
      jumps: 0,
      obstaclesCleared: 0,
    },
  };
}

/**
 * Transition state from 'ready' to active 'playing'.
 */
export function startPlaying(state: GameState): GameState {
  if (state.phase === "playing") {
    return state;
  }
  return {
    ...state,
    phase: "playing",
  };
}

/**
 * Compute the runner's active axis-aligned collision hitbox.
 */
export function getRunnerHitbox(state: GameState): RunnerHitbox {
  const height = state.runner.isSliding
    ? state.runner.slidingHeight
    : state.runner.standingHeight;
  const left = state.runner.x + 4;
  const right = state.runner.x + state.runner.width - 4;
  const top = state.runner.y - height + 4;
  const bottom = state.runner.y;
  return {
    left,
    right,
    top,
    bottom,
    width: right - left,
    height: bottom - top,
  };
}

/**
 * Trigger a jump or double jump if available.
 */
export function jump(state: GameState): GameState {
  if (state.phase !== "playing") {
    return state;
  }
  if (state.runner.jumpsUsed >= state.runner.maxJumps) {
    return state;
  }

  const isDouble = state.runner.jumpsUsed > 0;
  const vy = isDouble ? DOUBLE_JUMP_VELOCITY : JUMP_VELOCITY;

  return {
    ...state,
    runner: {
      ...state.runner,
      vy,
      isSliding: false,
      slideTimerSec: 0,
      jumpsUsed: state.runner.jumpsUsed + 1,
    },
    stats: {
      ...state.stats,
      jumps: state.stats.jumps + 1,
    },
  };
}

/**
 * Set slide state (or trigger fast-fall if pressed while airborne).
 */
export function setSlide(state: GameState, active: boolean): GameState {
  if (state.phase !== "playing") {
    return state;
  }
  const airborne = state.runner.y < state.groundY;
  const nextVy =
    active && airborne
      ? Math.max(state.runner.vy, FAST_FALL_VELOCITY)
      : state.runner.vy;

  const nextSlideTimer = active
    ? state.runner.isSliding
      ? state.runner.slideTimerSec
      : SLIDE_TAP_DURATION_SEC
    : state.runner.slideTimerSec;

  // Keep brief tap-slides active until the minimum tap window finishes.
  const nextSliding = active || state.runner.slideTimerSec > 0;

  if (
    state.runner.isSliding === nextSliding &&
    state.runner.slideTimerSec === nextSlideTimer &&
    nextVy === state.runner.vy
  ) {
    return state;
  }

  return {
    ...state,
    runner: {
      ...state.runner,
      isSliding: nextSliding,
      slideTimerSec: nextSlideTimer,
      vy: nextVy,
    },
  };
}

function boxesOverlap(
  aLeft: number,
  aTop: number,
  aRight: number,
  aBottom: number,
  bLeft: number,
  bTop: number,
  bRight: number,
  bBottom: number,
): boolean {
  return aLeft < bRight && aRight > bLeft && aTop < bBottom && aBottom > bTop;
}

function spawnWave(state: GameState): {
  entities: GameEntity[];
  nextSpawnDist: number;
  entitySeq: number;
  rngState: number;
  powerUpCooldownSec: number;
} {
  let rng = state.rngState;
  const draw = () => {
    const r = nextRng(rng);
    rng = r.nextSeed;
    return r.value;
  };

  let seq = state.entitySeq;
  const nextId = (prefix: string) => `${prefix}-${seq++}`;
  const spawnX = state.worldWidth + 60;
  const spawned: GameEntity[] = [];
  const minWaveGap = Math.max(310, Math.round(state.speed * 0.9));
  let gapAfter = minWaveGap + draw() * 110;
  let powerUpCooldownSec = state.powerUpCooldownSec;

  const powerUpRoll = draw();
  const roll = draw();
  const shouldSpawnPowerUp = powerUpCooldownSec <= 0 && powerUpRoll < 0.28;

  if (shouldSpawnPowerUp) {
    const kindIdx = Math.floor(draw() * POWERUP_ROTATION.length);
    const powerUp = POWERUP_ROTATION[kindIdx] ?? "essayai";
    const elevated = draw() > 0.45;
    spawned.push(
      {
        id: nextId("pu"),
        kind: "powerup",
        powerUp,
        x: spawnX + 30,
        y: elevated ? state.groundY - 104 : state.groundY - 38,
        width: 30,
        height: 30,
        bobPhase: draw() * Math.PI * 2,
      },
      {
        id: nextId("c"),
        kind: "commit",
        x: spawnX - 30,
        y: state.groundY - 34,
        width: 24,
        height: 24,
        bobPhase: 0.4,
      },
      {
        id: nextId("c"),
        kind: "commit",
        x: spawnX + 96,
        y: state.groundY - 34,
        width: 24,
        height: 24,
        bobPhase: 1.2,
      },
    );
    powerUpCooldownSec = 5.5;
    gapAfter = Math.max(minWaveGap, 340);
  } else if (roll < 0.32) {
    // Merge Conflict + Commit Arc overhead
    spawned.push(
      {
        id: nextId("mc"),
        kind: "merge_conflict",
        x: spawnX,
        y: state.groundY - 44,
        width: 38,
        height: 44,
      },
      {
        id: nextId("c"),
        kind: "commit",
        x: spawnX + 6,
        y: state.groundY - 110,
        width: 24,
        height: 24,
        bobPhase: 0.3,
      },
      {
        id: nextId("c"),
        kind: "commit",
        x: spawnX + 54,
        y: state.groundY - 88,
        width: 24,
        height: 24,
        bobPhase: 0.9,
      },
    );
    gapAfter = minWaveGap + draw() * 80;
  } else if (roll < 0.62) {
    // Elevated Firewall Gate + Low Commit Bait underneath
    spawned.push(
      {
        id: nextId("fw"),
        kind: "firewall",
        x: spawnX,
        y: state.groundY - 100,
        width: 52,
        height: 60,
      },
      {
        id: nextId("c"),
        kind: "commit",
        x: spawnX - 4,
        y: state.groundY - 26,
        width: 24,
        height: 24,
        bobPhase: 0.2,
      },
      {
        id: nextId("c"),
        kind: "commit",
        x: spawnX + 34,
        y: state.groundY - 26,
        width: 24,
        height: 24,
        bobPhase: 0.8,
      },
    );
    gapAfter = minWaveGap + draw() * 90;
  } else if (roll < 0.84) {
    // Double Conflict Rhythm (scales safely with runner speed)
    const secondOffset = Math.max(340, Math.round(state.speed * 0.98));
    spawned.push(
      {
        id: nextId("mc"),
        kind: "merge_conflict",
        x: spawnX,
        y: state.groundY - 44,
        width: 38,
        height: 44,
      },
      {
        id: nextId("c"),
        kind: "commit",
        x: spawnX + Math.round(secondOffset * 0.5),
        y: state.groundY - 34,
        width: 24,
        height: 24,
        bobPhase: 0.5,
      },
      {
        id: nextId("mc"),
        kind: "merge_conflict",
        x: spawnX + secondOffset,
        y: state.groundY - 44,
        width: 38,
        height: 44,
      },
    );
    gapAfter = secondOffset + minWaveGap + draw() * 80;
  } else {
    // Commit Parabola Wave
    const offsets = [
      [0, 34],
      [48, 72],
      [96, 98],
      [144, 72],
    ];
    for (let idx = 0; idx < offsets.length; idx++) {
      const [dx, dy] = offsets[idx];
      spawned.push({
        id: nextId("c"),
        kind: "commit",
        x: spawnX + dx,
        y: state.groundY - dy,
        width: 24,
        height: 24,
        bobPhase: idx * 0.6,
      });
    }
    gapAfter = 180 + minWaveGap + draw() * 80;
  }

  return {
    entities: [...state.entities, ...spawned],
    nextSpawnDist: gapAfter,
    entitySeq: seq,
    rngState: rng,
    powerUpCooldownSec,
  };
}

function stepSingleChunk(
  state: GameState,
  dtSec: number,
  slideHeld: boolean,
): StepResult {
  const events: GameEvent[] = [];

  const elapsedSec = state.elapsedSec + dtSec;
  const baseSpeed = Math.min(MAX_BASE_SPEED, BASE_SPEED + elapsedSec * 4.5);
  const turboTimerSec = Math.max(0, state.turboTimerSec - dtSec);
  const speed = turboTimerSec > 0 ? baseSpeed * TURBO_SPEED_MULTIPLIER : baseSpeed;

  const multiplierTimerSec = Math.max(0, state.multiplierTimerSec - dtSec);
  const magnetTimerSec = Math.max(0, state.magnetTimerSec - dtSec);
  const invulnTimerSec = Math.max(0, state.invulnTimerSec - dtSec);
  const powerUpCooldownSec = Math.max(0, state.powerUpCooldownSec - dtSec);

  let combo = state.combo;
  let comboTimerSec = Math.max(0, state.comboTimerSec - dtSec);
  if (combo > 1 && comboTimerSec <= 0) {
    combo = 1;
  }

  // Runner vertical physics
  let nextVy = state.runner.vy + GRAVITY * dtSec;
  let nextY = state.runner.y + nextVy * dtSec;
  let nextJumpsUsed = state.runner.jumpsUsed;

  if (nextY >= state.groundY) {
    nextY = state.groundY;
    nextVy = 0;
    nextJumpsUsed = 0;
  }

  const nextSlideTimer = Math.max(0, state.runner.slideTimerSec - dtSec);
  const nextIsSliding =
    state.runner.isSliding && (slideHeld || nextSlideTimer > 0);

  const runnerCenterX = state.runner.x + state.runner.width / 2;
  const activeHeight = nextIsSliding
    ? state.runner.slidingHeight
    : state.runner.standingHeight;
  const runnerCenterY = nextY - activeHeight / 2;

  const runner: RunnerState = {
    ...state.runner,
    y: nextY,
    vy: nextVy,
    jumpsUsed: nextJumpsUsed,
    isSliding: nextIsSliding,
    slideTimerSec: nextSlideTimer,
    runCycle:
      nextY >= state.groundY
        ? state.runner.runCycle + dtSec * (speed / 45)
        : state.runner.runCycle,
  };

  // Passive distance scoring
  const multiplier = multiplierTimerSec > 0 ? 2 : 1;
  let rawScore = state.rawScore + DISTANCE_SCORE_PER_SEC * multiplier * dtSec;
  const moveDx = speed * dtSec;
  const distance = state.distance + moveDx;

  // Move entities & apply MahaSetu commit magnet pull
  let obstaclesCleared = state.stats.obstaclesCleared;
  let commitsCollected = state.stats.commitsCollected;
  let maxCombo = state.maxCombo;
  let shieldCharges = state.shieldCharges;
  let nextMultiplierTimer = multiplierTimerSec;
  let nextTurboTimer = turboTimerSec;
  let nextMagnetTimer = magnetTimerSec;
  let nextInvulnTimer = invulnTimerSec;
  let phase: GamePhase = state.phase;

  const movedEntities: GameEntity[] = [];
  for (const entity of state.entities) {
    let ex = entity.x - moveDx;
    let ey = entity.y;

    if (
      entity.kind === "commit" &&
      !entity.collected &&
      magnetTimerSec > 0
    ) {
      const cx = ex + entity.width / 2;
      const cy = ey + entity.height / 2;
      const dx = runnerCenterX - cx;
      const dy = runnerCenterY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > 1 && dist <= MAGNET_RADIUS) {
        const pull = Math.min(dist, MAGNET_PULL_SPEED * dtSec);
        ex += (dx / dist) * pull;
        ey += (dy / dist) * pull;
      }
    }

    if (ex + entity.width < -120) {
      if (
        (entity.kind === "merge_conflict" || entity.kind === "firewall") &&
        !entity.smashed
      ) {
        obstaclesCleared += 1;
      }
      continue;
    }

    movedEntities.push({
      ...entity,
      x: ex,
      y: ey,
      bobPhase: (entity.bobPhase ?? 0) + dtSec * 4.5,
    });
  }

  // Collision pass 1: resolve obstacles first so fatal crashes suppress same-step pickups
  const runnerStateForBox: GameState = { ...state, runner };
  const hitbox = getRunnerHitbox(runnerStateForBox);
  const survivingAfterObstacles: GameEntity[] = [];

  for (const entity of movedEntities) {
    if (entity.collected || entity.smashed) {
      continue;
    }

    if (entity.kind !== "merge_conflict" && entity.kind !== "firewall") {
      survivingAfterObstacles.push(entity);
      continue;
    }

    const obsLeft = entity.x + 4;
    const obsRight = entity.x + entity.width - 4;
    const obsTop = entity.y + 4;
    const obsBottom = entity.y + entity.height;

    if (
      phase === "playing" &&
      boxesOverlap(
        hitbox.left,
        hitbox.top,
        hitbox.right,
        hitbox.bottom,
        obsLeft,
        obsTop,
        obsRight,
        obsBottom,
      )
    ) {
      if (nextTurboTimer > 0) {
        events.push({
          type: "shieldBreak",
          powerUp: "apix",
          x: entity.x + entity.width / 2,
          y: entity.y + entity.height / 2,
        });
        obstaclesCleared += 1;
        continue;
      }

      if (nextInvulnTimer > 0) {
        survivingAfterObstacles.push(entity);
        continue;
      }

      if (shieldCharges > 0) {
        shieldCharges -= 1;
        nextInvulnTimer = INVULN_AFTER_SHIELD_SEC;
        events.push({
          type: "shieldBreak",
          powerUp: "nexusdesk",
          x: entity.x + entity.width / 2,
          y: entity.y + entity.height / 2,
        });
        obstaclesCleared += 1;
        continue;
      }

      phase = "gameover";
      const finalScore = Math.floor(rawScore);
      events.push({
        type: "crash",
        x: runnerCenterX,
        y: runnerCenterY,
        score: finalScore,
      });
    }

    survivingAfterObstacles.push(entity);
  }

  // Collision pass 2: collectibles/powerups only trigger while still playing
  const pickupLeft = runner.x - 2;
  const pickupRight = runner.x + runner.width + 4;
  const pickupTop = runner.y - activeHeight - 4;
  const pickupBottom = runner.y + 2;

  const resolvedEntities: GameEntity[] = [];
  for (const entity of survivingAfterObstacles) {
    if (phase !== "playing") {
      resolvedEntities.push(entity);
      continue;
    }

    if (entity.kind === "commit") {
      if (
        boxesOverlap(
          pickupLeft,
          pickupTop,
          pickupRight,
          pickupBottom,
          entity.x,
          entity.y,
          entity.x + entity.width,
          entity.y + entity.height,
        )
      ) {
        const activeMult = nextMultiplierTimer > 0 ? 2 : 1;
        const points = COMMIT_BASE_POINTS * combo * activeMult;
        rawScore += points;
        combo = Math.min(MAX_ENGINE_COMBO, combo + 1);
        maxCombo = Math.max(maxCombo, combo);
        comboTimerSec = COMBO_DECAY_SEC;
        commitsCollected += 1;
        events.push({
          type: "collect",
          x: entity.x + entity.width / 2,
          y: entity.y + entity.height / 2,
          points,
          combo,
        });
        continue;
      }
      resolvedEntities.push(entity);
      continue;
    }

    if (entity.kind === "powerup" && entity.powerUp) {
      if (
        boxesOverlap(
          pickupLeft,
          pickupTop,
          pickupRight,
          pickupBottom,
          entity.x,
          entity.y,
          entity.x + entity.width,
          entity.y + entity.height,
        )
      ) {
        if (entity.powerUp === "essayai") {
          nextMultiplierTimer = ESSAYAI_DURATION_SEC;
        } else if (entity.powerUp === "nexusdesk") {
          shieldCharges = 1;
        } else if (entity.powerUp === "apix") {
          nextTurboTimer = APIX_DURATION_SEC;
        } else if (entity.powerUp === "mahasetu") {
          nextMagnetTimer = MAHASETU_DURATION_SEC;
        }
        events.push({
          type: "powerup",
          powerUp: entity.powerUp,
          x: entity.x + entity.width / 2,
          y: entity.y + entity.height / 2,
        });
        continue;
      }
    }

    resolvedEntities.push(entity);
  }

  let nextState: GameState = {
    ...state,
    phase,
    speed:
      nextTurboTimer > 0
        ? baseSpeed * TURBO_SPEED_MULTIPLIER
        : baseSpeed,
    baseSpeed,
    distance,
    elapsedSec,
    rawScore,
    score: Math.floor(rawScore),
    combo,
    maxCombo,
    comboTimerSec,
    multiplierTimerSec: nextMultiplierTimer,
    shieldCharges,
    turboTimerSec: nextTurboTimer,
    magnetTimerSec: nextMagnetTimer,
    invulnTimerSec: nextInvulnTimer,
    powerUpCooldownSec,
    nextSpawnDist: state.nextSpawnDist - moveDx,
    runner,
    entities: resolvedEntities,
    stats: {
      commitsCollected,
      jumps: state.stats.jumps,
      obstaclesCleared,
    },
  };

  if (nextState.phase === "playing" && nextState.nextSpawnDist <= 0) {
    const wave = spawnWave(nextState);
    nextState = {
      ...nextState,
      entities: wave.entities,
      nextSpawnDist: wave.nextSpawnDist,
      entitySeq: wave.entitySeq,
      rngState: wave.rngState,
      powerUpCooldownSec: wave.powerUpCooldownSec,
    };
  }

  return { state: nextState, events };
}

/**
 * Advance the deterministic game simulation by `dtSec` seconds given current player input.
 */
export function stepGameState(
  state: GameState,
  input: GameInput,
  dtSec: number,
): StepResult {
  if (state.phase !== "playing" || !Number.isFinite(dtSec) || dtSec <= 0) {
    return { state, events: [] };
  }

  let current = state;
  const events: GameEvent[] = [];

  if (input.jump) {
    const prevJumps = current.runner.jumpsUsed;
    current = jump(current);
    if (current.runner.jumpsUsed > prevJumps) {
      events.push({
        type: "jump",
        doubleJump: current.runner.jumpsUsed > 1,
        x: current.runner.x + current.runner.width / 2,
        y: current.runner.y,
      });
    }
  } else if (input.slide !== undefined) {
    current = setSlide(current, input.slide);
  }

  const slideHeld = Boolean(!input.jump && input.slide);
  let remaining = Math.min(dtSec, 1.0);
  while (remaining > 1e-7 && current.phase === "playing") {
    const chunk = Math.min(remaining, MAX_SUBSTEP_SEC);
    const step = stepSingleChunk(current, chunk, slideHeld);
    current = step.state;
    if (step.events.length > 0) {
      events.push(...step.events);
    }
    remaining -= chunk;
  }

  return { state: current, events };
}
