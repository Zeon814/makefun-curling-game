// v3
// Match state machine, deterministic PRNG, Free Guard Zone snapshots,
// brush-trail tracking, and deterministic match-state fixtures for Pebble & Granite.

import { MATCH_CONFIG, PHYSICS, pixelsToFeet, SHEET, STONE, weightNormToSpeed } from './constants.js';
import {
  createStone,
  enforceHogLine,
  isAnyStoneMoving,
  stepCurlingPhysics,
  stoneSpeed,
  updateSweep,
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

export function createMatchState({
  totalEnds = MATCH_CONFIG.defaultEnds,
  vsAi = true,
  aiDifficulty = 'club',
  seed = 20261231,
} = {}) {
  const rng = createRng(seed);
  const firstHammer = 'red';
  const firstThrower = 'yellow';

  return {
    totalEnds,
    vsAi,
    aiTeam: 'yellow',
    aiDifficulty,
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

    playerAim: { aimAngle: -0.079, aimWeight: 0.373, aimSpin: 1 },
    aimAngle: -0.079,
    aimWeight: 0.373,
    aimSpin: 1,
    activePreset: null,
    sweepEnergy: 1,
    sweepIntensity: 0,
    activeTrail: null,
    sweepTrails: [],
    particles: [],
    impacts: [],
    wakes: {},
    screenShake: { mag: 0, x: 0, y: 0 },
    callouts: [],

    aiThinking: false,
    aiDelay: 0,
    aiPlan: null,
    lastEndSummary: null,
  };
}

export function addCallout(state, text, x = SHEET.teeX - 90, y = SHEET.iceTop + 56, color = '#f4d386', duration = 1.6) {
  state.callouts = state.callouts.filter(c => Math.abs(c.x - x) > 80 || Math.abs(c.y - y) > 32);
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
      radius: 1.3 + state.rng() * 2.3,
      color,
      life: 0.28 + state.rng() * 0.34,
      maxLife: 0.62,
    });
  }
}

export function addImpactEffect(state, x, y, intensity = 0.7, color = '#ffe599') {
  const clamped = Math.max(0.2, Math.min(1, intensity));
  state.impacts.push({
    x,
    y,
    intensity: clamped,
    color,
    life: 0.38,
    maxLife: 0.38,
  });
  state.screenShake.mag = Math.min(4.2, Math.max(state.screenShake.mag, clamped * 3.8));
  emitIceParticles(state, x, y, Math.round(10 + clamped * 14), color, 65 + clamped * 95);
  emitIceParticles(state, x, y, Math.round(6 + clamped * 8), '#e6faff', 45 + clamped * 55);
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

  if (state.vsAi && team !== state.aiTeam) {
    const { aimAngle, aimWeight, aimSpin } = state;
    state.playerAim = { aimAngle, aimWeight, aimSpin };
  }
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
  state.activePreset = null;
  state.sweepEnergy = 1;
  state.sweepIntensity = 0;
  state.activeTrail = null;
  state.wakes = {};

  // Age previous sweep trails slightly so the newest brush lane stands out cleanly.
  for (const trail of state.sweepTrails) {
    trail.alpha *= 0.42;
  }
  state.sweepTrails = state.sweepTrails.filter((t) => t.alpha > 0.12);

  return stone;
}

export function updateTransientEffects(state, dt) {
  for (const p of state.particles) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= 0.93;
    p.vy *= 0.93;
    p.life -= dt;
  }
  state.particles = state.particles.filter((p) => p.life > 0);

  for (const imp of state.impacts) {
    imp.life -= dt;
  }
  state.impacts = state.impacts.filter((imp) => imp.life > 0);

  if (state.screenShake.mag > 0.05) {
    state.screenShake.x = (state.rng() - 0.5) * 2 * state.screenShake.mag;
    state.screenShake.y = (state.rng() - 0.5) * 2 * state.screenShake.mag;
    state.screenShake.mag *= Math.pow(0.012, dt);
  } else {
    state.screenShake.mag = 0;
    state.screenShake.x = 0;
    state.screenShake.y = 0;
  }

  // Track short smooth ice wakes behind moving stones.
  for (const s of state.stones) {
    if (!s.inPlay) continue;
    const spd = stoneSpeed(s);
    if (spd > 32) {
      let wake = state.wakes[s.id];
      if (!wake) {
        wake = [];
        state.wakes[s.id] = wake;
      }
      const last = wake[wake.length - 1];
      if (!last || Math.hypot(s.x - last.x, s.y - last.y) >= 7) {
        wake.push({ x: s.x, y: s.y, alpha: Math.min(1, spd / 420) });
        if (wake.length > 14) wake.shift();
      }
    }
  }
  for (const key of Object.keys(state.wakes)) {
    const wake = state.wakes[key];
    for (const pt of wake) {
      pt.alpha -= dt * 1.45;
    }
    const kept = wake.filter((pt) => pt.alpha > 0.02);
    if (kept.length > 0) state.wakes[key] = kept;
    else delete state.wakes[key];
  }

  for (const c of state.callouts) {
    c.y -= 10 * dt;
    c.life -= dt;
  }
  state.callouts = state.callouts.filter((c) => c.life > 0);
}

