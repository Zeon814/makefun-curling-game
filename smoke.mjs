// Run with Node 24. Uses the same fixed ticks as the browser.
import assert from 'node:assert/strict';
import { PHYSICS, SHEET, weightNormToSpeed } from './game/src/constants.js';
import { chooseAiShot, computePresetShot, shouldAiSweep } from './game/src/ai.js';
import { createStone, isAnyStoneMoving, stepCurlingPhysics, simulateGhostTrajectory } from './game/src/physics.js';
import { evaluateHouse, isStoneInFreeGuardZone, distanceToButton } from './game/src/scoring.js';
import { createMatchState, launchCurrentStone, recordSweepStep, finishSlidingShot,
  startNextEnd, concludeEnd } from './game/src/state.js';

function deliver(state, plan, sweep = false) {
  assert.ok(plan.weightNorm >= 0.1 && plan.weightNorm <= 1);
  assert.ok(Math.abs(plan.aimAngle) <= PHYSICS.maxAimRadians);
  const team = state.currentTeam;
  Object.assign(state, { aimAngle: plan.aimAngle, aimWeight: plan.weightNorm, aimSpin: plan.spin });
  const stone = launchCurrentStone(state);
  assert.ok(stone);
  assert.equal(launchCurrentStone(state), null);
  const dt = PHYSICS.fixedDt;
  for (let tick = 0; isAnyStoneMoving(state.stones); tick++) {
    assert.ok(tick < 600, 'shot failed to settle');
    const held = sweep === 'ai' ? shouldAiSweep(stone, plan, state.sweepEnergy, state.aiDifficulty) : sweep;
    recordSweepStep(state, stone, held, dt);
    stepCurlingPhysics(state.stones, dt, { activeStoneId: stone.id, sweepIntensity: state.sweepIntensity });
  }
  assert.ok(state.stones.every(s => Number.isFinite(s.x + s.y + s.vx + s.vy)));
  finishSlidingShot(state);
  if (state.phase === 'aiming') assert.notEqual(state.currentTeam, team);
  return stone;
}

const rock = (id, team, dx) => createStone({ id, team, x: SHEET.teeX + dx, y: SHEET.centerY });
const a = rock(21, 'red', -60);
const b = rock(22, 'yellow', 60);
assert.equal(evaluateHouse([a,b]).leader, null);
assert.equal(evaluateHouse([a,b,rock(23,'red',0)]).points, 1);
assert.equal(evaluateHouse([rock(24,'red',197)]).points, 1);
assert.equal(evaluateHouse([rock(25,'red',198)]).points, 0);
for (const sweep of [false,true]) {
  const s = createMatchState();
  const plan = computePresetShot('guard', s);
  const preview = simulateGhostTrajectory({ ...plan, speed: weightNormToSpeed(plan.weightNorm), sweepIntensity: +sweep });
  const stone = deliver(s, plan, sweep);
  assert.ok(Math.hypot(stone.x - preview.endX, stone.y - preview.endY) < 1e-6);
  if (!sweep) {
    assert.ok(isStoneInFreeGuardZone(stone));
    assert.ok(Math.abs(stone.x - plan.targetX) < 2);
    assert.equal(computePresetShot('takeout', s).fallback, 'draw');
    const hit = computePresetShot('takeout', { ...s, stonesThrownThisEnd: 4 });
    const before = structuredClone(s.stones);
    deliver(s, hit);
    assert.deepEqual(s.stones, before);
    assert.match(s.callouts.at(-1).text, /FGZ/);
  }
}
for (const preset of ['takeout','freeze']) {
  const s = createMatchState();
  const target = deliver(s, computePresetShot('draw', s));
  assert.ok(distanceToButton(target) < 8);
  const stone = deliver(s, computePresetShot(preset, s));
  if (preset === 'takeout') assert.equal(target.inPlay, false);
  else assert.ok(stone.inPlay && target.inPlay && Math.abs(target.x - stone.x - 41) < 3);
}
const extra = createMatchState({ totalEnds: 1 });
concludeEnd(extra);
assert.equal(extra.hammer, 'red');
startNextEnd(extra);
assert.ok(extra.isExtraEnd);
extra.stones.push(a);
concludeEnd(extra);
assert.equal(extra.phase, 'match-over');
assert.equal(extra.hammer, 'yellow');
console.log('PASS scoring, extra end, sweep parity, FGZ rollback, all presets');

for (const aiDifficulty of ['club', 'pro']) {
  const s = createMatchState({ aiDifficulty, totalEnds: 4 });
  while (s.phase !== 'match-over') {
    assert.ok(s.currentEnd <= 12);
    assert.notEqual(s.currentTeam, s.hammer);
    for (let i = 0; i < 12; i++) {
      const ai = s.currentTeam === s.aiTeam;
      const plan = ai ? chooseAiShot(s, s.rng) : computePresetShot(['draw','guard','freeze','takeout'][i >> 1 & 3], s);
      deliver(s, plan, ai ? 'ai' : false);
      assert.equal(s.stonesLeft.red + s.stonesLeft.yellow, 11 - i);
    }
    assert.ok(['end-summary','match-over'].includes(s.phase));
    assert.equal(s.endScores.red.length, s.currentEnd);
    if (s.phase === 'end-summary') startNextEnd(s);
  }
  assert.notEqual(s.totals.red, s.totals.yellow);
  console.log('PASS', aiDifficulty, s.currentEnd * 12, 'throws', s.totals);
}
