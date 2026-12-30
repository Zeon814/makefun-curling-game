// Match state machine, deterministic PRNG, Free Guard Zone snapshots,
// brush-trail tracking, and deterministic match-state fixtures for Pebble & Granite.

import { MATCH_CONFIG, PHYSICS, SHEET, STONE, weightNormToSpeed } from './constants.js';
import {
  createStone,
  enforceHogLine,
  isAnyStoneMoving,
  stepCurlingPhysics,
  stoneSpeed,
} from './physics.js';
import {
  captureFreeGuardIds,
  checkFreeGuardViolation,
  evaluateHouse,
  resolveNextHammer,
} from './scoring.js';

export function createRng(seed = 20261231) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function createMatchState({ totalEnds = MATCH_CONFIG.defaultEnds, vsAi = true, seed = 20261231 } = {}) {
  const rng = createRng(seed);
  const firstHammer = 'red';
  const firstThrower = 'yellow';

  return {
    totalEnds,
    vsAi,
    aiTeam: 'yellow',
    rng,
    currentEnd: 1,
    isExtraEnd: false,
    hammer: firstHammer,
    currentTeam: firstThrower,
    stonesPerTeam: MATCH_CONFIG.stonesPerTeam,
    stonesLeft: {
      red: MATCH_CONFIG.stonesPerTeam,
      yellow: MATCH_CONFIG.stonesPerTeam,
    },
    stonesThrownThisEnd: 0,
    endScores: {
      red: [],
      yellow: [],
    },
    totals: {
      red: 0,
      yellow: 0,
    },
    phase: 'aiming', // 'aiming' | 'sliding' | 'end-summary' | 'match-over'
    nextStoneId: 1,
    stones: [],
    activeStoneId: null,
    preShotSnapshot: null,
    protectedGuardIds: new Set(),

    aimAngle: -0.068,
    aimWeight: 0.43,
    aimSpin: 1,
    sweepEnergy: 1,
    sweepIntensity: 0,
    activeTrail: null,
    sweepTrails: [],
    particles: [],
    callouts: [],

    aiThinking: false,
    aiDelay: 0,
    aiPlan: null,
    lastEndSummary: null,
  };
}

export function addCallout(state, text, x = SHEET.teeX - 90, y = SHEET.iceTop + 56, color = '#f4d386', duration = 1.6) {
  state.callouts.push({ text, x, y, color, life: duration, maxLife: duration });
}

export function emitIceParticles(state, x, y, count, color, speed = 55) {
  for (let i = 0; i < count; i++) {
    const a = state.rng() * Math.PI * 2;
    const mag = (0.3 + state.rng() * 0.9) * speed;
    state.particles.push({
      x,
      y,
      vx: Math.cos(a) * mag,
      vy: Math.sin(a) * mag,
      radius: 1.4 + state.rng() * 2.2,
      color,
      life: 0.28 + state.rng() * 0.32,
      maxLife: 0.6,
    });
  }
}

export function launchCurrentStone(state) {
  if (state.phase !== 'aiming') return null;
  const team = state.currentTeam;
  if (state.stonesLeft[team] <= 0) return null;

  // Snapshot for Free Guard Zone enforcement on the first 4 rocks of the end.
  state.preShotSnapshot = state.stones.map((s) => ({ ...s }));
  const oppTeam = team === 'red' ? 'yellow' : 'red';
  state.protectedGuardIds =
    state.stonesThrownThisEnd < MATCH_CONFIG.fgzStoneLimit
      ? captureFreeGuardIds(state.stones, oppTeam)
      : new Set();

  const speed = weightNormToSpeed(state.aimWeight);
  const stone = createStone({
    id: state.nextStoneId++,
    team,
    x: SHEET.launchX,
    y: SHEET.centerY,
    vx: Math.cos(state.aimAngle) * speed,
    vy: Math.sin(state.aimAngle) * speed,
    spin: state.aimSpin,
  });

  state.stones.push(stone);
  state.activeStoneId = stone.id;
  state.stonesLeft[team] -= 1;
  state.stonesThrownThisEnd += 1;
  state.phase = 'sliding';
  state.sweepEnergy = 1;
  state.sweepIntensity = 0;
  state.activeTrail = null;

  // Age previous sweep trails slightly so the newest brush lane stands out cleanly.
  for (const trail of state.sweepTrails) {
    trail.alpha *= 0.45;
  }
  state.sweepTrails = state.sweepTrails.filter((t) => t.alpha > 0.12);

  return stone;
}

