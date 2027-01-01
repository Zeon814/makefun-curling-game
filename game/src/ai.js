// Pebble & Granite — v3
// Tactical AI Skip (Club & Pro difficulty) and player Shot-Type Preset solver:
// Evaluates house geometry, Free Guard Zone, and hammer status to solve draws,
// guards, hit-and-roll take-outs, and freezes with live curling kinematics.

import {
  AI_DIFFICULTIES,
  MATCH_CONFIG,
  PHYSICS,
  SHEET,
  STONE,
  speedToWeightNorm,
  weightNormToSpeed,
} from './constants.js';
import { simulateGhostTrajectory } from './physics.js';
import { distanceToButton, evaluateHouse, isStoneInFreeGuardZone, isStoneInHouse } from './scoring.js';

function solveShotToPoint({
  targetX,
  targetY,
  spin,
  stones,
  wantHardHit = false,
  targetStoneId = null,
  rng = null,
  jitterAngle = 0,
  jitterSpeed = 0,
}) {
  let best = null;
  const speedMin = wantHardHit ? 615 : weightNormToSpeed(0.1);
  const speedMax = wantHardHit ? PHYSICS.maxLaunchSpeed : 610;
  // Center the search on the drag-limited stopping distance. Keep a wide
  // angle search to find lanes around guards, then refine near the best lane.
  const range = Math.hypot(targetX - SHEET.launchX, targetY - SHEET.centerY);
  const drawSpeed = Math.sqrt(2 * (PHYSICS.baseDrag + 6.5) * range);
  const baseAngle = Math.atan2(targetY - SHEET.centerY, targetX - SHEET.launchX);
  const curlOffset = -spin * (wantHardHit ? 0.032 : 0.088);

  function consider(angle, velocity) {
    const aimAngle = Math.max(-PHYSICS.maxAimRadians, Math.min(PHYSICS.maxAimRadians, angle));
    const speed = Math.max(speedMin, Math.min(speedMax, velocity));
    const sim = simulateGhostTrajectory({ aimAngle, speed, spin, existingStones: stones, trace: false });
    const distance = Math.hypot(sim.endX - targetX, sim.endY - targetY);
    let error;
    if (wantHardHit) {
      // Prefer a square hit with enough momentum to carry the target out.
      error = sim.hitStone?.id === targetStoneId
        ? sim.hitImpact.shooterSpd * 0.1 + (1 - sim.hitImpact.intensity) * 28
        : distance + 140;
    } else {
      error = distance + (sim.hitStone ? 110 : 0) + (sim.crossedFarHog ? 0 : 280) + (sim.inPlay ? 0 : 220);
    }
    if (!best || error < best.error) best = { aimAngle, speed, spin, error };
  }

  const speeds = wantHardHit ? [615, 680, 745] : [drawSpeed - 16, drawSpeed, drawSpeed + 16];
  for (const speed of speeds) {
    for (let ai = -6; ai <= 6; ai++) consider(baseAngle + curlOffset + ai * 0.016, speed);
  }

  for (const [speedStep, angleStep] of [[5, 0.004], [1, 0.0008]]) {
    const center = best;
    for (let si = -2; si <= 2; si++) {
      for (let ai = -2; ai <= 2; ai++) {
        consider(center.aimAngle + ai * angleStep, center.speed + si * speedStep);
      }
    }
  }

  const jA = rng && jitterAngle > 0 ? (rng() - 0.5) * jitterAngle : 0;
  const jS = rng && jitterSpeed > 0 ? (rng() - 0.5) * jitterSpeed : 0;
  return {
    aimAngle: Math.max(-PHYSICS.maxAimRadians, Math.min(PHYSICS.maxAimRadians, best.aimAngle + jA)),
    weightNorm: speedToWeightNorm(best.speed + jS),
    spin: best.spin,
    targetX,
    targetY,
    error: best.error,
  };
}

function solveBestTurn(params) {
  const inTurn = solveShotToPoint({ ...params, spin: 1 });
  const outTurn = solveShotToPoint({ ...params, spin: -1 });
  return inTurn.error <= outTurn.error ? inTurn : outTurn;
}

