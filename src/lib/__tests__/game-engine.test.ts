import { describe, expect, it } from "vitest";
import {
  createInitialGameState,
  getRunnerHitbox,
  jump,
  setSlide,
  stepGameState,
  type GameEntity,
  type GameState,
} from "@/lib/game-engine";
import { maxTheoreticalScore } from "@/lib/security";

function makeCommit(id: string, x: number, y: number): GameEntity {
  return {
    id,
    kind: "commit",
    x,
    y,
    width: 24,
    height: 24,
  };
}

function makeMergeConflict(id: string, x: number, groundY: number): GameEntity {
  return {
    id,
    kind: "merge_conflict",
    x,
    y: groundY - 44,
    width: 38,
    height: 44,
  };
}

function makeFirewall(id: string, x: number, groundY: number): GameEntity {
  return {
    id,
    kind: "firewall",
    x,
    y: groundY - 96,
    width: 52,
    height: 62,
  };
}

function makePowerUp(
  id: string,
  powerUp: "essayai" | "nexusdesk" | "apix" | "mahasetu",
  x: number,
  y: number,
): GameEntity {
  return {
    id,
    kind: "powerup",
    powerUp,
    x,
    y,
    width: 30,
    height: 30,
  };
}

function withEntities(state: GameState, entities: GameEntity[]): GameState {
  return {
    ...state,
    entities,
    nextSpawnDist: 10_000,
  };
}