export function recordSweepStep(state, activeStone, isSweeping, dt) {
  if (updateSweep(state, activeStone, isSweeping, dt)) {
    if (!state.activeTrail) {
      state.activeTrail = { points: [], alpha: 1 };
      state.sweepTrails.push(state.activeTrail);
    }
    const pts = state.activeTrail.points;
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(activeStone.x - last.x, activeStone.y - last.y) >= 7) {
      pts.push({ x: activeStone.x, y: activeStone.y, intensity: state.sweepIntensity });
    }
    if (state.rng() < 0.78) {
      const spd = Math.max(1, stoneSpeed(activeStone));
      const dx = activeStone.vx / spd;
      const dy = activeStone.vy / spd;
      emitIceParticles(
        state,
        activeStone.x + dx * (STONE.radius + 14) + (state.rng() - 0.5) * 14,
        activeStone.y + dy * (STONE.radius + 14) + (state.rng() - 0.5) * 24,
        2,
        state.rng() > 0.4 ? '#dcf9ff' : '#ffffff',
        38,
      );
    }
  } else {
    if (state.sweepIntensity < 0.05) {
      state.activeTrail = null;
    }
  }
}

export function finishSlidingShot(state, audio) {
  const activeStone = state.stones.find((s) => s.id === state.activeStoneId);
  let warning = false;

  if (checkFreeGuardViolation(state.stones, state.protectedGuardIds)) {
    warning = true;
    state.stones = state.preShotSnapshot.map((s) => ({ ...s }));
    addCallout(state, 'FGZ FOUL · GUARDS RESTORED', SHEET.farHogX + 95, SHEET.centerY - 75, '#ff8577', 2.0);
    if (audio && audio.playWarning) audio.playWarning();
  } else if (activeStone && enforceHogLine(activeStone)) {
    warning = true;
    addCallout(state, 'HOGGED STONE REMOVED', SHEET.farHogX, SHEET.centerY - 80, '#ffb469', 1.7);
    if (audio && audio.playWarning) audio.playWarning();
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
  if (state.vsAi && state.currentTeam !== state.aiTeam && state.playerAim) {
    Object.assign(state, state.playerAim);
  }

  state.sweepEnergy = 1;
  if (!warning && activeStone) {
    const removed = state.preShotSnapshot.filter(s => s.inPlay && s.team !== activeStone.team &&
      state.stones.some(now => now.id === s.id && !now.inPlay)).length;
    const onButton = activeStone.inPlay &&
      Math.hypot(activeStone.x - SHEET.teeX, activeStone.y - SHEET.centerY) <= SHEET.buttonR;
    const result = removed > 1 ? 'MULTIPLE TAKEOUT!' : removed ? 'TAKEOUT!' :
      onButton ? 'ON THE BUTTON!' : !activeStone.inPlay ? 'OUT OF PLAY' : '';
    if (result) addCallout(state, result, 405, SHEET.iceTop + 56, '#f4d386', 1.5);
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
    detail = `No points scored. ${nextHammer === 'red' ? 'Crimson' : 'Amber'} retains the hammer.`;
  } else {
    const scorer = houseEval.leader === 'red' ? 'CRIMSON' : 'AMBER';
    const nextH = nextHammer === 'red' ? 'Crimson' : 'Amber';
    title = `${scorer} SCORES ${houseEval.points}`;
    detail = `${houseEval.points} ${houseEval.points === 1 ? 'stone' : 'stones'} closest to the button. ${nextH} takes the hammer.`;
  }

  if (tiedAfterRegulation) {
    detail += ' Tied after regulation — Extra End required!';
  } else if (matchOver) {
    const winner = state.totals.red > state.totals.yellow ? 'CRIMSON WINS THE MATCH!' : 'AMBER WINS THE MATCH!';
    title = winner;
    detail = `Final Score: Crimson ${state.totals.red} – Amber ${state.totals.yellow}.`;
  }

  const closestFeet = Number.isFinite(houseEval.closestDist)
    ? `${pixelsToFeet(houseEval.closestDist).toFixed(1)} ft`
    : '—';

  state.lastEndSummary = {
    endNumber: state.currentEnd,
    kicker: matchOver ? 'FINAL RESULT' : `END ${state.currentEnd} COMPLETE`,
    title,
    detail,
    scoringTeam: houseEval.leader,
    pointsScored: houseEval.points,
    endRed: redPts,
    endYellow: yellowPts,
    closestFeet,
    nextHammer,
    matchOver,
  };
  state.phase = matchOver ? 'match-over' : 'end-summary';
  if (audio) audio.playEndChime(houseEval.points > 0);
}

export function startNextEnd(state) {
  if (state.phase !== 'end-summary') return;
  state.sweepEnergy = 1;
  state.currentEnd += 1;
  state.isExtraEnd = state.currentEnd > state.totalEnds;
  state.stones = [];
  state.sweepTrails = [];
  state.particles = [];
  state.impacts = [];
  state.wakes = {};
  state.callouts = [];
  state.stonesLeft = {
    red: state.stonesPerTeam,
    yellow: state.stonesPerTeam,
  };
  state.stonesThrownThisEnd = 0;
  // Team WITHOUT hammer throws first in curling.
  state.currentTeam = state.hammer === 'red' ? 'yellow' : 'red';
  if (state.vsAi && state.currentTeam !== state.aiTeam) Object.assign(state, state.playerAim);
  state.phase = 'aiming';
  state.activePreset = null;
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
  state.impacts = [];
  state.wakes = {};

  const place = (team, x, y, angle = 0) => {
    const s = createStone({ id: state.nextStoneId++, team, x, y, spin: 1 });
    s.angle = angle;
    s.crossedFarHog = true;
    state.stones.push(s);
    return s;
  };

  if (shotName === 'sweep') {
    state.vsAi = false;
    // Hero action frame: live yellow hammer stone actively swept on a silky curl around a crimson guard toward the button!
    place('red', 754, 294, 0.7); // Center guard protecting the button
    place('red', 962, 268, 1.4); // Crimson shot rock biting the button
    place('yellow', 936, 332, -0.8); // Amber counter in 8-foot
    place('red', 1028, 304, 2.2); // Back crimson stone
    place('yellow', 1018, 224, 0.4); // Amber back-top counter
    state.stonesLeft = { red: 3, yellow: 4 };
    state.stonesThrownThisEnd = 5;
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
    place('yellow', 964, 282, 1.1); // Amber shot rock on button
    place('red', 1052, 155, 2.0);
    place('yellow', 1034, 320, -1.2);
    state.currentEnd = 3;
    state.endScores.red = [2, 0];
    state.endScores.yellow = [0, 1];
    state.totals = { red: 2, yellow: 1 };
    state.hammer = 'red';
    state.currentTeam = 'red';
    state.stonesLeft = { red: 3, yellow: 2 };
    state.stonesThrownThisEnd = 7;
    state.activePreset = 'draw';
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
    state.stonesLeft = { red: 3, yellow: 2 };
    state.stonesThrownThisEnd = 7;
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
        addImpactEffect(state, hits[0].x, hits[0].y, Math.max(0.75, hits[0].intensity), '#ffe082');
        addCallout(state, 'TAKE-OUT!', hits[0].x - 10, hits[0].y - 58, '#ffd154', 1.4);
      } else if (impactTicks > 0) {
        impactTicks++;
        if (impactTicks >= 6) break;
      }
      updateTransientEffects(state, PHYSICS.fixedDt);
    }
    state.screenShake = { mag: 0, x: 0, y: 0 };
  } else if (shotName === 'end') {
    // End complete scoring dialog with crowded house clearly visible beside the card!
    place('red', 964, 274, 0.9);
    place('red', 994, 248, -0.4);
    place('yellow', 926, 326, 1.5);
    place('yellow', 1038, 294, 2.0);
    place('red', 782, 260, 0.2);
    place('yellow', 756, 312, -1.1);
    state.currentEnd = 2;
    state.endScores.red = [1];
    state.endScores.yellow = [0];
    state.totals = { red: 1, yellow: 0 };
    state.hammer = 'yellow';
    state.stonesLeft = { red: 0, yellow: 0 };
    state.stonesThrownThisEnd = 12;
    concludeEnd(state, null);
  }
}