// Computes a clean, sensible tactical starting setup for Draw / Guard / Takeout / Freeze presets.
export function computePresetShot(presetId, state) {
  const team = state.currentTeam;
  const oppTeam = team === 'red' ? 'yellow' : 'red';
  const houseEval = evaluateHouse(state.stones);
  const fgzActive = state.stonesThrownThisEnd < MATCH_CONFIG.fgzStoneLimit;

  if (presetId === 'guard') {
    // Protect our shot rock if we hold shot, otherwise set a classic high center guard.
    let targetX = SHEET.farHogX + 94;
    let targetY = SHEET.centerY;
    if (houseEval.leader === team && houseEval.ordered.length > 0) {
      const lead = houseEval.ordered[0].stone;
      targetX = Math.max(SHEET.farHogX + 64, Math.min(SHEET.teeX - SHEET.houseR12 - 26, lead.x - 190));
      targetY = SHEET.centerY + (lead.y - SHEET.centerY) * 0.72;
    }
    const plan = solveBestTurn({ targetX, targetY, stones: state.stones, wantHardHit: false });
    return { ...plan, callout: 'GUARD SET' };
  }

  if (presetId === 'takeout') {
    // Target opponent's best stone in house first, or any non-FGZ opponent stone in play.
    const oppInHouse = houseEval.ordered.filter((item) => item.stone.team === oppTeam);
    const legalTargets =
      oppInHouse.length > 0
        ? oppInHouse.map((i) => i.stone)
        : state.stones.filter((s) => s.inPlay && s.team === oppTeam && (!fgzActive || !isStoneInFreeGuardZone(s)));

    if (legalTargets.length > 0) {
      const threat = legalTargets[0];
      const plan = solveBestTurn({
        targetX: threat.x,
        targetY: threat.y,
        stones: state.stones,
        wantHardHit: true,
        targetStoneId: threat.id,
      });
      if (plan.error < 140) return { ...plan, callout: 'TAKEOUT LINED UP' };
    }
    const draw = computePresetShot('draw', state);
    return {
      ...draw,
      fallback: 'draw',
      callout: legalTargets.length ? 'BLOCKED · DRAW INSTEAD' : 'NO LEGAL HIT · DRAW',
    };
  }

  if (presetId === 'freeze') {
    // Park gently right on the front lip of the shot rock (or top of button if open).
    if (houseEval.ordered.length > 0) {
      const shot = houseEval.ordered[0].stone;
      const targetX = Math.max(SHEET.farHogX + 75, shot.x - STONE.radius * 2.18);
      const targetY = shot.y;
      const plan = solveBestTurn({ targetX, targetY, stones: state.stones, wantHardHit: false });
      return { ...plan, callout: 'FREEZE LINED UP' };
    }
    const plan = solveBestTurn({
      targetX: SHEET.teeX - 24,
      targetY: SHEET.centerY,
      stones: state.stones,
      wantHardHit: false,
    });
    return { ...plan, callout: 'TOP-BUTTON FREEZE' };
  }

  // Default: 'draw' to the button (curling around any center guard).
  const plan = solveBestTurn({
    targetX: SHEET.teeX - 6,
    targetY: SHEET.centerY,
    stones: state.stones,
    wantHardHit: false,
  });
  return { ...plan, callout: 'DRAW TO BUTTON' };
}