export function updateTransientEffects(state, dt) {
  for (const p of state.particles) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= 0.94;
    p.vy *= 0.94;
    p.life -= dt;
  }
  state.particles = state.particles.filter((p) => p.life > 0);

  for (const c of state.callouts) {
    c.y -= 10 * dt;
    c.life -= dt;
  }
  state.callouts = state.callouts.filter((c) => c.life > 0);
}

export function recordSweepStep(state, activeStone, isSweeping, dt) {
  const canSweepZone =
    activeStone &&
    activeStone.inPlay &&
    activeStone.x >= SHEET.nearHogX - 24 &&
    activeStone.x <= SHEET.teeX + 36 &&
    stoneSpeed(activeStone) > 22;

  if (isSweeping && canSweepZone && state.sweepEnergy > 0.02) {
    state.sweepIntensity = Math.min(1, state.sweepIntensity + dt * 9);
    state.sweepEnergy = Math.max(0, state.sweepEnergy - PHYSICS.sweepDrainPerSec * dt);

    if (!state.activeTrail) {
      state.activeTrail = { points: [], alpha: 1 };
      state.sweepTrails.push(state.activeTrail);
    }
    const pts = state.activeTrail.points;
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(activeStone.x - last.x, activeStone.y - last.y) >= 8) {
      pts.push({ x: activeStone.x, y: activeStone.y });
    }
    if (state.rng() < 0.72) {
      emitIceParticles(
        state,
        activeStone.x + (activeStone.vx > 0 ? 18 : -18),
        activeStone.y + (state.rng() - 0.5) * 20,
        2,
        '#d9f8ff',
        42,
      );
    }
  } else {
    state.sweepIntensity = Math.max(0, state.sweepIntensity - dt * 10);
    if (!isSweeping) {
      state.sweepEnergy = Math.min(1, state.sweepEnergy + PHYSICS.sweepRechargePerSec * dt);
    }
    if (state.sweepIntensity < 0.05) {
      state.activeTrail = null;
    }
  }
}

export function finishSlidingShot(state, audio) {
  const activeStone = state.stones.find((s) => s.id === state.activeStoneId);
  let violatedFgz = false;

  if (checkFreeGuardViolation(state.stones, state.protectedGuardIds)) {
    violatedFgz = true;
    state.stones = state.preShotSnapshot.map((s) => ({ ...s }));
    addCallout(state, 'FREE GUARD VIOLATION!', SHEET.farHogX + 95, SHEET.centerY - 75, '#ff8577', 2.0);
  } else if (activeStone && enforceHogLine(activeStone)) {
    addCallout(state, 'HOGGED STONE REMOVED', SHEET.farHogX, SHEET.centerY - 80, '#ffb469', 1.7);
  }

  state.activeStoneId = null;
  state.sweepIntensity = 0;
  state.activeTrail = null;
  state.aiPlan = null;

  // Check if all stones for this end have been delivered.
  if (state.stonesLeft.red === 0 && state.stonesLeft.yellow === 0) {
    concludeEnd(state, audio);
    return;
  }

  // Alternate turns.
  state.currentTeam = state.currentTeam === 'red' ? 'yellow' : 'red';
  state.phase = 'aiming';

  if (!violatedFgz) {
    const evalHouse = evaluateHouse(state.stones);
    if (evalHouse.leader && evalHouse.points > 0) {
      const name = evalHouse.leader === 'red' ? 'CRIMSON' : 'AMBER';
      addCallout(state, `${name} LYING ${evalHouse.points}`, SHEET.teeX, SHEET.iceTop + 54, '#f4d386', 1.2);
    }
  }
}