describe("Commit Runner deterministic game engine", () => {
  it("lifts runner on jump (vy < 0) and gravity returns runner to ground (y === groundY)", () => {
    const initial = createInitialGameState({ seed: 42 });
    expect(initial.phase).toBe("playing");
    expect(initial.runner.y).toBe(initial.groundY);
    expect(initial.runner.vy).toBe(0);

    const jumped = jump(initial);
    expect(jumped.runner.vy).toBeLessThan(0);

    const afterStep = stepGameState(jumped, {}, 1 / 60);
    expect(afterStep.state.runner.y).toBeLessThan(afterStep.state.groundY);

    // Step until runner lands back on groundY
    let current = afterStep.state;
    for (let i = 0; i < 120; i++) {
      current = stepGameState(current, {}, 1 / 60).state;
      if (current.runner.y === current.groundY && current.runner.vy === 0) {
        break;
      }
    }

    expect(current.runner.y).toBe(current.groundY);
    expect(current.runner.vy).toBe(0);
    expect(current.runner.jumpsUsed).toBe(0);
  });

  it("supports double jump once in mid-air and ignores a third mid-air jump", () => {
    let state = createInitialGameState({ seed: 7 });
    state = jump(state);
    expect(state.runner.jumpsUsed).toBe(1);

    state = stepGameState(state, {}, 0.1).state;
    state = jump(state);
    expect(state.runner.jumpsUsed).toBe(2);
    expect(state.runner.vy).toBeLessThan(0);

    const vyAfterDouble = state.runner.vy;
    const thirdAttempt = jump(state);
    expect(thirdAttempt.runner.jumpsUsed).toBe(2);
    expect(thirdAttempt.runner.vy).toBe(vyAfterDouble);
  });

  it("lowers runner hitbox on slide to clear elevated FIREWALL gate without dying, while upright runner collides", () => {
    const base = createInitialGameState({ seed: 10 });
    const standingBox = getRunnerHitbox(base);
    const crouched = setSlide(base, true);
    const slidingBox = getRunnerHitbox(crouched);
    expect(slidingBox.height).toBeLessThan(standingBox.height);
    expect(slidingBox.top).toBeGreaterThan(standingBox.top);

    // Standing runner hits elevated FIREWALL gate
    const standingRun = withEntities(base, [
      makeFirewall("fw-stand", base.runner.x + 80, base.groundY),
    ]);
    let standingState = standingRun;
    for (let i = 0; i < 40; i++) {
      standingState = stepGameState(standingState, { slide: false }, 1 / 60).state;
      if (standingState.phase === "gameover") break;
    }
    expect(standingState.phase).toBe("gameover");

    // Sliding runner passes cleanly beneath the exact same FIREWALL gate
    const slidingRun = withEntities(base, [
      makeFirewall("fw-slide", base.runner.x + 80, base.groundY),
    ]);
    let slidingState = slidingRun;
    for (let i = 0; i < 60; i++) {
      slidingState = stepGameState(slidingState, { slide: true }, 1 / 60).state;
    }
    expect(slidingState.phase).toBe("playing");
  });

  it("sets phase === 'gameover' and emits crash event on unshielded MERGE CONFLICT collision", () => {
    const base = createInitialGameState({ seed: 11 });
    let state = withEntities(base, [
      makeMergeConflict("mc-1", base.runner.x + 40, base.groundY),
    ]);

    let sawCrash = false;
    for (let i = 0; i < 30; i++) {
      const res = stepGameState(state, {}, 1 / 60);
      state = res.state;
      if (res.events.some((e) => e.type === "crash")) {
        sawCrash = true;
      }
      if (state.phase === "gameover") break;
    }

    expect(state.phase).toBe("gameover");
    expect(sawCrash).toBe(true);
  });

  it("awards +50 x combo for COMMIT cubes and doubles earned points with EssayAI power-up", () => {
    const base = createInitialGameState({ seed: 22 });

    // Collect 2 COMMIT cubes without EssayAI
    const plainState = withEntities(base, [
      makeCommit("c1", base.runner.x + 12, base.groundY - 28),
      makeCommit("c2", base.runner.x + 80, base.groundY - 28),
    ]);

    const step1 = stepGameState(plainState, {}, 1 / 60);
    expect(step1.events.some((e) => e.type === "collect")).toBe(true);
    expect(step1.state.combo).toBe(2);
    expect(step1.state.stats.commitsCollected).toBe(1);
    const scoreAfterFirstCommit = step1.state.score;
    expect(scoreAfterFirstCommit).toBeGreaterThanOrEqual(50);

    let afterTwoCommits = step1.state;
    for (let i = 0; i < 30; i++) {
      afterTwoCommits = stepGameState(afterTwoCommits, {}, 1 / 60).state;
      if (afterTwoCommits.stats.commitsCollected === 2) break;
    }
    expect(afterTwoCommits.stats.commitsCollected).toBe(2);
    expect(afterTwoCommits.combo).toBe(3);

    // Now test EssayAI 2x multiplier on COMMIT collection
    const withEssayStart = withEntities(base, [
      makePowerUp("pu-essay", "essayai", base.runner.x + 10, base.groundY - 30),
    ]);
    const essayPickup = stepGameState(withEssayStart, {}, 1 / 60);
    expect(
      essayPickup.events.some(
        (e) => e.type === "powerup" && e.powerUp === "essayai",
      ),
    ).toBe(true);
    expect(essayPickup.state.multiplierTimerSec).toBeGreaterThan(0);

    // Compare single-step commit gain with vs without EssayAI
    const singlePlain = withEntities(base, [
      makeCommit("cp", base.runner.x + 10, base.groundY - 28),
    ]);
    const singleBoosted = withEntities(essayPickup.state, [
      makeCommit("cb", essayPickup.state.runner.x + 10, essayPickup.state.groundY - 28),
    ]);

    const resPlain = stepGameState(singlePlain, {}, 1 / 60);
    const resBoosted = stepGameState(singleBoosted, {}, 1 / 60);

    const plainDelta = resPlain.state.score - singlePlain.score;
    const boostedDelta = resBoosted.state.score - singleBoosted.score;
    const plainEvent = resPlain.events.find((e) => e.type === "collect");
    const boostedEvent = resBoosted.events.find((e) => e.type === "collect");

    expect(plainEvent?.type === "collect" ? plainEvent.points : 0).toBe(50);
    expect(boostedEvent?.type === "collect" ? boostedEvent.points : 0).toBe(100);
    expect(boostedDelta).toBeGreaterThan(plainDelta);
  });

  it("absorbs 1 collision cleanly with NexusDesk shield and ends run on a second unshielded hit", () => {
    const base = createInitialGameState({ seed: 33 });
    let state = withEntities(base, [
      makePowerUp("pu-nexus", "nexusdesk", base.runner.x + 10, base.groundY - 30),
      makeMergeConflict("mc-shielded", base.runner.x + 70, base.groundY),
      makeMergeConflict("mc-fatal", base.runner.x + 480, base.groundY),
    ]);

    let shieldBreaks = 0;
    let sawPowerup = false;

    for (let i = 0; i < 160; i++) {
      const res = stepGameState(state, {}, 1 / 60);
      state = res.state;
      for (const ev of res.events) {
        if (ev.type === "powerup" && ev.powerUp === "nexusdesk") sawPowerup = true;
        if (ev.type === "shieldBreak") shieldBreaks += 1;
      }
      if (i === 35) {
        // After absorbing first conflict, runner must still be alive
        expect(state.phase).toBe("playing");
        expect(shieldBreaks).toBe(1);
        expect(state.shieldCharges).toBe(0);
      }
      if (state.phase === "gameover") break;
    }

    expect(sawPowerup).toBe(true);
    expect(shieldBreaks).toBe(1);
    expect(state.phase).toBe("gameover");
  });

  it("activates APIx turbo shield (smashing obstacles) and MahaSetu commit magnet (pulling commits)", () => {
    const base = createInitialGameState({ seed: 44 });

    // APIx turbo shield smashes obstacles cleanly
    let apixState = withEntities(base, [
      makePowerUp("pu-apix", "apix", base.runner.x + 10, base.groundY - 30),
      makeMergeConflict("mc-smash", base.runner.x + 120, base.groundY),
    ]);
    let smashed = false;
    for (let i = 0; i < 45; i++) {
      const res = stepGameState(apixState, {}, 1 / 60);
      apixState = res.state;
      if (res.events.some((e) => e.type === "shieldBreak" && e.powerUp === "apix")) {
        smashed = true;
      }
    }
    expect(apixState.phase).toBe("playing");
    expect(apixState.turboTimerSec).toBeGreaterThan(0);
    expect(smashed).toBe(true);

    // MahaSetu commit magnet pulls an elevated commit down into the runner
    let magnetState = withEntities(base, [
      makePowerUp("pu-maha", "mahasetu", base.runner.x + 10, base.groundY - 30),
      makeCommit("c-high", base.runner.x + 180, base.groundY - 140),
    ]);
    const initialCommitY = magnetState.entities[1].y;
    let pulledCloser = false;
    let collectedHighCommit = false;

    for (let i = 0; i < 60; i++) {
      const res = stepGameState(magnetState, {}, 1 / 60);
      magnetState = res.state;
      const target = magnetState.entities.find((e) => e.id === "c-high");
      if (target && target.y > initialCommitY) {
        pulledCloser = true;
      }
      if (magnetState.stats.commitsCollected >= 1) {
        collectedHighCommit = true;
        break;
      }
    }

    expect(magnetState.magnetTimerSec).toBeGreaterThan(0);
    expect(pulledCloser || collectedHighCommit).toBe(true);
    expect(collectedHighCommit).toBe(true);
  });

  it("remains deterministic and stays below maxTheoreticalScore(10000) in a 10-second optimal simulated run", () => {
    const runOptimal10s = (seed: number) => {
      let state = createInitialGameState({ seed });
      const dt = 1 / 60;
      const totalFrames = 600; // 10.0 seconds

      for (let frame = 0; frame < totalFrames; frame++) {
        if (state.phase !== "playing") break;

        const box = getRunnerHitbox(state);
        const upcomingConflict = state.entities.find(
          (e) =>
            !e.smashed &&
            e.kind === "merge_conflict" &&
            e.x + e.width > box.left &&
            e.x - box.right < 95,
        );
        const upcomingFirewall = state.entities.find(
          (e) =>
            !e.smashed &&
            e.kind === "firewall" &&
            e.x + e.width > box.left &&
            e.x - box.right < 120,
        );
        const hazardInJumpArc = state.entities.some(
          (e) =>
            !e.smashed &&
            (e.kind === "firewall" || e.kind === "merge_conflict") &&
            e.x + e.width > box.left &&
            e.x - box.right < 260,
        );
        const highRewardAhead = state.entities.find(
          (e) =>
            !e.collected &&
            (e.kind === "commit" || e.kind === "powerup") &&
            e.y < state.groundY - 70 &&
            e.x > box.left &&
            e.x - box.right < 70,
        );

        const wantJump =
          Boolean(upcomingConflict && state.runner.y >= state.groundY - 1) ||
          Boolean(
            !hazardInJumpArc &&
              highRewardAhead &&
              state.runner.y >= state.groundY - 1,
          );
        const wantSlide = Boolean(upcomingFirewall && !upcomingConflict);

        state = stepGameState(
          state,
          { jump: wantJump, slide: wantSlide },
          dt,
        ).state;
      }
      return state;
    };

    const runA = runOptimal10s(1337);
    const runB = runOptimal10s(1337);

    expect(runA).toEqual(runB);
    expect(runA.phase).toBe("playing");
    expect(runA.elapsedSec).toBeCloseTo(10, 1);
    expect(runA.score).toBeGreaterThan(0);
    expect(Number.isInteger(runA.score)).toBe(true);
    expect(runA.score).toBeLessThanOrEqual(maxTheoreticalScore(10_000));
  });

  it("skips collectible and powerup pickups in the same substep once an obstacle crash sets gameover", () => {
    const base = createInitialGameState({ seed: 55 });

    // Place a fatal MERGE CONFLICT alongside an overlapping COMMIT and EssayAI power-up
    const forwardOrder = withEntities(base, [
      makeMergeConflict("mc-fatal-overlap", base.runner.x + 8, base.groundY),
      makeCommit("c-post-crash", base.runner.x + 8, base.groundY - 28),
      makePowerUp(
        "pu-post-crash",
        "essayai",
        base.runner.x + 8,
        base.groundY - 30,
      ),
    ]);
    const reversedOrder = withEntities(base, [
      makeCommit("c-post-crash-rev", base.runner.x + 8, base.groundY - 28),
      makePowerUp(
        "pu-post-crash-rev",
        "essayai",
        base.runner.x + 8,
        base.groundY - 30,
      ),
      makeMergeConflict("mc-fatal-overlap-rev", base.runner.x + 8, base.groundY),
    ]);

    for (const candidate of [forwardOrder, reversedOrder]) {
      const res = stepGameState(candidate, {}, 1 / 60);
      const crashEvent = res.events.find((e) => e.type === "crash");

      expect(res.state.phase).toBe("gameover");
      expect(crashEvent).toBeDefined();
      expect(res.events.some((e) => e.type === "collect")).toBe(false);
      expect(res.events.some((e) => e.type === "powerup")).toBe(false);
      expect(res.state.stats.commitsCollected).toBe(0);
      expect(res.state.multiplierTimerSec).toBe(0);
      expect(res.state.score).toBe(
        crashEvent?.type === "crash" ? crashEvent.score : -1,
      );
    }
  });

  it("keeps runner sliding through a FIREWALL after a brief 80ms tap-and-release, while allowing immediate jump-cancel and release after hold", () => {
    const base = createInitialGameState({ seed: 77 });
    let tapState = withEntities(base, [
      makeFirewall("fw-tap", base.runner.x + 110, base.groundY),
    ]);

    // Brief 80ms button tap / key tap (~5 frames at 60fps), then release
    for (let i = 0; i < 5; i++) {
      tapState = stepGameState(tapState, { slide: true }, 1 / 60).state;
    }
    expect(tapState.runner.isSliding).toBe(true);

    for (let i = 0; i < 40; i++) {
      tapState = stepGameState(tapState, { slide: false }, 1 / 60).state;
    }
    expect(tapState.phase).toBe("playing");

    // Once the tap slide duration finishes (~0.75s total), runner returns upright
    for (let i = 0; i < 15; i++) {
      tapState = stepGameState(tapState, { slide: false }, 1 / 60).state;
    }
    expect(tapState.runner.isSliding).toBe(false);

    // Jump immediately cancels an active tap-slide
    let cancelState = stepGameState(base, { slide: true }, 1 / 60).state;
    expect(cancelState.runner.isSliding).toBe(true);
    cancelState = stepGameState(cancelState, { jump: true, slide: false }, 1 / 60).state;
    expect(cancelState.runner.isSliding).toBe(false);
    expect(cancelState.runner.vy).toBeLessThan(0);

    // Holding slide > 0.7s stands upright immediately on release
    let holdState = base;
    for (let i = 0; i < 45; i++) {
      holdState = stepGameState(holdState, { slide: true }, 1 / 60).state;
    }
    expect(holdState.runner.isSliding).toBe(true);
    holdState = stepGameState(holdState, { slide: false }, 1 / 60).state;
    expect(holdState.runner.isSliding).toBe(false);
  });
});