export function chooseAiShot(state, rng) {
  const diff = AI_DIFFICULTIES[state.aiDifficulty] || AI_DIFFICULTIES.club;
  const aiTeam = state.currentTeam;
  const oppTeam = aiTeam === 'red' ? 'yellow' : 'red';
  const houseEval = evaluateHouse(state.stones);
  const fgzActive = state.stonesThrownThisEnd < MATCH_CONFIG.fgzStoneLimit;
  const hasHammer = state.hammer === aiTeam;
  const isLastRock = state.stonesLeft[aiTeam] === 1;

  // 1. If opponent holds shot rock in the house, evaluate take-out (or Pro freeze if blocked).
  if (houseEval.leader === oppTeam && houseEval.ordered.length > 0) {
    const threat = houseEval.ordered[0].stone;
    const canTakeOut = !fgzActive || isStoneInHouse(threat);
    if (canTakeOut && (houseEval.points >= 1 || isLastRock)) {
      const hitOpts = {
        targetX: threat.x,
        targetY: threat.y,
        stones: state.stones,
        wantHardHit: true,
        targetStoneId: threat.id,
        rng,
        jitterAngle: diff.jitterAngle,
        jitterSpeed: diff.jitterSpeed,
      };
      const hitPlan = diff.compareTurnsOnHit
        ? solveBestTurn(hitOpts)
        : solveShotToPoint({ ...hitOpts, spin: threat.y >= SHEET.centerY ? -1 : 1 });

      if (hitPlan.error < (diff.id === 'pro' ? 62 : 85)) {
        return { ...hitPlan, callout: 'TAKE-OUT CALLED' };
      }

      // Pro Skip fallback when takeout is guarded: execute a precision freeze right in front!
      if (diff.useFreeze && threat.x > SHEET.teeX - SHEET.houseR8) {
        const freezePlan = solveBestTurn({
          targetX: threat.x - STONE.radius * 2.2,
          targetY: threat.y,
          stones: state.stones,
          wantHardHit: false,
          rng,
          jitterAngle: diff.jitterAngle,
          jitterSpeed: diff.jitterSpeed,
        });
        if (freezePlan.error < 75) {
          return { ...freezePlan, callout: 'PRO FREEZE CALLED' };
        }
      }
    }
  }

  // 2. Early end without hammer & house already has our stone: set a protective guard.
  if (!hasHammer && state.stonesThrownThisEnd >= 1 && state.stonesThrownThisEnd <= 3 && houseEval.leader === aiTeam) {
    const lead = houseEval.ordered[0].stone;
    const guardX = SHEET.farHogX + 94 + (rng() - 0.5) * (diff.id === 'pro' ? 16 : 30);
    const guardY =
      (diff.id === 'pro' ? SHEET.centerY + (lead.y - SHEET.centerY) * 0.65 : SHEET.centerY) +
      (rng() - 0.5) * (diff.id === 'pro' ? 16 : 28);
    const guardPlan = solveBestTurn({
      targetX: guardX,
      targetY: guardY,
      stones: state.stones,
      wantHardHit: false,
      rng,
      jitterAngle: diff.jitterAngle,
      jitterSpeed: diff.jitterSpeed,
    });
    return { ...guardPlan, callout: 'CENTER GUARD' };
  }

  // 3. Pro Skip early-end with hammer and open house: corner guard or bite button.
  if (diff.id === 'pro' && hasHammer && state.stonesThrownThisEnd === 1 && houseEval.ordered.length === 0) {
    const side = rng() < 0.5 ? -1 : 1;
    const cornerPlan = solveBestTurn({
      targetX: SHEET.farHogX + 106,
      targetY: SHEET.centerY + side * 84,
      stones: state.stones,
      wantHardHit: false,
      rng,
      jitterAngle: diff.jitterAngle,
      jitterSpeed: diff.jitterSpeed,
    });
    return { ...cornerPlan, callout: 'CORNER GUARD' };
  }

  // 4. Draw to the button (curling around guards using whichever turn has clearer ice).
  const spread = diff.id === 'pro' ? 12 : 28;
  const targetX = SHEET.teeX - 8 + (rng() - 0.5) * spread;
  const targetY = SHEET.centerY + (rng() - 0.5) * spread;
  const chosen = solveBestTurn({
    targetX,
    targetY,
    stones: state.stones,
    wantHardHit: false,
    rng,
    jitterAngle: diff.jitterAngle,
    jitterSpeed: diff.jitterSpeed,
  });
  return {
    ...chosen,
    callout: isLastRock ? 'LAST ROCK DRAW' : 'DRAW TO THE BUTTON',
  };
}

// Autonomous AI sweeping: projects whether the active AI stone will come up short of target.
export function shouldAiSweep(stone, aiPlan, sweepEnergy, difficulty = 'club') {
  const diff = AI_DIFFICULTIES[difficulty] || AI_DIFFICULTIES.club;
  if (!stone || !stone.inPlay || !aiPlan || sweepEnergy < 0.1) return false;
  if (stone.x < SHEET.nearHogX + 10 || stone.x > SHEET.teeX - 6) return false;

  const spd = Math.hypot(stone.vx, stone.vy);
  if (spd < 32) return false;

  // Estimate stopping x without sweeping: x_stop = x + vx^2 / (2 * baseDrag).
  const estStopX = stone.x + (stone.vx * stone.vx) / (2 * PHYSICS.baseDrag);
  const targetX = aiPlan.targetX ?? SHEET.teeX;
  const targetY = aiPlan.targetY ?? SHEET.centerY;
  const distToTarget = Math.hypot(stone.x - targetX, stone.y - targetY);

  if (estStopX < targetX - diff.sweepMargin && distToTarget > 20) {
    return true;
  }
  // Also sweep to hold the line if stone is over-curling past target line.
  const yDrift = stone.y - targetY;
  if (stone.x > SHEET.farHogX - 40 && Math.abs(yDrift) > (diff.id === 'pro' ? 38 : 72) && stone.vy * yDrift > 0) {
    return true;
  }
  return false;
}

export function previewAiWeightLabel(weightNorm) {
  const spd = weightNormToSpeed(weightNorm);
  return Math.round(spd);
}

export function isShotStoneThreat(stones, team) {
  const evalResult = evaluateHouse(stones);
  if (!evalResult.leader || evalResult.leader === team) return false;
  return distanceToButton(evalResult.ordered[0].stone) < SHEET.houseR8;
}