export function concludeEnd(state, audio) {
  const houseEval = evaluateHouse(state.stones);
  const redPts = houseEval.leader === 'red' ? houseEval.points : 0;
  const yellowPts = houseEval.leader === 'yellow' ? houseEval.points : 0;

  state.endScores.red.push(redPts);
  state.endScores.yellow.push(yellowPts);
  state.totals.red += redPts;
  state.totals.yellow += yellowPts;

  const nextHammer = resolveNextHammer(state.hammer, houseEval.leader, houseEval.points);
  state.hammer = nextHammer;

  const playedAllRegulation = state.currentEnd >= state.totalEnds;
  const tiedAfterRegulation = playedAllRegulation && state.totals.red === state.totals.yellow;
  const matchOver = playedAllRegulation && !tiedAfterRegulation;

  let title;
  let detail;
  if (houseEval.points === 0) {
    title = 'BLANK END';
    detail = `No stone counted inside the 12-foot ring. ${nextHammer === 'red' ? 'Crimson' : 'Amber'} retains the hammer.`;
  } else {
    const scorer = houseEval.leader === 'red' ? 'CRIMSON' : 'AMBER';
    const nextH = nextHammer === 'red' ? 'Crimson' : 'Amber';
    title = `${scorer} SCORES ${houseEval.points}`;
    detail = `${houseEval.points} ${houseEval.points === 1 ? 'stone' : 'stones'} closest to the button. ${nextH} takes the hammer.`;
  }

  if (tiedAfterRegulation) {
    state.isExtraEnd = true;
    detail += ' Tied after regulation — Extra End required!';
  } else if (matchOver) {
    const winner = state.totals.red > state.totals.yellow ? 'CRIMSON WINS THE MATCH!' : 'AMBER WINS THE MATCH!';
    title = winner;
    detail = `Final Score: Crimson ${state.totals.red} – Amber ${state.totals.yellow}.`;
  }

  state.lastEndSummary = {
    endNumber: state.currentEnd,
    kicker: matchOver ? 'FINAL RESULT' : `END ${state.currentEnd} COMPLETE`,
    title,
    detail,
    matchOver,
  };
  state.phase = matchOver ? 'match-over' : 'end-summary';
  if (audio) audio.playEndChime(houseEval.points > 0);
}

export function startNextEnd(state) {
  if (state.phase === 'match-over') return;
  state.currentEnd += 1;
  state.stones = [];
  state.sweepTrails = [];
  state.particles = [];
  state.callouts = [];
  state.stonesLeft = {
    red: state.stonesPerTeam,
    yellow: state.stonesPerTeam,
  };
  state.stonesThrownThisEnd = 0;
  // Team WITHOUT hammer throws first in curling.
  state.currentTeam = state.hammer === 'red' ? 'yellow' : 'red';
  state.phase = 'aiming';
  state.aiThinking = false;
  state.aiPlan = null;
  state.lastEndSummary = null;
}

