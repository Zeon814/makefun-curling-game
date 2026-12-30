// Tactical AI Skip: evaluates house geometry and hammer status to call draws, guards,
// hit-and-roll take-outs, or freezes, then solves aim + weight + curl + sweeping.

import { PHYSICS, SHEET, STONE, speedToWeightNorm, weightNormToSpeed } from './constants.js';
import { simulateGhostTrajectory } from './physics.js';
import { distanceToButton, evaluateHouse, isStoneInHouse } from './scoring.js';

function solveShotToPoint({ targetX, targetY, spin, stones, wantHardHit = false, rng }) {
  let best = null;
  const speedMin = wantHardHit ? 610 : 395;
  const speedMax = wantHardHit ? 750 : 620;
  const speedSteps = wantHardHit ? 6 : 9;

  for (let si = 0; si <= speedSteps; si++) {
    const speed = speedMin + ((speedMax - speedMin) * si) / speedSteps;
    const baseAngle = Math.atan2(targetY - SHEET.centerY, targetX - SHEET.launchX);
    // Counter-aim opposite to curl direction so the stone hooks onto the target.
    const curlOffset = -spin * (wantHardHit ? 0.032 : 0.088);

    for (let ai = -6; ai <= 6; ai++) {
      const aimAngle = Math.max(
        -PHYSICS.maxAimRadians,
        Math.min(PHYSICS.maxAimRadians, baseAngle + curlOffset + ai * 0.015),
      );
      const sim = simulateGhostTrajectory({
        aimAngle,
        speed,
        spin,
        sweepIntensity: 0,
        existingStones: stones,
      });

      let error;
      if (wantHardHit) {
        const hitTarget =
          sim.hitStone &&
          Math.hypot(sim.hitStone.x - targetX, sim.hitStone.y - targetY) < STONE.radius * 2.2;
        error = hitTarget
          ? Math.hypot(sim.endX - targetX, sim.endY - targetY) * 0.35
          : Math.hypot(sim.endX - targetX, sim.endY - targetY) + 120;
      } else {
        const blockedPenalty = sim.hitStone ? 95 : 0;
        const hogPenalty = sim.crossedFarHog ? 0 : 250;
        error = Math.hypot(sim.endX - targetX, sim.endY - targetY) + blockedPenalty + hogPenalty;
      }

      if (!best || error < best.error) {
        best = { aimAngle, speed, spin, error, sim };
      }
    }
  }

  // Slight human-like skip variance so matches feel lively and competitive.
  const jitterAngle = (rng() - 0.5) * 0.008;
  const jitterSpeed = (rng() - 0.5) * 14;
  return {
    aimAngle: Math.max(-PHYSICS.maxAimRadians, Math.min(PHYSICS.maxAimRadians, best.aimAngle + jitterAngle)),
    weightNorm: speedToWeightNorm(best.speed + jitterSpeed),
    spin: best.spin,
    targetX,
    targetY,
    error: best.error,
  };
}

export function chooseAiShot(state, rng) {
  const aiTeam = state.currentTeam;
  const oppTeam = aiTeam === 'red' ? 'yellow' : 'red';
  const houseEval = evaluateHouse(state.stones);
  const fgzActive = state.stonesThrownThisEnd < 4;
  const hasHammer = state.hammer === aiTeam;
  const isLastRock = state.stonesLeft[aiTeam] === 1;

  // 1. If opponent holds shot rock in the house, look for a clean take-out.
  if (houseEval.leader === oppTeam && houseEval.ordered.length > 0) {
    const threat = houseEval.ordered[0].stone;
    const canTakeOut = !fgzActive || isStoneInHouse(threat);
    if (canTakeOut && (houseEval.points >= 1 || isLastRock)) {
      const spin = threat.y >= SHEET.centerY ? -1 : 1;
      const hitPlan = solveShotToPoint({
        targetX: threat.x,
        targetY: threat.y,
        spin,
        stones: state.stones,
        wantHardHit: true,
        rng,
      });
      if (hitPlan.error < 80) {
        return { ...hitPlan, callout: 'TAKE-OUT CALLED' };
      }
    }
  }

  // 2. Early end without hammer & house already has our stone: set a protective center guard.
  if (!hasHammer && state.stonesThrownThisEnd >= 1 && state.stonesThrownThisEnd <= 3 && houseEval.leader === aiTeam) {
    const guardX = SHEET.farHogX + 95 + (rng() - 0.5) * 28;
    const guardY = SHEET.centerY + (rng() - 0.5) * 26;
    const spin = rng() < 0.5 ? 1 : -1;
    const guardPlan = solveShotToPoint({
      targetX: guardX,
      targetY: guardY,
      spin,
      stones: state.stones,
      wantHardHit: false,
      rng,
    });
    return { ...guardPlan, callout: 'CENTER GUARD' };
  }

  // 3. Draw to the button (or curl around guards using whichever turn has clearer ice).
  const targetX = SHEET.teeX - 10 + (rng() - 0.5) * 24;
  const targetY = SHEET.centerY + (rng() - 0.5) * 28;
  const inTurn = solveShotToPoint({ targetX, targetY, spin: 1, stones: state.stones, rng });
  const outTurn = solveShotToPoint({ targetX, targetY, spin: -1, stones: state.stones, rng });
  const chosen = inTurn.error <= outTurn.error ? inTurn : outTurn;
  return {
    ...chosen,
    callout: isLastRock ? 'LAST ROCK DRAW' : 'DRAW TO THE BUTTON',
  };
}

// Autonomous AI sweeping: projects whether the active AI stone will come up short of target.
export function shouldAiSweep(stone, aiPlan, sweepEnergy) {
  if (!stone || !stone.inPlay || !aiPlan || sweepEnergy < 0.12) return false;
  if (stone.x < SHEET.nearHogX + 10 || stone.x > SHEET.teeX - 8) return false;

  const spd = Math.hypot(stone.vx, stone.vy);
  if (spd < 35) return false;

  // Estimate stopping x without sweeping: x_stop = x + vx^2 / (2 * baseDrag).
  const estStopX = stone.x + (stone.vx * stone.vx) / (2 * PHYSICS.baseDrag);
  const targetX = aiPlan.targetX ?? SHEET.teeX;
  const distToTarget = Math.hypot(stone.x - targetX, stone.y - (aiPlan.targetY ?? SHEET.centerY));

  if (estStopX < targetX - 16 && distToTarget > 24) {
    return true;
  }
  // Also sweep to hold the line if stone is drifting past center on a draw.
  if (stone.x > SHEET.farHogX && Math.abs(stone.y - SHEET.centerY) > 75 && stone.vy * (stone.y - SHEET.centerY) > 0) {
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