// Deterministic mid-match states simulated via the real physics engine for ?shot=<name> inspection.
export function applyDeterministicShotStage(state, shotName) {
  if (!shotName) return;

  // Seed realistic End 2 scoreboard context so End, Hammer, and Score are rich and authentic.
  state.currentEnd = 2;
  state.endScores.red = [2];
  state.endScores.yellow = [0];
  state.totals.red = 2;
  state.totals.yellow = 0;
  state.hammer = 'yellow';
  state.stones = [];
  state.sweepTrails = [];

  const place = (team, x, y, angle = 0) => {
    const s = createStone({ id: state.nextStoneId++, team, x, y, spin: 1 });
    s.angle = angle;
    s.crossedFarHog = true;
    state.stones.push(s);
    return s;
  };

  if (shotName === 'sweep') {
    // Hero action frame: live yellow hammer stone actively swept on a silky curl around a crimson guard toward the button!
    place('red', 754, 294, 0.7); // Center guard protecting the button
    place('red', 962, 268, 1.4); // Crimson shot rock biting the button
    place('yellow', 936, 332, -0.8); // Amber counter in 8-foot
    place('red', 1028, 304, 2.2); // Back crimson stone
    place('yellow', 1018, 224, 0.4); // Amber back-top counter
    state.stonesLeft = { red: 3, yellow: 3 };
    state.stonesThrownThisEnd = 6;
    state.currentTeam = 'yellow';
    state.aimAngle = -0.105;
    state.aimWeight = 0.44;
    state.aimSpin = 1; // In-turn: curls downward (+y) cleanly around the red guard into the house!

    const stone = launchCurrentStone(state);
    // Run the real physics + active sweeping engine forward so stone, curl, and frost brush trail are 100% genuine.
    for (let tick = 0; tick < 112; tick++) {
      const shouldSweep = tick >= 20 && tick <= 111;
      recordSweepStep(state, stone, shouldSweep, PHYSICS.fixedDt);
      stepCurlingPhysics(state.stones, PHYSICS.fixedDt, {
        activeStoneId: stone.id,
        sweepIntensity: state.sweepIntensity,
      });
      updateTransientEffects(state, PHYSICS.fixedDt);
    }
    addCallout(state, 'HURRY HARD!', stone.x - 108, stone.y - 68, '#7ceaff', 1.4);
  } else if (shotName === 'aim') {
    // Tactical aiming frame: skip's broom & dual curl preview (natural vs swept) curving around guards onto the button!
    place('yellow', 746, 298, 0.3);
    place('red', 808, 332, -0.5);
    place('yellow', 964, 276, 1.1); // Amber shot rock on button
    place('red', 1002, 224, 2.0);
    place('yellow', 1034, 318, -1.2);
    state.currentEnd = 3;
    state.endScores.red = [2, 0];
    state.endScores.yellow = [0, 1];
    state.totals = { red: 2, yellow: 1 };
    state.hammer = 'red';
    state.currentTeam = 'red';
    state.stonesLeft = { red: 3, yellow: 2 };
    state.stonesThrownThisEnd = 7;
    state.aimAngle = -0.118;
    state.aimWeight = 0.45;
    state.aimSpin = 1;
    state.phase = 'aiming';
  } else if (shotName === 'takeout') {
    // High-speed take-out impact & granite collision scatter inside the house!
    place('red', 758, 220, 0.2);
    place('yellow', 958, 282, 1.2); // Target shot rock on button
    place('yellow', 994, 244, -0.4);
    place('red', 940, 338, 0.9);
    place('red', 1022, 306, 2.1);
    state.currentEnd = 3;
    state.endScores.red = [2, 0];
    state.endScores.yellow = [0, 2];
    state.totals = { red: 2, yellow: 2 };
    state.hammer = 'red';
    state.currentTeam = 'red';
    state.stonesLeft = { red: 2, yellow: 2 };
    state.stonesThrownThisEnd = 8;
    state.aimAngle = 0.022;
    state.aimWeight = 0.80;
    state.aimSpin = -1;

    const stone = launchCurrentStone(state);
    let impactTicks = 0;
    for (let tick = 0; tick < 130; tick++) {
      recordSweepStep(state, stone, tick >= 14 && tick <= 56, PHYSICS.fixedDt);
      const hits = stepCurlingPhysics(state.stones, PHYSICS.fixedDt, {
        activeStoneId: stone.id,
        sweepIntensity: state.sweepIntensity,
      });
      if (hits.length > 0 && impactTicks === 0) {
        impactTicks = 1;
        emitIceParticles(state, hits[0].x, hits[0].y, 20, '#ffd97d', 125);
        addCallout(state, 'TAKE-OUT!', hits[0].x - 10, hits[0].y - 58, '#ffd154', 1.4);
      } else if (impactTicks > 0) {
        impactTicks++;
        if (impactTicks >= 8) break;
      }
      updateTransientEffects(state, PHYSICS.fixedDt);
    }
  } else if (shotName === 'end') {
    // End complete scoring dialog with crowded house clearly visible beside the card!
    place('red', 964, 274, 0.9);
    place('red', 990, 248, -0.4);
    place('yellow', 926, 326, 1.5);
    place('yellow', 1038, 294, 2.0);
    place('red', 782, 260, 0.2);
    place('yellow', 756, 312, -1.1);
    state.currentEnd = 2;
    state.endScores.red = [1];
    state.endScores.yellow = [0];
    state.totals = { red: 1, yellow: 0 };
    state.hammer = 'red';
    state.stonesLeft = { red: 0, yellow: 0 };
    state.stonesThrownThisEnd = 12;
    concludeEnd(state, null);
  }
}
